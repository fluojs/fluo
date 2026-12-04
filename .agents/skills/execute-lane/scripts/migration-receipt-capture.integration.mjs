import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { captureMigrationReceipt } from './migration-receipt-capture.mjs';
import { readMigrationCapture } from './fix-back-migration-receipt.mjs';

test('pinned isolated capture observes a real benign fixture execution', () => {
  const cache = resolve('node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const root = realpathSync(mkdtempSync(resolve(cache, 'migration-integration-')));
  const checkout = resolve(root, 'candidate');
  const evidence_parent = resolve(root, 'evidence');
  mkdirSync(checkout);
  mkdirSync(evidence_parent);
  mkdirSync(resolve(checkout, 'tooling/ci'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  git('init');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(resolve(checkout, 'tooling/ci/verification-plan.test.mjs'),
    `import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n`
    + `import {existsSync} from 'node:fs';\n`
    + `test('fixture', () => { assert.equal(2 + 2, 4); assert.equal(existsSync(${JSON.stringify(evidence_parent)}), false); console.error('fixture stderr'); });\n`);
  git('add', '.');
  git('commit', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(resolve(checkout, 'receipt.md'), 'Fixture receipt\n');
  git('add', '.');
  git('commit', '-m', 'receipt');
  const head = git('rev-parse', 'HEAD');
  const result = captureMigrationReceipt({ checkout, base, head,
    contract_sha256: 'a'.repeat(64), evidence_parent, fixture: true });
  const artifact = resolve(evidence_parent, result.capture_id);
  const receipt = JSON.parse(readFileSync(resolve(artifact, result.receipt.path)));
  assert.equal(receipt.fixture, true);
  assert.equal(receipt.identity.head, head);
  assert.equal(receipt.identity.tree, git('rev-parse', 'HEAD^{tree}'));
  assert.equal(receipt.actual.platform, 'linux');
  assert.equal(receipt.actual.arch, 'arm64');
  assert.deepEqual(receipt.commands.map(({ exit_code }) => exit_code), [0, 0]);
  assert.match(readFileSync(resolve(artifact, receipt.commands[1].stdout.path), 'utf8'), /fixture/);
  assert.equal(readFileSync(resolve(artifact, receipt.commands[1].stderr.path)).length,
    receipt.commands[1].stderr.bytes);
  const authority = { ...result, evidence_parent, identity: receipt.identity,
    lane_id: receipt.lane_id, issue: receipt.issue,
    contract_sha256: receipt.contract_sha256, producer: receipt.producer,
    image_id: receipt.image_id, image_key: receipt.image_key, candidate_image_id: receipt.candidate_image_id };
  assert.throws(() => readMigrationCapture(authority, result.capture_id), /fixture/);
  assert.throws(() => readMigrationCapture(undefined, result.capture_id), /independently selected/);

  writeFileSync(resolve(checkout, 'tooling/ci/verification-plan.test.mjs'),
    `import {test} from 'node:test';\n`
    + `test('unfinished fixture', () => new Promise(() => { setInterval(() => {}, 1000); }));\n`);
  git('add', '.');
  git('commit', '-m', 'unfinished fixture');
  assert.throws(() => captureMigrationReceipt({ checkout, base, head: git('rev-parse', 'HEAD'),
    contract_sha256: 'a'.repeat(64), evidence_parent, fixture: true }), /incomplete or ambiguous process completion/);
  const incomplete = readdirSync(evidence_parent).filter((id) => id !== result.capture_id);
  assert.equal(incomplete.length, 1);
  assert.equal(existsSync(resolve(evidence_parent, incomplete[0], 'receipt.json')), false);
  assert.equal(existsSync(resolve(evidence_parent, incomplete[0], '1.stdout')), true);
});
