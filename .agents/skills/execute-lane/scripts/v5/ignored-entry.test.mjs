import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspectRepository } from './attempt-checkout.mjs';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { barrier } from './handoff-barrier.fixture.mjs';
import { inspectInputs } from './inputs.mjs';
import { publish } from './publish.mjs';

for (const change of ['file', 'directory', 'visible', 'redirect', '.gitignore', '.gitattributes']) {
  test(`visibility: obstruction by ${change} after observing an ignored output`, t => {
    const lane = fixture(t);
    const { checkout } = lane.lead().owner;
    const build = join(checkout, 'build');
    const directory = () => {
      mkdirSync(join(build, 'nested'), { recursive: true });
      writeFileSync(join(build, 'nested/out.gen'), 'generated');
    };
    writeFileSync(join(checkout, '.git/info/exclude'), change === 'visible' ? '*.gen\n'
      : 'build\n!build/\n*.gen\n.gitignore\n.gitattributes\n');
    if (change === 'directory') { writeFileSync(build, 'output'); }
    else { directory(); }
    if (change.startsWith('.')) { writeFileSync(join(build, change), 'rule\n'); }
    const fence = inspectInputs(() => inspectRepository({ checkout, cleanOnly: true }));
    const moved = join(lane.root, 'old');
    renameSync(build, moved);
    if (change === 'directory') { directory(); }
    else if (change === 'redirect') { symlinkSync(moved, build); }
    else { writeFileSync(build, 'output'); }

    if (change === 'file' || change === 'directory') {
      assert.equal(lane.git('--no-optional-locks', 'status', '--porcelain', '-uall'), '');
      fence.confirm();
    } else {
      assert.throws(fence.confirm, /changed during inspection|redirected work/);
    }
  });
}

for (const change of ['file', 'directory', 'remove', 'reinclude', 'nested-reinclude', 'revoked',
  'ignored-leaves', 'remove-tree', 'visible-leaf', 'late-leaf']) {
  test(`publication: ${change} at the last Git response respects visibility and current grants`, async t => {
    const lane = fixture(t);
    await lane.verified();
    review(lane, false);
    const io = lane.lead();
    const { owner, branch, revision } = io.read();
    const { obs } = io.observe();
    const { checkout } = io.owner;
    writeFileSync(join(checkout, '.git/info/exclude'), '*.tmp\ncache/\n!keep.tmp\nbuild/*\n!build/keep\n');
    const path = join(checkout, change === 'reinclude' ? 'keep.tmp' : 'build.tmp');
    let target = path;
    if (change === 'directory' || change === 'nested-reinclude') {
      const replacement = join(lane.root, 'generated');
      mkdirSync(replacement);
      writeFileSync(join(replacement, 'out'), 'generated');
      if (change === 'nested-reinclude') { writeFileSync(join(replacement, 'keep'), 'visible'); }
      target = { path: join(checkout, change === 'directory' ? 'cache' : 'build'), replacement };
    }
    if (change === 'remove') { writeFileSync(path, 'generated'); }
    const tree = join(checkout, 'generated');
    if (['ignored-leaves', 'remove-tree', 'visible-leaf', 'late-leaf'].includes(change)) {
      const replacement = change === 'remove-tree' ? tree : join(lane.root, 'new');
      mkdirSync(join(replacement, 'child'), { recursive: true });
      writeFileSync(join(replacement, 'child/output.tmp'), 'generated');
      if (change === 'visible-leaf') { writeFileSync(join(replacement, 'child/work'), 'edit'); }
      target = { path: tree, replacement };
    }
    const gate = change === 'remove' || change === 'remove-tree' ? null : barrier(lane, target, 'status');
    const effects = [];
    let changed = false;
    const send = () => publish({ action: 'create-pr', head: obs.head, revision: io.read().revision }, { ...io,
      observe: () => ({ owner, branch, obs, tip: null, marker: null }),
      current() {
        const live = io.current();
        if (io.read().pending && !changed) {
          gate?.arm();
          live.obs.clean = lane.git('--no-optional-locks', 'status', '--porcelain', '-uall') === '';
          if (!gate) { renameSync(change === 'remove' ? path : tree, join(lane.root, 'removed')); }
          if (change === 'revoked') { lane.live.approvals.pop(); }
          changed = true;
        } else if (changed && change === 'late-leaf') {
          // The newly discovered child must already be under observation
          // when the final grant is read, not just its original parent.
          writeFileSync(join(tree, 'child/work'), 'arrived after classification');
        }
        return live;
      },
      write: pending => io.write({ ...io.read(), pending, revision: revision + 1 }),
      execute: operation => effects.push(operation.effect) });

    let result;
    try { result = await send(); } finally { await gate?.finish(); }

    const visible = { reinclude: '?? keep.tmp', 'nested-reinclude': '?? build/keep',
      'visible-leaf': '?? generated/child/work', 'late-leaf': '?? generated/child/work' }[change];
    const denied = Boolean(visible) || change === 'revoked';
    assert.equal(lane.git('status', '--porcelain', '-uall'), visible ?? '');
    assert.equal(result.status, denied ? 'blocked' : 'pending');
    assert.equal((await send()).reason, 'unconfirmed');
    assert.deepEqual(effects, denied ? [] : ['push']);
  });
}

test('gitlink: adding and removing an ignored directory in a nested repository permits settlement', async t => {
  const lane = moduleLane(t, 'nested');
  await lane.candidate();
  const io = lane.lead();
  const cache = join(io.owner.checkout, 'library/inner/cache');
  using peer = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  for (const change of ['add', 'remove']) {
    const lead = lane.lead();
    if (change === 'remove') { lane.update({ verification: undefined }); }
    const id = await lane.run('verify');
    let changed = false;

    const result = await reconcileAttempt(id, { ...lead, current() {
      peer.exec('BEGIN IMMEDIATE; ROLLBACK');
      const view = lead.current();
      if (!changed) {
        if (change === 'add') {
          mkdirSync(cache);
          writeFileSync(join(cache, 'out'), 'generated');
        } else { renameSync(cache, join(lane.root, 'removed')); }
        changed = true;
      }
      return view;
    } });

    assert.equal(lane.git('status', '--porcelain', '--ignore-submodules=none', '-uall'), '');
    assert.equal(result.status, 'passed');
    lane.rotate();
  }
});
