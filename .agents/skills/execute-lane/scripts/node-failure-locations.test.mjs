import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nodeFailureLocations } from './node-failure-locations.mjs';

test('Node spec: one deadline and one assertion require both upstream repairs', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'fluo-spec-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'deadline.test.mjs'), `
    import test from 'node:test';
    import { setTimeout as delay } from 'node:timers/promises';
    test('did not settle', { timeout: 20 }, async () => delay(200));
  `);
  writeFileSync(join(cwd, 'other.test.mjs'), `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    test('separate failure', () => assert.equal(1, 2));
  `);
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec'], {
    cwd, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: '1' },
  });

  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /ℹ fail 1\nℹ cancelled 1/u);
  assert.deepEqual(nodeFailureLocations(run.stdout).sort(), ['deadline.test.mjs', 'other.test.mjs']);
  assert.deepEqual(nodeFailureLocations(run.stdout.replace('test timed out after 20ms', 'cancelled by parent')), []);
  assert.deepEqual(nodeFailureLocations(run.stdout.replace('ℹ cancelled 1', 'ℹ cancelled 0')), []);
  assert.deepEqual(nodeFailureLocations(run.stdout.replace('ℹ tests 2', 'ℹ tests 3')), []);
  assert.deepEqual(nodeFailureLocations(run.stdout.slice(0, run.stdout.lastIndexOf('test at '))), []);
  assert.deepEqual(nodeFailureLocations(run.stdout + run.stdout), []);
});

test('Node spec: an unpaired timeout or a user interruption is not a repair candidate', () => {
  const report = `ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 0
ℹ cancelled 1
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 102

✖ failing tests:

test at fixture.test.mjs:4:1
✖ did not settle (21ms)
  'test timed out after 20ms'
`;
  assert.deepEqual(nodeFailureLocations(report), []);
  const complete = `✖ did not settle (21ms)\n${report}`;
  assert.deepEqual(nodeFailureLocations(complete), ['fixture.test.mjs']);
  assert.deepEqual(nodeFailureLocations(complete.replace('test timed out after 20ms', 'SIGINT')), []);
  assert.deepEqual(nodeFailureLocations(complete.replace('ℹ cancelled 1', 'ℹ cancelled 1\nℹ cancelled 1')), []);
  assert.deepEqual(nodeFailureLocations(complete.replace('fixture.test.mjs:4:1', 'unknown location')), []);
  const duplicate = complete.replace('ℹ tests 1', 'ℹ tests 2').replace('ℹ cancelled 1', 'ℹ cancelled 2')
    + complete.slice(complete.indexOf('test at ')).replace('fixture.test', 'another.test');
  assert.deepEqual(nodeFailureLocations(duplicate), []);
  assert.deepEqual(nodeFailureLocations(`✖ did not settle (21ms)\n${duplicate}`),
    ['fixture.test.mjs', 'another.test.mjs']);
});
