import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { stageGuide } from './lane-environment.mjs';

const cli = fileURLToPath(new URL('./lane-v4-cli.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dispatch-budget-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.omo/lanes'), { recursive: true });
  const files = ['first', 'second'].map((lane_id, i) => {
    const lane = join(root, '.omo/lanes', `${lane_id}.json`);
    execFileSync(process.execPath, [cli, 'init', '--root', root, '--lane-id', lane_id,
      '--issue', String(i + 1), '--issue', String(i + 3), '--issue', String(i + 5)]);
    return lane;
  });
  return {
    files,
    async request(index, action, input) {
      const { stdout } = await promisify(execFile)(process.execPath, [cli, 'dispatch-budget', '--root', root,
        '--lane', files[index], '--action', action, '--value', JSON.stringify(input)]);
      return JSON.parse(stdout);
    },
  };
}

test('dispatch budget: racing three-axis reviews cannot partially start or change either lane', async t => {
  const { files, request } = fixture(t);
  const before = files.map(file => readFileSync(file, 'utf8'));
  const groups = [1, 2].map(issue => stageGuide({ issue, facts: {} },
    { action: 'review', dispatch: { contract: {}, code: {}, verification: {} } }).capacity);

  const waves = await Promise.all(groups.map((group, index) => request(index, 'reserve', [group])));

  const winner = waves.findIndex(wave => wave.reserved.length === 1);
  assert.notEqual(winner, -1);
  const other = 1 - winner;
  assert.equal(waves[other].reserved.length, 0);
  assert.equal(waves[other].deferred[0].reason, 'capacity');
  const { token } = waves[winner].reserved[0];
  await assert.rejects(request(other, 'release', { token }));
  assert.equal((await request(winner, 'reserve', [groups[winner]])).deferred[0].reason, 'reserved');
  await request(winner, 'release', { token });
  assert.equal((await request(other, 'reserve', [groups[other]])).reserved.length, 1);
  assert.deepEqual(files.map(file => readFileSync(file, 'utf8')), before);
});

test('dispatch budget: a 429 pauses new model requests, not running jobs or independent Node work', async t => {
  const { request } = fixture(t);
  const wave = await request(0, 'reserve', [{ issue: 1, stage: 'preflight' }, { issue: 3, stage: 'implement' }]);
  const [failed, running] = wave.reserved;
  await request(0, 'release', { token: failed.token, retryAfterMs: 30_000 });

  const next = await request(1, 'reserve', [{ issue: 2, stage: 'preflight' }, { issue: 4, stage: 'node' }]);

  assert.equal(next.deferred[0].reason, 'rate-limit');
  assert.equal(next.reserved[0].issue, 4);
  assert.equal((await request(0, 'reserve', [{ issue: 5, stage: 'node' }])).deferred[0].reason, 'capacity');
  await request(0, 'release', { token: running.token });
  await assert.rejects(request(0, 'release', { token: failed.token }));
  await assert.rejects(request(0, 'reserve', [{ issue: 1, stage: 'review', axes: [] }]));
  await assert.rejects(request(0, 'reserve', [{ issue: 2, stage: 'preflight' }]));
});

test('dispatch budget: an early reviewer 429 opens a shared cooldown without freeing sibling axes', async t => {
  const { request } = fixture(t);
  const wave = await request(0, 'reserve', [{ issue: 1, stage: 'review', axes: ['contract', 'code', 'verification'] }]);
  const { token } = wave.reserved[0];
  await assert.rejects(request(1, 'cooldown', { token, retryAfterMs: 60_000 }));
  await assert.rejects(request(0, 'cooldown', { token }));
  const held = await request(0, 'cooldown', { token, retryAfterMs: 60_000 });
  assert.equal(held.active[0].units, 3);

  const other = await request(1, 'reserve', [{ issue: 2, stage: 'implement' }]);
  assert.equal(other.deferred[0].reason, 'rate-limit');
  assert.equal(other.active[0].token, null);
  const close = await request(0, 'release', { token });
  assert.equal(close.active.length, 0);
  assert.ok(close.retryAfterMs > 0);
});
