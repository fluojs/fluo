import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reviewWave } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { createContract } from './contract.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { publish } from './publish.mjs';
import { prepareReview } from './review.mjs';

async function changeBoth(lane, setting) {
  const { git } = lane;
  git('config', setting, 'all');
  lane.mode('hold');
  const worker = await dispatchAttempt(lane.request('implement'), lane.lead());
  assert.equal(worker.status, 'running');
  git('-C', 'library', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'new library revision', '--allow-empty');
  git('add', 'library');
  await lane.finish();
  assert.equal(git('diff', '--ignore-submodules=none', '--name-only', lane.live.baseSha, 'HEAD'), 'answer\nlibrary');
  return worker.id;
}

for (const setting of ['diff.ignoreSubmodules', 'submodule.library.ignore']) {
  test(`scope: ${setting} cannot conceal an extra gitlink in the worker commit`, async t => {
    const lane = moduleLane(t);
    const id = await changeBoth(lane, setting);

    await assert.rejects(reconcileAttempt(id, lane.lead()), /scope drift/);

    assert.equal(lane.read().candidate, undefined);
    assert.equal(lane.read().attempt.id, id);
  });
}

test('scope: an approved gitlink is present in the detached review and may be published', async t => {
  const lane = moduleLane(t, 'attached', ['answer', 'library']);
  const id = await changeBoth(lane, 'diff.ignoreSubmodules');
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'candidate');
  lane.rotate();
  lane.mode('normal');
  assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'passed');
  lane.rotate();
  const { input } = reviewWave(lane);
  lane.git('-C', input.checkout, 'config', 'submodule.library.ignore', 'all');
  lane.git('-C', input.checkout, 'config', 'diff.submodule', 'log');
  const contract = createContract(input.intake, 7,
    { scope: ['answer'], nonScope: [], checks: ['answer'], acceptance: ['42'] });
  assert.match(prepareReview({ ...input, contract }).reason, /out-of-scope/);

  const wave = reviewWave(lane);

  const common = JSON.parse(readFileSync(wave.rows[0].read.chunks[0].path));
  assert.deepEqual(common.files, ['answer', 'library']);
  assert.ok(readFileSync(common.diff.path, 'utf8').includes(`+Subproject commit ${lane.git('rev-parse', 'HEAD:library')}`));
  lane.update({ review: wave.review, localRequested: false });
  const io = lane.lead();
  const { branch, owner, revision } = io.read();
  const { obs } = io.observe();
  const effects = [];
  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ branch, owner, obs, tip: null, marker: null }),
    write: pending => io.write({ ...io.read(), pending, revision: revision + 1 }),
    execute: operation => effects.push(operation.effect) });
  assert.equal(result.status, 'pending');
  assert.deepEqual(effects, ['push']);
});
