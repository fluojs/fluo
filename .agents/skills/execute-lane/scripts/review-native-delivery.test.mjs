import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { reviewerTargets } from './dispatch-targets.mjs';
import { nativePages } from './review-native-delivery.mjs';
import { reviewTransferLimits } from './workflow-preparation.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// These are client-supplied protocol bytes, not fabricated execution receipts.
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-review-pages-')));
  t.after(() => rmSync(root, { recursive: true }));
  const artifact_root = join(root, '.omo', 'evidence');
  const common = { issue: 42, head_sha: 'a'.repeat(40), tree_sha: 'b'.repeat(40),
    contract_sha256: 'c'.repeat(64), preflight_sha256: 'd'.repeat(64),
    readable_index: { source: '\uD55C\uAE00\u{1F642}\\\n"'.repeat(6000) } };
  const reviewers = Object.entries(reviewerTargets).map(([reviewer, dispatch]) =>
    ({ reviewer, dispatch, input: common }));
  const bytes = JSON.stringify({ status: 'prepared', kind: 'review-input', common, reviewers });
  const prepared = { bytes: Buffer.byteLength(bytes), sha256: hash(bytes) };
  const directory = `review-transfer-${prepared.sha256}`;
  mkdirSync(join(artifact_root, directory), { recursive: true });
  const store = (name, text) => {
    const path = `${directory}/${name}`;
    writeFileSync(join(artifact_root, path), text);
    return { path, bytes: Buffer.byteLength(text), sha256: hash(text) };
  };
  const fragments = [];
  let fragment = '';
  let size = 0;
  for (const character of bytes) {
    const length = Buffer.byteLength(character);
    if (size + length > reviewTransferLimits.chunk_bytes) {
      fragments.push(fragment);
      fragment = '';
      size = 0;
    }
    fragment += character;
    size += length;
  }
  fragments.push(fragment);
  let offset = 0;
  const units = fragments.map((text, index) => {
    const content_bytes = Buffer.byteLength(text);
    const reference = store(`unit-${index}.json`, JSON.stringify({ version: 1, index, offset, text }));
    const entry = { index, offset, content_bytes, lines: 1, reference };
    offset += content_bytes;
    return entry;
  });
  const binding = { issue: common.issue, head_sha: common.head_sha, tree_sha: common.tree_sha,
    contract_sha256: common.contract_sha256, policy_sha256: common.preflight_sha256,
    axes: reviewers.map(({ reviewer }) => reviewer) };
  const manifest = { version: 1, binding, prepared, limits: reviewTransferLimits, total_bytes: 0, units };
  const unitBytes = units.reduce((sum, { reference }) => sum + reference.bytes, 0);
  while (manifest.total_bytes !== unitBytes + Buffer.byteLength(JSON.stringify(manifest))) {
    manifest.total_bytes = unitBytes + Buffer.byteLength(JSON.stringify(manifest));
  }
  const transfer = { version: 1, manifest: store('manifest.json', JSON.stringify(manifest)), prepared, binding };
  const envelope = JSON.stringify({ status: 'prepared', kind: 'review-transfer', artifact_root, transfer,
    reviewers: reviewers.map(({ reviewer, dispatch }) => ({ reviewer, dispatch, transfer })) });
  const grant = hash(envelope);
  mkdirSync(join(root, '.omo', 'review-read-grants'));
  const grantPath = join(root, '.omo', 'review-read-grants', grant);
  writeFileSync(grantPath, envelope);
  return { root, artifact_root, transfer, manifest, grant, grantPath };
}


function nativeEvents(value, fragmented = false) {
  return [null, ...value.manifest.units.map(({ index }) => index)].flatMap((index, sequence) => {
    const reference = index === null ? value.transfer.manifest : value.manifest.units[index].reference;
    const text = readFileSync(join(value.artifact_root, reference.path), 'utf8');
    return [
      { message: { role: 'assistant', content: [{ type: 'toolCall', name: 'mcp_fluo_review_read_page',
        id: String(sequence), arguments: { grant: value.grant, index } }] } },
      { message: { role: 'toolResult', toolCallId: String(sequence),
        content: (fragmented ? [text.slice(0, 1), text.slice(1)] : [text]).map(text => ({ type: 'text', text })) } },
    ];
  });
}

function fileEvents(value) {
  const command = fileURLToPath(new URL('./review-read-files.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [command, value.grant], { cwd: value.root, encoding: 'utf8' });
  const { directory, count } = JSON.parse(output);
  assert.equal(directory, join(value.root, '.omo/review-read-pages', value.grant));
  assert.ok(count > value.manifest.units.length);
  return Array.from({ length: count }, (_, index) => {
    const id = `read-${index}`;
    const path = join(directory, `${index}.txt`);
    const text = readFileSync(path, 'utf8');
    assert.ok(Buffer.byteLength(text) <= 4096);
    return [
      { message: { role: 'assistant', content: [{ type: 'toolCall', name: 'read', id,
        arguments: { path, offset: 1, limit: 2000 } }] } },
      { message: { role: 'toolResult', toolName: 'read', toolCallId: id, isError: false,
        content: [{ type: 'text', text }, { type: 'text', text: '\n\n[Directory Context: /repo/AGENTS.md]\nRules' }] } },
    ];
  }).flat();
}

test('native read: bounded Unicode files with separate directory instructions -> exact complete transfer', t => {
  const value = fixture(t);
  const events = fileEvents(value);

  nativePages(events, value.grant, value.manifest, value.transfer.manifest, value.root);
});

test('native read: altered payload, wrong origin or partial session -> no authenticated delivery', t => {
  const value = fixture(t);
  const events = fileEvents(value);
  const verify = rows => nativePages(rows, value.grant, value.manifest, value.transfer.manifest, value.root);
  const mutations = {
    missing: rows => rows.splice(-2),
    reordered: rows => rows.unshift(...rows.splice(2, 2)),
    duplicate: rows => rows.push(...rows.slice(0, 2)),
    wrongPath: rows => { rows[0].message.content[0].arguments.path += '.other'; },
    wrongRange: rows => { rows[0].message.content[0].arguments.offset = 2; },
    wrongGrant: rows => { rows[0].message.content[0].arguments.path = value.grantPath; },
    wrongTool: rows => { rows[1].message.toolName = 'other'; },
    failed: rows => { rows[1].message.isError = true; },
    extra: rows => rows[1].message.content.push({ type: 'text', text: 'more' }),
    clipped: rows => { rows[1].message.content[0].text = 'truncated'; },
    changed: rows => { rows.at(-1).message.content[0].text = rows.at(-1).message.content[0].text.replace(/.$/u, '!'); },
    mixed: rows => rows.push(...nativeEvents(value)),
    aliasRetry: rows => {
      const [call, result] = structuredClone(rows.slice(0, 2));
      const item = call.message.content[0];
      item.id = result.message.toolCallId = 'alias';
      item.arguments.path = item.arguments.path.replace('/review-read-pages/', '/review-read-pages/./');
      rows.unshift(call, result);
    },
    caseAlias: rows => {
      const [call, result] = structuredClone(rows.slice(0, 2));
      const item = call.message.content[0];
      item.id = result.message.toolCallId = 'case-alias';
      item.arguments.path = item.arguments.path.toUpperCase();
      rows.unshift(call, result);
    },
    aliasBeforeLegacy: rows => {
      rows[0].message.content[0].arguments.path = rows[0].message.content[0].arguments.path
        .replace('/review-read-pages/', '/review-read-pages//');
      rows.splice(2, rows.length - 2, ...nativeEvents(value));
    },
  };

  for (const [name, mutate] of Object.entries(mutations)) {
    const rows = structuredClone(events);
    mutate(rows);
    assert.throws(() => verify(rows), /native review|native read/u, name);
  }
});

test('native read files: redirected or revoked grant and changed source -> no dispatch', t => {
  const value = fixture(t);
  const command = fileURLToPath(new URL('./review-read-files.mjs', import.meta.url));
  const denied = () => {
    const result = spawnSync(process.execPath, [command, value.grant], { cwd: value.root, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  };
  fileEvents(value);
  const page = join(value.root, '.omo/review-read-pages', value.grant, '0.txt');
  renameSync(page, `${page}.original`);
  symlinkSync(`${page}.original`, page);
  denied();
  unlinkSync(page);
  renameSync(`${page}.original`, page);
  const unit = join(value.artifact_root, value.manifest.units.at(-1).reference.path);
  const original = readFileSync(unit);
  writeFileSync(unit, 'changed');
  denied();
  writeFileSync(unit, original);
  renameSync(value.grantPath, `${value.grantPath}.original`);
  denied();
  symlinkSync(`${value.grantPath}.original`, value.grantPath);
  denied();
});

test('#4502 native review delivery: granted artifacts work; redirected artifact root is rejected', t => {
  const value = fixture(t);
  nativePages(fileEvents(value), value.grant, value.manifest, value.transfer.manifest, value.root);
  const outside = join(value.root, 'outside-reader');
  renameSync(value.artifact_root, outside);
  symlinkSync(outside, value.artifact_root);
  const command = fileURLToPath(new URL('./review-read-files.mjs', import.meta.url));

  const result = spawnSync(process.execPath, [command, value.grant], { cwd: value.root, encoding: 'utf8' });

  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
});

test('historical MCP transcript: ordered text fragments -> complete authenticated delivery', t => {
  const value = fixture(t);
  const events = nativeEvents(value, true);

  assert.doesNotThrow(() => nativePages(events, value.grant, value.manifest, value.transfer.manifest));
});

for (const [scenario, change] of [
  ['missing fragment', content => content.splice(0, 1)],
  ['altered fragment', content => { content[0].text = content[0].text.replace('{', '['); }],
  ['reordered fragments', content => {
    const text = content[0].text;
    content.splice(0, 1, { type: 'text', text: text.slice(1) }, { type: 'text', text: text.slice(0, 1) });
  }],
  ['trailing text block', content => content.push({ type: 'text', text: 'unverified' })],
  ['non-text block', content => content.push({ type: 'image', data: 'unverified', mimeType: 'image/png' })],
]) {
  test(`historical MCP transcript: ${scenario} -> incomplete or changed input is rejected`, t => {
    const value = fixture(t);
    const events = nativeEvents(value);
    change(events[1].message.content);

    assert.throws(() => nativePages(events, value.grant, value.manifest, value.transfer.manifest),
      /native review page mismatch/u);
  });
}
