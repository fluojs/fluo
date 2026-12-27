import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { barrier } from './handoff-barrier.fixture.mjs';
import { assertOwnership } from './ownership.mjs';

function linkCheckout({ root, git, lead }) {
  const { checkout } = lead().owner;
  const parent = join(root, 'parent');
  const linked = join(root, 'linked');
  git('clone', '-q', '--local', '.', parent);
  git('-C', parent, 'config', '--local', 'user.name', 'Fixture');
  git('-C', parent, 'config', '--local', 'user.email', 'fixture@example.invalid');
  git('-C', parent, 'remote', 'set-url', 'origin', git('remote', 'get-url', 'origin'));
  git('-C', parent, 'switch', '--detach', '-q');
  git('-C', parent, 'worktree', 'add', '-q', linked, 'issue-7');
  renameSync(join(checkout, '.git'), join(root, 'initial'));
  renameSync(join(linked, '.git'), join(checkout, '.git'));
  git('-C', parent, 'worktree', 'repair', checkout);
  assertOwnership(lead().owner);
}

test('ownership: a linked gitdir through a symlink followed by .. resolves like Git', async t => {
  const lane = fixture(t);
  linkCheckout(lane);
  const dir = lane.git('rev-parse', '--absolute-git-dir');
  const marker = join(lane.lead().owner.checkout, '.git');
  const link = join(lane.root, 'alias');
  symlinkSync(join(dir, 'logs'), link);
  writeFileSync(marker, `gitdir: ${link}/..\n`);
  assert.equal(lane.git('rev-parse', '--absolute-git-dir'), dir);

  await lane.verified();

  assert.equal(lane.read().facts.verification.head, lane.git('rev-parse', 'HEAD'));
});

test('ownership: replacing a linked marker during the origin response cannot admit another repository', async t => {
  const lane = fixture(t);
  linkCheckout(lane);
  await lane.candidate();
  const id = await lane.run('verify');
  const io = lane.lead();
  const path = join(io.owner.checkout, '.git');
  const original = readFileSync(path);
  const other = join(lane.root, 'other');
  const replacement = join(lane.root, 'alternate');
  lane.git('clone', '-q', '--local', '.', other);
  lane.git('-C', other, 'remote', 'set-url', 'origin', 'https://github.com/example/other');
  writeFileSync(replacement, `gitdir: ${other}/.git\n`);
  const gate = barrier(lane, { path, replacement }, 'remote.origin.url');
  const lead = { ...io, withLock(fn) {
    if (io.read().attempt.close) { gate.arm(); }
    return io.withLock(fn);
  } };

  try {
    await assert.rejects(reconcileAttempt(id, lead), /origin/);
  } finally { await gate.finish(); }

  assert.throws(() => assertOwnership(io.owner), /origin/);
  assert.equal(io.read().attempt.id, id);
  writeFileSync(path, original);
  assert.equal((await reconcileAttempt(id, io)).status, 'passed');
});

function changeRule(lane, kind) {
  const { root, git } = lane;
  const { checkout } = lane.lead().owner;
  const replacement = join(root, 'replacement');
  const empty = join(root, 'empty');
  writeFileSync(empty, '');
  if (kind === 'alias') {
    git('branch', 'issue-7-b');
    git('symbolic-ref', 'refs/heads/alias', 'refs/heads/issue-7');
    git('symbolic-ref', 'HEAD', 'refs/heads/alias');
    writeFileSync(replacement, 'ref: refs/heads/issue-7-b\n');
    const path = git('rev-parse', '--path-format=absolute', '--git-path', 'refs/heads/alias');
    return { path, replacement, restore: () => git('symbolic-ref', 'refs/heads/alias', 'refs/heads/issue-7') };
  }
  if (kind === 'exclude') {
    const path = join(checkout, '.git/info/exclude');
    const rules = join(root, 'rules');
    writeFileSync(rules, 'scratch/\n');
    renameSync(path, `${path}.old`);
    symlinkSync(rules, path);
    symlinkSync(empty, replacement);
    mkdirSync(join(checkout, 'scratch'));
    writeFileSync(join(checkout, 'scratch/new'), 'work');
    return { path, replacement, restore() { symlinkSync(rules, replacement); renameSync(replacement, path); } };
  }
  const path = kind === 'info' ? join(checkout, '.git/info/attributes') : join(root, 'xdg/git/attributes');
  mkdirSync(join(root, 'xdg/git'), { recursive: true });
  if (kind === 'external') { git('config', 'core.attributesFile', path); }
  const restore = () => writeFileSync(path, 'check.mjs text eol=crlf\n');
  restore();
  const file = join(checkout, 'check.mjs');
  const crlf = readFileSync(file, 'utf8').replaceAll('\n', '\r\n');
  writeFileSync(file, crlf);
  git('add', 'check.mjs');
  writeFileSync(file, crlf);
  assert.equal(git('hash-object', 'check.mjs'), git('rev-parse', 'HEAD:check.mjs'));
  return { path, replacement: empty, restore };
}

for (const kind of ['alias', 'exclude', 'info', 'external', 'xdg']) {
  test(`admission: ${kind} drift after clean Git status keeps the closed attempt until restoration`, async t => {
    const lane = fixture(t);
    if (kind === 'alias' || kind === 'xdg') { linkCheckout(lane); }
    await lane.candidate();
    const id = await lane.run('verify');
    const io = lane.lead();
    if (kind === 'xdg') {
      const old = process.env.XDG_CONFIG_HOME;
      process.env.XDG_CONFIG_HOME = join(lane.root, 'xdg');
      t.after(() => {
        if (old === undefined) { delete process.env.XDG_CONFIG_HOME; }
        else { process.env.XDG_CONFIG_HOME = old; }
      });
    }
    const rule = changeRule(lane, kind);
    const status = () => lane.git('--no-optional-locks', 'status', '--porcelain=v2', '-uall');
    assert.equal(status(), '');
    const gate = barrier(lane, rule, 'status');
    const lead = { ...io, current() {
      const view = io.current();
      gate.arm();
      view.obs.clean = status() === '';
      return view;
    } };

    try {
      await assert.rejects(reconcileAttempt(id, lead), /changed during inspection/);
    } finally { await gate.finish(); }

    if (kind === 'alias') { assert.equal(lane.git('branch', '--show-current'), 'issue-7-b'); }
    else { assert.match(status(), kind === 'exclude' ? /^\? scratch\/new$/u : /^1 \.M .* check\.mjs$/u); }
    assert.equal(io.read().attempt.id, id);
    rule.restore();
    assert.equal(status(), '');
    assert.equal((await reconcileAttempt(id, io)).status, 'passed');
  });
}
