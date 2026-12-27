import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reviewWave } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { aggregateReview } from './review.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const next = lane => proposal(lane.read(), lane.lead().owner, lane.observe().obs);

function originals(ref) {
  const result = readFileSync(ref.path);
  const { input, close } = JSON.parse(result);
  return close.checks.map(({ id, receipt }, index) => {
    const command = readFileSync(receipt.path);
    const native = JSON.parse(command);
    const prefix = join(dirname(receipt.path), `check-${index}`);
    const streams = process.platform === 'linux'
      ? [readFileSync(`${prefix}.stdout`), readFileSync(`${prefix}.stderr`)]
      : [native.stdout, native.stderr, native.log].map(stream => readFileSync(stream.path));
    return { id, parts: [result, readFileSync(input.path), command, ...streams] };
  });
}

function delivered(wave, expected) {
  assert.deepEqual(wave.rows.map(row => row.axis), ['contract', 'code', 'verification']);
  for (const { read } of wave.rows) {
    for (const [i, { path, id }] of wave.input.checks.entries()) {
      const received = Buffer.concat(read.chunks.filter(chunk => chunk.path === path).map(chunk => {
        const bytes = readFileSync(path).subarray(chunk.offset, chunk.offset + chunk.bytes);
        assert.equal(hash(bytes), chunk.sha256);
        return bytes;
      }));
      const offset = received.indexOf(10);
      const header = JSON.parse(received.subarray(0, offset));
      assert.equal(header.id, expected[i].id);
      assert.equal(id, expected[i].id);
      assert.deepEqual(header.lengths.map(([, length]) => length), expected[i].parts.map(part => part.length));
      assert.deepEqual(received.subarray(offset + 1), Buffer.concat(expected[i].parts));
    }
  }
}

test('review: replaying one acceptance with reordered envelope fields retains its identity', async t => {
  const lane = fixture(t);
  await lane.verified();
  const wave = reviewWave(lane);
  const returns = wave.rows.map(({ axis, raw, read }) => ({ axis, read, raw }));

  const replay = aggregateReview(wave.input, returns, wave.acceptanceId, wave.confirmed.toReversed());

  assert.deepEqual(replay.review, wave.review);
});

test('review: every axis receives each complete original; loss and withdrawal prevent a local launch', async t => {
  const lane = fixture(t, 1, ['answer', 'repeat']);
  await lane.verified();
  const wave = reviewWave(lane);
  delivered(wave, originals(lane.read().last));
  lane.update({ review: wave.review, localRequested: true });
  const { path } = wave.input.checks[1];
  for (const file of [path, wave.review.acceptancePath]) {
    renameSync(file, `${file}.held`);
    const blocked = await dispatchAttempt(lane.request('verify-local'), lane.lead());
    assert.deepEqual([blocked.status, blocked.reason], ['blocked', 'review']);
    assert.equal(lane.read().attempt, null);
    renameSync(`${file}.held`, file);
    assert.equal(next(lane).action, 'verify-local');
  }
  const withdrawn = aggregateReview(wave.input, wave.rows, wave.acceptanceId, wave.confirmed.slice(1));
  lane.update({ review: withdrawn.review });
  assert.equal(next(lane).reason, 'needs-human-check');
  lane.update({ review: wave.review });

  const result = await reconcileAttempt(await lane.run('verify-local'), lane.lead());

  assert.equal(result.status, 'passed');
  assert.equal(next(lane).action, 'create-pr');
});

test('review: complete binary originals advance, settlement-only or clipped deliveries cannot', async t => {
  const lane = fixture(t, 1, ['answer', 'repeat']);
  await lane.verified();
  const { last } = lane.read();
  const complete = originals(last).map(({ id, parts }) => {
    const [result, input, receipt, ...streams] = parts;
    const lf = Buffer.from('\n');
    const bytes = Buffer.concat([result, lf, input, lf, receipt, lf, ...streams]);
    const path = join(lane.root, id);
    writeFileSync(path, bytes, { mode: 0o400, flag: 'wx' });
    return { id, path, sha256: hash(bytes) };
  });
  const clipped = readFileSync(complete[1].path).subarray(0, -1);
  const path = join(lane.root, 'clipped');
  writeFileSync(path, clipped, { mode: 0o400, flag: 'wx' });
  const summary = complete.map(({ id }) => ({ id, path: last.path, sha256: last.sha256 }));
  for (const checks of [summary, [complete[0], { id: 'repeat', path, sha256: hash(clipped) }]]) {
    lane.update({ review: reviewWave(lane, 1, checks).review, localRequested: false });
    assert.equal(next(lane).action, 'review');
  }

  lane.update({ review: reviewWave(lane, 1, complete).review });

  assert.equal(next(lane).action, 'create-pr');
});

test('review: reformatted JSON preserves full originals but ambiguous output fields cannot advance', async t => {
  const lane = fixture(t);
  await lane.verified();
  const [{ id, parts }] = originals(lane.read().last);
  const [result, input, receipt, stdout, stderr, log] = parts;
  const full = JSON.stringify({ input: JSON.parse(input), result: JSON.parse(result),
    receipt: JSON.parse(receipt), stderr, stdout, log }, null, 2);
  const ambiguous = `{"std\\u006fut":"different",${full.slice(1)}`;
  for (const [wire, expected] of [[ambiguous, 'review'], [full, 'create-pr']]) {
    const path = join(lane.root, hash(wire));
    writeFileSync(path, wire, { mode: 0o400, flag: 'wx' });
    const wave = reviewWave(lane, 1, [{ id, path, sha256: hash(wire) }]);

    lane.update({ review: wave.review, localRequested: false });

    assert.equal(next(lane).action, expected);
  }
});
