import assert from 'node:assert/strict';
import { test } from 'node:test';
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
