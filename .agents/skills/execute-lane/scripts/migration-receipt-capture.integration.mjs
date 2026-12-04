import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { captureMigrationReceipt } from './migration-receipt-capture.mjs';
import { readMigrationCapture } from './fix-back-migration-receipt.mjs';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';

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

test('operational producer runs the real approved verification-plan profile with controlled test authority', () => {
  const root = realpathSync(mkdtempSync(resolve('node_modules/.cache', 'migration-operational-')));
  const checkout = resolve(root, 'candidate');
  const trusted = resolve(root, 'trusted');
  const evidence_parent = resolve(root, 'evidence');
  mkdirSync(evidence_parent);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const bundle = resolve(root, 'source.bundle');
  git(process.cwd(), 'bundle', 'create', bundle, 'HEAD');
  for (const path of [checkout, trusted]) {
    git(root, 'clone', '--quiet', '--no-checkout', bundle, path);
    git(path, 'checkout', '--quiet', '--detach', 'HEAD');
  }
  const relativeProducer = '.agents/skills/execute-lane/scripts/migration-receipt-capture.mjs';
  const producerPath = resolve(trusted, relativeProducer);
  copyFileSync(resolve(relativeProducer), producerPath);
  git(trusted, 'add', relativeProducer);
  git(trusted, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--allow-empty', '-qm', 'Controlled test producer');
  const head = git(checkout, 'rev-parse', 'HEAD');
  const base = git(checkout, 'rev-parse', 'HEAD^');
  const command = 'node --test tooling/ci/verification-plan.test.mjs';
  const contract = createPreflight({ issue: 42, issue_sha256: 'a'.repeat(64), base_sha: base,
    scope: [relativeProducer], non_scope: [], predicted_files: [relativeProducer], acceptance: ['Fixture only'],
    validation: [command], validation_requirements: [{ validation: command, kind: 'local', command,
      prerequisites: { tools: [], artifacts: [] } }] });
  const accepted_contract_path = resolve(root, 'accepted.json');
  writeFileSync(accepted_contract_path, JSON.stringify(contract));
  const approved_producer = { path: producerPath,
    sha256: createHash('sha256').update(readFileSync(producerPath)).digest('hex'),
    head: git(trusted, 'rev-parse', 'HEAD') };
  const input = { checkout, base, head, contract_sha256: contract.sha256, accepted_contract_path,
    approved_producer, lane_id: 'controlled-test-only', issue: 42, evidence_parent };
  const inputPath = resolve(root, 'capture-input.json');
  const invoke = (value) => {
    writeFileSync(inputPath, JSON.stringify(value));
    return spawnSync(process.execPath, [producerPath, inputPath], { encoding: 'utf8', timeout: 600_000 });
  };
  const rejected = invoke({ ...input, approved_producer: { ...approved_producer, sha256: '0'.repeat(64) } });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(JSON.parse(rejected.stderr).kind, 'input-preparation');
  assert.equal(readdirSync(evidence_parent).length, 0);
  const wrongContract = invoke({ ...input, contract_sha256: '0'.repeat(64) });
  assert.equal(wrongContract.status, 1, wrongContract.stderr);
  assert.match(JSON.parse(wrongContract.stderr).error, /capture profile not approved/);
  const result = invoke(input);
  assert.equal(result.status, 0, result.stderr);
  const references = JSON.parse(result.stdout);
  const artifact = resolve(evidence_parent, references.capture_id);
  const receipt = JSON.parse(readFileSync(resolve(artifact, references.receipt.path)));
  assert.equal(receipt.fixture, false);
  assert.deepEqual(receipt.producer, approved_producer);
  const profileOutput = readFileSync(resolve(artifact, receipt.commands[1].stdout.path), 'utf8');
  assert.deepEqual(receipt.commands.map(({ exit_code }) => exit_code), [0, 0], profileOutput);
  assert.match(profileOutput, /Vitest: zero-match selected command -> nonzero real process exit/u);
  for (const name of ['dependency-fetch', 'candidate-build']) {
    const preparation = JSON.parse(readFileSync(resolve(artifact, `${name}.json`)));
    assert.equal(preparation.complete, true);
    assert.equal(preparation.exit_code, 0);
    assert.equal(preparation.signal, null);
    assert.equal(preparation.argv[3], name === 'dependency-fetch' ? 'default' : 'none');
    for (const stream of [preparation.stdout, preparation.stderr]) {
      const bytes = readFileSync(resolve(artifact, stream.path));
      assert.equal(bytes.length, stream.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), stream.sha256);
    }
  }
  const authority = { ...references, evidence_parent, identity: receipt.identity,
    lane_id: receipt.lane_id, issue: receipt.issue, contract_sha256: receipt.contract_sha256,
    producer: receipt.producer, image_id: receipt.image_id, image_key: receipt.image_key,
    candidate_image_id: receipt.candidate_image_id };
  assert.equal(readMigrationCapture(authority, references.capture_id).identity.head, head);
  const packagePath = resolve(checkout, 'package.json');
  const manifest = JSON.parse(readFileSync(packagePath));
  writeFileSync(packagePath, JSON.stringify({ ...manifest, description: 'Different fixture dependency input' }));
  git(checkout, 'add', 'package.json');
  git(checkout, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'Change fixture manifest');
  const mismatch = invoke({ ...input, head: git(checkout, 'rev-parse', 'HEAD') });
  assert.equal(mismatch.status, 1, mismatch.stderr);
  assert.match(JSON.parse(mismatch.stderr).error, /candidate dependency inputs differ/);
});
