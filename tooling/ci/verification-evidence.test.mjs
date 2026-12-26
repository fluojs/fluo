import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { materializeReceipt } from './fixtures/receipt.mjs';
import { buildVerificationPlan, digest, receiptMatchesPlan, validateReceiptEvidence } from './local-verification.mjs';
import { aggregateResults } from './verification-runner.mjs';

function evidence(t) {
  const root = mkdtempSync(join(tmpdir(), 'verification-cross-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const identity = {
    root, baseRef: 'a'.repeat(40), baseSha: 'a'.repeat(40), mergeBase: 'a'.repeat(40), clean: true,
    changedFilesDigest: digest(''), diffDigest: digest(''), headSha: 'b'.repeat(40), treeSha: 'c'.repeat(40),
    worktreeStatusDigest: digest(''),
  };
  const plan = buildVerificationPlan({ changedFiles: [], identity });
  const receipt = materializeReceipt(plan);
  plan.attempt = receipt.attempt;
  const directory = join(root, '.omo/verification/ci-parity/runner');
  const output = join(directory, 'results');
  const read = path => JSON.parse(readFileSync(join(output, path)));
  const task = id => receipt.taskResults.find(row => row.taskId === id);
  const rewrite = (result, path, bytes) => {
    writeFileSync(join(output, path), bytes);
    const hash = digest(bytes);
    receipt.logs.find(file => file.path.endsWith(`/results/${path}`)).digest = hash;
    const file = [...result.reports, ...result.logs].find(item => item.path === path);
    if (file) file.digest = hash;
    return hash;
  };
  const events = (result, report) => {
    const records = result.observations.filter(item => item.index === report.index);
    rewrite(result, `${result.taskId}-${report.index}-events.json`, JSON.stringify(records));
  };
  const inspect = result => {
    rewrite(result, `${result.taskId}.json`, JSON.stringify(result));
    const receiptPath = '.omo/verification/receipt.json';
    const bytes = JSON.stringify(receipt);
    writeFileSync(join(root, receiptPath), bytes);
    const local = validateReceiptEvidence(receipt, { worktree: root, receiptPath, receiptSha256: digest(bytes) });
    const native = () => aggregateResults(plan, output, join(directory, 'artifacts'));
    return { local, native, matches: receiptMatchesPlan(receipt, identity, plan) };
  };
  const domain = (id, edit) => {
    const result = task(id);
    const capture = result.commands.find(item => item.command.argv[1] === 'capture');
    const name = capture.command.argv[2];
    const prefix = `react-product/${name}`;
    const path = `${prefix}/${name}-receipt.json`;
    const product = read(path);
    const replace = (file, bytes) => {
      const hash = rewrite(result, `${prefix}/${file}`, bytes);
      const reference = product.artifacts.find(item => item.path === file);
      reference.sha256 = hash;
      return { sha256: hash, bytes: Buffer.byteLength(bytes) };
    };
    edit({ product, replace, payload: file => read(`${prefix}/${file}`), result });
    rewrite(result, path, JSON.stringify(product));
    return result;
  };
  return { task, events, inspect, domain, rewrite, receipt, output };
}

function rejects({ local, native }, reason) {
  assert.throws(native, reason);
  assert.equal(local.valid, false);
  assert.match(local.reason, reason);
}

test('receipt and aggregate: complete nested captures -> both accept the same artifacts', t => {
  const fixture = evidence(t);

  const { local, native, matches } = fixture.inspect(fixture.task('react-product'));

  assert.deepEqual(local, { valid: true });
  assert.equal(matches, true);
  assert.equal(native().length, 25);
});

for (const [task, scope, defect, reason] of [
  ['react-product', 'workspace', 'foreign ID', /vitest inventory/iu],
  ['react-product', 'workspace', 'filter', /vitest invocation/iu],
  ['compatibility-next-smoke', 'starter-app', 'filter', /vitest invocation/iu],
  ['compatibility-floor-smoke', 'starter-app:generated', 'foreign ID', /vitest inventory/iu],
  ['starters', 'typegen', 'filter', /vitest invocation/iu],
  ['starters', 'packed', 'foreign ID', /vitest inventory/iu],
  ['react-product', 'product', 'foreign ID', /browser execution identity/iu],
  ['starters', 'packed:production', 'foreign ID', /browser execution identity/iu],
]) {
  test(`nested ${task}/${scope}: rehashed ${defect} -> rejected by the owning command`, t => {
    const fixture = evidence(t);
    const result = fixture.task(task);
    const report = result.observations.find(item => item.scope === scope);
    if (defect === 'filter') report.argv.push('-t', 'foreign');
    else {
      const first = report.cases[0];
      first.id = `${first.id}-foreign`;
      report.declared[0] = JSON.stringify([first.file, first.id]);
    }
    fixture.events(result, report);

    rejects(fixture.inspect(result), reason);
  });
}

for (const [child, defect, change] of [
  ['source-http', 'cancelled', raw => Object.assign(raw, { exit_code: null, signal: 'SIGTERM', cancelled: true })],
  ['source-http', 'signalled', raw => Object.assign(raw, { exit_code: null, signal: 'SIGTERM' })],
  ['ordinary-browser', 'foreign interval', raw => { raw.startedAt = '2026-09-13T00:00:00.000Z'; }],
  ['ordinary-build', 'unfinished', raw => { raw.closed = false; }],
  ['deployment-restore', 'forced', raw => { raw.forced = true; }],
  ['prepare-react-typegen', 'different input', raw => { raw.args.push('--check'); }],
]) {
  test(`child receipt: ${child} ${defect} despite successful parent -> reject consistent rehash`, t => {
    const fixture = evidence(t);
    const result = fixture.domain('react-product', ({ product, replace, payload, result }) => {
      const file = `${child}.command-receipt.json`;
      const raw = payload(file);
      change(raw);
      const reference = replace(file, JSON.stringify(raw));
      for (const item of [...product.commands, ...product.checks, product.restoration]) {
        if (item.id === child) Object.assign(item.evidence.receipt, reference);
      }
      const log = result.logs.at(-1).path;
      const lines = readFileSync(join(fixture.output, log), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const notice = lines.find(item => item.receipt.path.endsWith(`/${file}`));
      Object.assign(notice.receipt, reference);
      Object.assign(notice, { exit_code: raw.exit_code, signal: raw.signal, cancelled: raw.cancelled, closed: raw.closed });
      fixture.rewrite(result, log, `${lines.map(line => JSON.stringify(line)).join('\n')}\n`);
    });

    rejects(fixture.inspect(result), /child execution/iu);
  });
}

test('child receipt: command and check both omit raw evidence -> no success', t => {
  const fixture = evidence(t);
  const result = fixture.domain('react-product', ({ product }) => {
    for (const collection of [product.commands, product.checks]) delete collection.find(item => item.id === 'source-http').evidence;
  });

  rejects(fixture.inspect(result), /child execution/iu);
});

test('Playwright: exchanged IDs under a merged spec -> reject even when the first project still matches', t => {
  const fixture = evidence(t);
  const result = fixture.task('react-product');
  const report = result.observations.find(item => item.scope === 'product');
  const [, firefox, webkit] = report.cases.filter(item => item.surface === 'reliability-browser');
  assert.equal(firefox.name, webkit.name);
  assert.notEqual(firefox.project, webkit.project);
  [firefox.id, webkit.id] = [webkit.id, firefox.id];
  fixture.events(result, report);

  rejects(fixture.inspect(result), /Playwright inventory/u);
});

for (const [defect, mutate, reason] of [
  ['unexpected test in statistics', report => { report.stats.expected--; report.stats.unexpected++; }, /browser statistics/iu],
  ['unplanned grep', report => { report.config.argv.push('--grep', 'unplanned'); }, /Playwright invocation/u],
  ['missing argv', report => { delete report.config.argv; }, /Playwright invocation/u],
  ['foreign config', report => { report.config.configFile = '/other'; }, /Playwright invocation/u],
  ['stale stats', report => { report.stats.startTime = '2026-09-13T00:00:00.100Z'; }, /Playwright timing/u],
  ['result out of window', report => {
    report.suites[0].suites[0].specs[0].tests[0].results[0].startTime = '2026-09-13T00:00:00.100Z';
  }, /Playwright timing/u],
  ['invalid duration', report => { report.stats.duration = -1; }, /Playwright timing/u],
  ['foreign spec ID', report => { report.suites[0].suites[0].specs[0].id = 'foreign'; }, /browser execution identity/iu],
]) {
  test(`browser report: ${defect} despite successful rows -> no success`, t => {
    const fixture = evidence(t);
    const result = fixture.domain('react-product', ({ product, replace, payload }) => {
      const file = 'ordinary-browser-report.json';
      const report = payload(file);
      mutate(report);
      const { sha256 } = replace(file, JSON.stringify(report));
      for (const item of [...product.commands, ...product.checks]) {
        if (item.browserReport?.path === file) item.browserReport.sha256 = sha256;
      }
    });

    rejects(fixture.inspect(result), reason);
  });
}

test('receipt: lint log deleted and replaced by install log -> both boundaries reject', t => {
  const fixture = evidence(t);
  const result = fixture.task('static');
  const lint = result.commands.findIndex(item => item.command.argv[0] === 'lint');
  const { path } = result.logs[lint];
  rmSync(join(fixture.output, path));
  fixture.receipt.logs = fixture.receipt.logs.filter(item => !item.path.endsWith(`/results/${path}`));
  result.logs[lint] = result.logs[0];

  const { local, native, matches } = fixture.inspect(result);

  assert.throws(native, /task command failed static/u);
  assert.equal(local.valid, false);
  assert.equal(matches, false);
});

test('receipt: unchanged log bytes with a different command index -> reject at both boundaries', t => {
  const fixture = evidence(t);
  const result = fixture.task('static');
  result.logs.at(-1).commandIndex = 0;

  const { local, native, matches } = fixture.inspect(result);

  assert.throws(native, /task command failed static/u);
  assert.equal(local.valid, false);
  assert.equal(matches, false);
});

test('capture: a missing terminal notice despite complete child files -> no success', t => {
  const fixture = evidence(t);
  const result = fixture.task('react-product');
  const log = result.logs.at(-1).path;
  const lines = readFileSync(join(fixture.output, log), 'utf8').split('\n');
  fixture.rewrite(result, log, lines.slice(1).join('\n'));

  rejects(fixture.inspect(result), /child execution mismatch: notice/u);
});

test('matrix: missing reporter marker despite unchanged cases -> no success', t => {
  const fixture = evidence(t);
  const result = fixture.task('compatibility-next-smoke');
  const index = result.commands.findIndex(item => item.command.argv.includes('sandbox:matrix'));
  const path = result.logs[index].path;
  const text = readFileSync(join(fixture.output, path), 'utf8');
  fixture.rewrite(result, path, text.replace(/^# fluo-vitest-inventory .+$/mu, 'success'));

  rejects(fixture.inspect(result), /Vitest inventory/u);
});

for (const [id, scope, filter] of [
  ['studio', 'studio', ['--grep', 'fixture']],
  ['starters', 'matrix:dev', ['--project', 'chrome']],
]) {
  test(`Playwright: ${scope} unplanned selector with consistent events -> reject`, t => {
    const fixture = evidence(t);
    const result = fixture.task(id);
    const report = result.observations.find(item => item.scope === scope);
    report.browserRuns[0].argv.push(...filter);
    fixture.events(result, report);
    if (scope === 'studio') fixture.rewrite(result, result.logs[report.index].path, fixtureMarker(report));

    const checked = fixture.inspect(result);

    rejects(checked, /Playwright invocation/u);
    if (scope === 'studio') assert.equal(checked.matches, false);
  });
}
