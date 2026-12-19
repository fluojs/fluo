import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildVerificationPlan, readVerificationManifest } from '../../../../tooling/ci/local-verification.mjs';
import { captureMigrationReceipt, migrationCommands } from './migration-receipt-capture.mjs';
import { readMigrationCapture } from './fix-back-migration-receipt.mjs';

test('migration capture selects a closed command inventory', () => {
  const base = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  assert.deepEqual(migrationCommands(base, head), [
    { command: 'git diff --check', argv: ['git', 'diff', '--check', base, head] },
    { command: 'node --test tooling/ci/verification-plan.test.mjs',
      argv: ['node', '--test', 'tooling/ci/verification-plan.test.mjs'] },
  ]);
  assert.throws(() => migrationCommands('main', head), /commit/);
});

test('capture refuses arbitrary execution options and absent lead authority', () => {
  assert.throws(() => captureMigrationReceipt({ argv: ['node'] }), /unsupported capture option/);
  assert.throws(() => readMigrationCapture(undefined, '11111111-1111-4111-8111-111111111111'),
    /missing independently selected capture/);
});

test('migration operational inventory: manual Docker route -> separate from unit and canonical execution', () => {
  const integration = '.agents/skills/execute-lane/scripts/migration-receipt-capture.integration.mjs';
  const unit = '.agents/skills/execute-lane/scripts/migration-receipt-capture.test.mjs';
  const manifest = readVerificationManifest();
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(scripts['test:node'].startsWith('node --test '));
  const selected = globSync(scripts['test:node'].slice('node --test '.length).split(' '));
  const identity = { baseRef: 'main', baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40),
    treeSha: 'c'.repeat(40), mergeBase: 'a'.repeat(40), clean: true, root: process.cwd(),
    changedFilesDigest: 'd'.repeat(64), diffDigest: 'e'.repeat(64), worktreeStatusDigest: 'f'.repeat(64) };

  const route = manifest.manualChecks?.find(({ id }) => id === 'migration-receipt-capture');

  assert.ok(route, 'migration capture must have an explicit manual operational inventory');
  assert.equal(route.mode, 'manual');
  assert.deepEqual(route.commands, [
    { executable: 'node', argv: ['tooling/ci/verification-environment.mjs', 'prepare'], cwd: '.' },
    { executable: 'node', argv: ['--test', integration], cwd: '.' },
  ]);
  assert.ok(selected.includes(unit));
  assert.equal(selected.includes(integration), false);
  for (const options of [{}, { profile: 'extended' }]) {
    const plan = buildVerificationPlan({ changedFiles: [integration], identity, manifest, ...options });
    assert.deepEqual(plan.hostChecks, [
      { id: 'runner-integration', executable: 'node',
        argv: ['--test', 'tooling/ci/verification-runner.docker-test.mjs'], cwd: '.' },
    ]);
    assert.equal(plan.tasks.some(({ id }) => id === route.id), false);
    const commands = [...plan.hostChecks, ...plan.tasks.flatMap(({ commands }) => commands)];
    assert.equal(commands.some(({ argv }) => argv.includes(integration)), false);
    assert.ok(plan.tasks.some(({ commands }) => commands.some(({ argv }) =>
      argv.includes(options.profile === 'extended' ? 'test:verify' : 'test:node'))));
    assert.equal(Object.values(plan.testCatalog).flat().includes(integration), false);
  }
});
