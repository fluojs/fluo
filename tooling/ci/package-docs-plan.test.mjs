import assert from 'node:assert/strict';
import test from 'node:test';

import { buildVerificationPlan } from './local-verification.mjs';

const identity = {
  baseRef: 'origin/main',
  baseSha: 'b'.repeat(40),
  changedFilesDigest: 'c'.repeat(64),
  clean: true,
  diffDigest: 'd'.repeat(64),
  headSha: 'a'.repeat(40),
  mergeBase: 'b'.repeat(40),
  root: '/repo',
  treeSha: 'f'.repeat(40),
  worktreeStatusDigest: '0'.repeat(64),
};

for (const [path, mode] of [
  ['packages/graphql/docs/README.md', 'docs'],
  ['packages/graphql/docs/README.ko.md', 'docs'],
  ['packages/config/docs/reload-and-watch.md', 'scoped'],
  ['packages/config/docs/reload-and-watch.ko.md', 'scoped'],
  ['packages/graphql/docs/reference/api.md', 'scoped'],
  ['packages/graphql/docs/guides/resolvers.ko.md', 'scoped'],
]) {
  test(`buildVerificationPlan: ${path} alone runs both governance checks in ${mode} mode`, () => {
    const plan = buildVerificationPlan({ changedFiles: [path], identity });

    assert.equal(plan.mode, mode);
    assert.ok(plan.companionChecks.includes('documentation-governance'));
    const { commands } = plan.tasks.find(({ id }) => id === 'static');
    for (const script of ['verify:docs', 'verify:platform-consistency-governance']) {
      assert.ok(
        commands.some(({ executable, argv }) => executable === 'pnpm' && argv.join(' ') === script),
        script,
      );
    }
    if (mode === 'scoped') {
      assert.ok(plan.tasks.some(({ id }) => id === 'packages-1'));
    }
  });
}
