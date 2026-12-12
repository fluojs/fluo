import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { aggregateSnapshots } from './lane-status.mjs';

const script = fileURLToPath(new URL('./lane-status.mjs', import.meta.url));
const a = 'a'.repeat(40);
const b = 'b'.repeat(40);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const output = (result, status = 0) => {
  assert.equal(result.status, status, result.stderr || result.error?.message || result.stdout);
  return JSON.parse(result.stdout);
};

function fixture(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-lane-status-')));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  const root = join(path, "Mac 'project'");
  const first = join(root, '.worktrees', 'issue-42');
  const isolated = join(root, '.worktrees', 'isolated-fix-back-42');
  const nested = join(isolated, '.worktrees', 'issue-42');
  const worktrees = {
    [root]: { common: join(root, '.git'), branch: 'main', head: a, worktrees: [root, first] },
    [first]: { common: join(root, '.git'), branch: 'issue-42', head: b, dirty: true, worktrees: [root, first] },
    [isolated]: { common: join(isolated, '.git'), branch: 'main', head: a, worktrees: [isolated, nested] },
    [nested]: { common: join(isolated, '.git'), branch: 'issue-42', head: b, worktrees: [isolated, nested] },
  };
  const save = (file, content) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  };
  for (const checkout of Object.keys(worktrees)) { save(join(checkout, '.git'), 'fake Git fixture'); }
  save(join(isolated, '.omo/isolated-fix-back.json'), { kind: 'independent-fix-back' });
  const parked = { type: 'input-preparation', phase: 'review', reason: 'prior-head-red-unavailable', head_sha: a };
  const retry = { review: { failure: 'a failure with a private raw payload', same_failure_repeats: 2 } };
  const lane = (issues, laneId = 'same-lane') => ({ version: 4, lane_id: laneId, base_branch: 'main', issues });
  const id = 'a'.repeat(32);
  const admission = JSON.stringify({ lane_id: 'same-lane', issue_number: 42, branch: 'issue-42', kind: 'incomplete-run',
    current_head_sha: b, reasons: ['missing-result', 'dirty-worktree'] });
  save(join(root, '.omo', 'implementation-recovery', id, 'incomplete.json'), admission);
  save(join(root, '.omo/lanes/same-lane.json'), lane({
    42: { branch: 'issue-42', blocker: parked, retry_telemetry: retry, facts: { review: { head: a } } },
    43: { branch: 'issue-43', facts: {} },
  }));
  save(join(isolated, '.omo/lanes-v4/same-lane.json'), lane({
    42: { branch: 'issue-42', retry_telemetry: retry, facts: {
      'implementation-recovery': { value: {
        stage: 'incomplete', id, binding: { lane_id: 'same-lane', issue_number: 42, branch: 'issue-42', starting_head_sha: a },
        incomplete: { path: 'incomplete.json', sha256: digest(admission), bytes: Buffer.byteLength(admission) },
      } },
    } },
  }));
  save(join(isolated, '.omo', 'implementation-recovery', id, 'incomplete.json'), admission);
  save(join(root, '.omo/lanes/historical.json'), { version: 2 });
  save(join(path, 'git-data.json'), worktrees);
  const log = join(path, 'commands.log');
  const bin = join(path, 'bin');
  const shim = (name, body) => {
    const file = join(bin, name);
    mkdirSync(bin, { recursive: true });
    writeFileSync(file, `#!${process.execPath}\n'use strict';\n${body}`, { mode: 0o700 });
  };
  shim('git', `
    const fs = require('node:fs'), assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    const cwd = args[5];
    assert.deepEqual(args.splice(0, 6), ['--no-optional-locks', '--no-replace-objects',
      '-c', 'core.fsmonitor=false', '-C', cwd]);
    const row = JSON.parse(fs.readFileSync(process.env.FIXTURE_GIT_DATA))[cwd];
    assert.ok(row);
    assert.equal(process.env.GIT_OPTIONAL_LOCKS, '0');
    assert.equal(process.env.GIT_NO_LAZY_FETCH, '1');
    assert.equal(process.env.GIT_DIR, undefined);
    const out = value => process.stdout.write(value);
    if (args.includes('--show-toplevel')) out(cwd + '\\n');
    else if (args.includes('--git-common-dir')) out(row.common + '\\n');
    else if (args[0] === 'rev-parse') out(row.head + '\\n');
    else if (args[0] === 'symbolic-ref') out(row.branch + '\\n');
    else if (args[0] === 'config') out(process.env.FIXTURE_FILTER ? 'filter.example.clean\\0' : '');
    else if (args[0] === 'ls-files') out('edit me\\0');
    else if (args[0] === 'check-attr') {
      assert.equal(fs.readFileSync(0, 'utf8'), 'edit me\\0');
      out('edit me\\0filter\\0example\\0');
    }
    else if (args[0] === 'status') {
      assert.equal(process.env.FIXTURE_FILTER, undefined);
      out(row.dirty ? ' M edited\\0?? untracked\\0' : '');
    } else if (args[0] === 'worktree') out(row.worktrees.map(p => 'worktree ' + p + '\\0HEAD ' + row.head + '\\0\\0').join(''));
    else if (args.join(' ') === 'remote get-url origin') out('git@github.com:fluojs/fluo.git\\n');
    else if (args[0] === 'for-each-ref') {
      if (args[2] === 'refs/heads/issue-42') out(args[2] + ' ${b}\\n');
    } else if (args[0] === 'merge-base') out('${a}\\n');
    else throw Error('unexpected Git command ' + JSON.stringify(args));
  `);
  const run = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_DIR: '/wrong/gitdir',
      FIXTURE_GIT_DATA: join(path, 'git-data.json'), FIXTURE_LOG: log, ...extra },
    encoding: 'utf8', timeout: 15_000,
  });
  return { path, root, first, isolated, nested, save, log, shim, run };
}

test('scan: explicit GitHub observation -> keeps exact-head CI and distinguishes merged cleanup residue', t => {
  const f = fixture(t);
  f.save(join(f.root, '.omo/lanes/same-lane.json'), { version: 4, lane_id: 'same-lane', base_branch: 'main', issues: {
    42: { branch: 'issue-42', facts: { review: { head: b } } },
    43: { branch: 'issue-43', facts: { review: { head: b } } },
    44: { branch: 'issue-44', facts: { review: { head: a } } },
    45: { branch: 'issue-45', facts: { review: { head: b } } },
  } });
  f.shim('gh', `
    const [command, ...args] = process.argv.slice(2);
    const fs = require('node:fs'), assert = require('node:assert/strict');
    fs.appendFileSync(process.env.FIXTURE_LOG, 'gh\\n');
    if (command === 'api') {
      assert.deepEqual(args.slice(0, 6), ['--hostname', 'github.com', '--method', 'GET', '--paginate', '--slurp']);
      const request = new URL('https://api.github.com/' + args[6]);
      assert.match(request.pathname, /^\\/repos\\/fluojs\\/fluo\\//);
      if (request.pathname.endsWith('/pulls')) {
        assert.equal(request.searchParams.get('state'), 'all');
        assert.equal(request.searchParams.get('base'), 'main');
        const branch = request.searchParams.get('head').split(':')[1];
        const number = Number(branch.split('-')[1]);
        if (number === 45) return process.exit(1);
        const repo = { full_name: 'fluojs/fluo' };
        process.stdout.write(JSON.stringify([[
          { number, html_url: 'https://github.com/fluojs/fluo/pull/' + number,
            head: { ref: branch, sha: '${b}', repo }, base: { ref: 'main', repo } },
          { number: number + 100, html_url: 'https://github.com/fluojs/fluo/pull/' + (number + 100),
            head: { ref: branch, sha: '${'c'.repeat(40)}', repo }, base: { ref: 'main', repo } },
        ]]));
      } else {
        const run = (id, sha) => ({ id, run_attempt: 1, path: '.github/workflows/ci.yml', head_sha: sha,
          status: 'completed', conclusion: 'success' });
        const runs = request.searchParams.get('branch') === 'issue-43' ? [run(99, '${a}')] : [run(21, '${b}'), run(99, '${a}')];
        process.stdout.write(JSON.stringify([{ total_count: runs.length, workflow_runs: runs }]));
      }
    } else {
      assert.equal(command, 'pr');
      assert.equal(args[0], 'view');
      const number = Number(args[1]);
      assert.ok([42, 43].includes(number));
      assert.equal(args[args.indexOf('--repo') + 1], 'github.com/fluojs/fluo');
      process.stdout.write(JSON.stringify({ number, url: 'https://github.com/fluojs/fluo/pull/' + number,
        headRefOid: '${b}', headRefName: 'issue-' + number, baseRefName: 'main', isCrossRepository: false,
        state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z',
        mergeCommit: { oid: '${a}' }, statusCheckRollup: [{ conclusion: 'SUCCESS' }] }));
    }
  `);

  const offline = output(f.run(['scan']));
  assert.equal(offline.reports[0].issues.find(row => row.issue === 42).lifecycle, 'unknown');
  assert.throws(() => readFileSync(f.log), { code: 'ENOENT' });
  const report = output(f.run(['scan', '--github']), 1);

  const issue = number => report.reports[0].issues.find(row => row.issue === number);
  assert.equal(issue(42).lifecycle, 'residual-cleanup');
  assert.equal(issue(42).cleanup.status, 'remaining');
  assert.equal(issue(42).github.ci.status, 'passing');
  assert.equal(issue(42).github.ci.run.id, 21);
  assert.equal(issue(43).lifecycle, 'completed');
  assert.equal(issue(43).github.ci.status, 'not-observed');
  assert.equal(issue(43).github.headSource, 'retained-review');
  assert.equal(issue(44).lifecycle, 'unknown');
  assert.equal(issue(44).github.status, 'no-exact-pr');
  assert.equal(issue(45).lifecycle, 'unknown');
  assert.equal(issue(45).github.status, 'unavailable');
});

test('scan: nested independent worktree and retained state -> separates issue identities and diagnoses preservation', t => {
  const f = fixture(t);
  f.shim('rex', `require('node:fs').appendFileSync(process.env.FIXTURE_LOG, 'unexpected rex'); process.exit(4);`);

  const report = output(f.run(['scan', '--root', f.root]));

  const rows = report.reports[0].issues;
  const [parked, pending] = rows.filter(row => row.issue === 42);
  assert.notEqual(parked.cloneId, pending.cloneId);
  assert.equal(parked.state, 'parked');
  assert.equal(parked.lifecycle, 'blocked');
  assert.equal(parked.reason, 'prior-head-red-unavailable');
  assert.equal(parked.evidence, 'stale');
  assert.deepEqual(parked.preservation, { dirty: true, candidate: 'preserve', preserve: true });
  assert.deepEqual(pending.preservation, { dirty: false, candidate: 'preserve', preserve: true });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.lifecycle, 'interrupted');
  assert.equal(pending.reason, 'missing-result');
  assert.match(pending.nextDiagnostic, /without restarting/);
  assert.equal(rows.find(row => row.issue === 43).reason, 'preflight-not-recorded');
  assert.equal(report.reports[0].checkouts.find(row => row.path === f.isolated).isolated, true);
  assert.equal(report.reports[0].checkouts.find(row => row.path === f.nested).cloneId, pending.cloneId);
  assert.equal(report.sharedFailures.find(group => group.cause.kind === 'recorded-retry').members.length, 2);
  assert.doesNotMatch(JSON.stringify(report), /private raw payload/);
  assert.throws(() => readFileSync(f.log), { code: 'ENOENT' });
});

test('scan: lane-wide pause with priority prerequisites -> pauses only issues outside the dependency closure', t => {
  const f = fixture(t);
  f.save(join(f.root, '.omo/lanes/same-lane.json'), { version: 4, lane_id: 'same-lane', base_branch: 'main',
    pause: { command: 'insert-prerequisite', issue: 43 }, issues: {
      42: { branch: 'issue-42', depends_on: [] },
      43: { branch: 'issue-43', depends_on: [42] },
      44: { branch: 'issue-44', depends_on: [] },
    } });

  const { reports: [report] } = output(f.run(['scan']));

  const issues = report.issues.filter(row => row.root === f.root);
  assert.deepEqual(issues.map(({ issue, lifecycle }) => [issue, lifecycle]),
    [[42, 'unknown'], [43, 'pending'], [44, 'paused']]);
});

test('scan: configured filter and symlinked lane -> reports unknown without executing filter or reading target', t => {
  const f = fixture(t);
  symlinkSync(join(f.root, '.omo/lanes/same-lane.json'), join(f.root, '.omo/lanes/link.json'));

  const { reports: [report] } = output(f.run(['scan'], { FIXTURE_FILTER: '1' }), 1);

  assert.ok(report.checkouts.every(row => row.dirty === null));
  assert.ok(report.failures.some(row => row.code === 'configured-git-filters-not-run'));
  assert.ok(report.failures.some(row => row.code === 'lane-file-unavailable' && row.path.endsWith('/link.json')));
});

test('aggregate: offline old, future and missing snapshots -> preserves history without presenting it as current', t => {
  const f = fixture(t);
  const current = output(f.run(['snapshot', '--host-id', 'mac']));
  const older = { ...current, capturedAt: '2000-01-01T00:00:00.000Z' };
  const future = { ...current, capturedAt: '2099-01-01T00:00:00.000Z', source: { ...current.source, hostId: 'future' } };
  const now = Date.parse(current.capturedAt);
  f.save(join(f.path, 'older.json'), older);
  f.save(join(f.path, 'future.json'), future);
  f.shim('git', 'throw Error("offline aggregate invoked Git");');
  f.shim('rex', 'throw Error("offline aggregate invoked Rex");');

  const report = output(f.run(['aggregate', '--snapshot', join(f.path, 'older.json'), '--snapshot',
    join(f.path, 'future.json'), '--snapshot', join(f.path, 'absent.json')]), 1);

  assert.deepEqual(report.reports.map(row => row.freshness), ['stale', 'unknown']);
  assert.equal(report.reports[0].issues[0].preservation.preserve, true);
  assert.equal(report.reports[0].issues[0].state, 'stale');
  assert.equal(report.failures[0].code, 'snapshot-unavailable');
  assert.equal(report.sharedFailures.length, 0);
  assert.equal(aggregateSnapshots([current, older], { now }).reports[0].capturedAt, current.capturedAt);
  assert.throws(() => aggregateSnapshots([current, { ...current, checkouts: [] }], { now }), /conflicting snapshots/);
});

test('snapshot: repository without its first commit preserves the observed dirty state', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-status-initial-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'main', root]).status, 0);
  writeFileSync(join(root, 'pending'), 'uncommitted');
  const result = output(spawnSync(process.execPath, [script, 'snapshot', '--root', root], { encoding: 'utf8' }));
  assert.equal(result.checkouts[0].head, null);
  assert.equal(result.checkouts[0].dirty, true);
  assert.deepEqual(result.failures, []);
});

test('scan: explicit Rex host with a spaced root -> captures and closes only the named block', t => {
  const f = fixture(t);
  const host = 'wsl-dev';
  const remoteRoot = "/home/dev/fluo 'separate'; still an argument";
  const printed = output(f.run(['snapshot']));
  const remote = { ...printed, source: { platform: 'linux', hostId: `rex:${host}`, root: remoteRoot } };
  const payload = Buffer.from(JSON.stringify(remote));
  const frame = `FLUO-LANE-STATUS-1 ${digest(payload)}\n${payload.toString('base64').match(/.{1,256}/gu).join('\n')}\nFLUO-LANE-STATUS-END\n`;
  const block = 'block:00000000-0000-0000-0000-000000000001';
  const paths = '.agents/skills/execute-lane/scripts/lane-status.mjs';
  f.shim('rex', `
    const fs = require('node:fs'), assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    fs.appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(args) + '\\n');
    assert.deepEqual(args.splice(0, 4), ['-S', ${JSON.stringify(host)}, '--autostart=false', '--color=never']);
    if (args[0] === 'run') {
      assert.deepEqual(args, ${JSON.stringify(['run', '--json', '--wait', '--keep-open', '--focus=false', '--shell=none',
        '--', 'node', `${remoteRoot}/${paths}`, 'snapshot', '--root', remoteRoot, '--host-id', `rex:${host}`, '--rex-frame'])});
      process.stdout.write(JSON.stringify({ block_ids: ['${block}'] }));
    } else if (args[0] === 'capture') {
      assert.deepEqual(args, ['capture', '--block', '${block}', '--unwrap', '--trim']);
      process.stdout.write(process.env.FIXTURE_TRUNCATE ? 'truncated' : ${JSON.stringify(frame)});
    } else {
      assert.deepEqual(args, ['block', 'close', '${block}']);
    }
  `);

  assert.equal(f.run(['scan', '--wsl', '-invalid', remoteRoot]).status, 2);
  assert.throws(() => readFileSync(f.log), { code: 'ENOENT' });
  const report = output(f.run(['scan', '--wsl', host, remoteRoot]));
  const partial = output(f.run(['scan', '--wsl', host, remoteRoot], { FIXTURE_TRUNCATE: '1' }), 1);

  assert.deepEqual(report.reports[1].source, remote.source);
  assert.notEqual(report.reports[0].issues[0].cloneId, report.reports[1].issues[0].cloneId);
  assert.equal(partial.failures[0].code, 'rex-snapshot-invalid');
  const actions = readFileSync(f.log, 'utf8').trim().split('\n').map(line => JSON.parse(line)[4]);
  assert.deepEqual(actions, ['run', 'capture', 'block', 'run', 'capture', 'block']);
});
