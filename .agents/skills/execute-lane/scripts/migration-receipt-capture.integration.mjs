import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { captureMigrationReceipt } from './migration-receipt-capture.mjs';
import { readMigrationCapture } from './fix-back-migration-receipt.mjs';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const docker = (...argv) => execFileSync('docker', argv, { encoding: 'utf8', timeout: 120_000 }).trim();
const verifyReference = (root, reference) => {
  const bytes = readFileSync(resolve(root, reference.path));
  assert.equal(bytes.length, reference.bytes);
  assert.equal(sha(bytes), reference.sha256);
  return bytes;
};
const assertCleanup = ({ evidence, capture_id, since, fixture, incomplete = false }) => {
  const until = new Date().toISOString();
  const events = docker('events', '--since', since, '--until', until, '--format', '{{json .}}')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const tags = [`fluo-migration-capture:${capture_id}`, `fluo-migration-dependencies:${capture_id}`];
  writeFileSync(resolve(evidence, capture_id, 'cleanup.json'), JSON.stringify({ since, until, tags, events }, null, 2));
  const images = events.filter((event) => event.Type === 'image'
    && tags.includes(event.Actor.Attributes.name));
  const imageIds = [...new Set(images.map(({ Actor }) => Actor.ID))];
  assert.deepEqual([...new Set(images.map(({ Actor }) => Actor.Attributes.name))].sort(),
    (fixture ? tags.slice(0, 1) : tags).sort(), 'every built image must have an observed identity');
  const owned = events.filter((event) => event.Type === 'container'
    && imageIds.includes(event.Actor.Attributes.image));
  const created = owned.filter(({ Action }) => Action === 'create');
  assert.equal(created.length, incomplete ? 5 : 7, 'all capture containers must be observed');
  for (const { Actor } of created) {
    assert.ok(owned.some((event) => event.Actor.ID === Actor.ID && event.Action === 'die'));
    assert.ok(owned.some((event) => event.Actor.ID === Actor.ID && event.Action === 'destroy'));
    const missing = spawnSync('docker', ['inspect', Actor.ID], { encoding: 'utf8' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /no such (?:object|container): /iu);
    assert.ok(missing.stderr.includes(Actor.ID));
  }
  for (const tag of tags) {
    const missing = spawnSync('docker', ['image', 'inspect', tag], { encoding: 'utf8' });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /no such image: /iu);
    assert.ok(missing.stderr.includes(tag));
  }
};

test('pinned isolated capture observes a real benign fixture execution', (t) => {
  const cache = resolve('node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const root = realpathSync(mkdtempSync(resolve(cache, 'migration-integration-')));
  t.diagnostic(`fixture evidence: ${root}`);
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
  const started = new Date().toISOString();
  const result = captureMigrationReceipt({ checkout, base, head,
    contract_sha256: 'a'.repeat(64), evidence_parent, fixture: true });
  const artifact = resolve(evidence_parent, result.capture_id);
  const receipt = JSON.parse(readFileSync(resolve(artifact, result.receipt.path)));
  verifyReference(artifact, result.receipt);
  verifyReference(artifact, result.observation);
  assert.equal(receipt.fixture, true);
  assert.equal(receipt.identity.head, head);
  assert.equal(receipt.identity.base, base);
  assert.equal(receipt.identity.tree, git('rev-parse', 'HEAD^{tree}'));
  assert.equal(receipt.actual.platform, 'linux');
  assert.equal(receipt.actual.arch, 'arm64');
  assert.deepEqual(receipt.commands.map(({ exit_code }) => exit_code), [0, 0]);
  assert.match(readFileSync(resolve(artifact, receipt.commands[1].stdout.path), 'utf8'), /fixture/);
  assert.equal(readFileSync(resolve(artifact, receipt.commands[1].stderr.path)).length,
    receipt.commands[1].stderr.bytes);
  for (const command of receipt.commands) {
    verifyReference(artifact, command.stdout);
    verifyReference(artifact, command.stderr);
    assert.equal(command.signal, null);
  }
  const authority = { ...result, evidence_parent, identity: receipt.identity,
    lane_id: receipt.lane_id, issue: receipt.issue,
    contract_sha256: receipt.contract_sha256, producer: receipt.producer,
    image_id: receipt.image_id, image_key: receipt.image_key, candidate_image_id: receipt.candidate_image_id };
  assert.throws(() => readMigrationCapture(authority, result.capture_id), /fixture/);
  assert.throws(() => readMigrationCapture(undefined, result.capture_id), /independently selected/);
  assertCleanup({ evidence: evidence_parent, capture_id: result.capture_id, since: started, fixture: true });

  writeFileSync(resolve(checkout, 'tooling/ci/verification-plan.test.mjs'),
    `import {test} from 'node:test';\nimport {writeFileSync} from 'node:fs';\n`
    + `writeFileSync('/proc/1/fd/1', 'unfinished fixture stdout\\n');\n`
    + `test('unfinished fixture', () => new Promise(() => { setInterval(() => {}, 1000); }));\n`);
  git('add', '.');
  git('commit', '-m', 'unfinished fixture');
  const unfinishedStarted = new Date().toISOString();
  assert.throws(() => captureMigrationReceipt({ checkout, base, head: git('rev-parse', 'HEAD'),
    contract_sha256: 'a'.repeat(64), evidence_parent, fixture: true }), /incomplete or ambiguous process completion/);
  const incomplete = readdirSync(evidence_parent).filter((id) => id !== result.capture_id);
  assert.equal(incomplete.length, 1);
  assert.equal(existsSync(resolve(evidence_parent, incomplete[0], 'receipt.json')), false);
  assert.equal(existsSync(resolve(evidence_parent, incomplete[0], '1.stdout')), true);
  assert.ok(readFileSync(resolve(evidence_parent, incomplete[0], '1.stdout')).length > 0);
  assert.equal(existsSync(resolve(evidence_parent, incomplete[0], 'observation.json')), false);
  assertCleanup({ evidence: evidence_parent, capture_id: incomplete[0], since: unfinishedStarted,
    fixture: true, incomplete: true });
});

test('operational producer runs the real approved verification-plan profile with controlled test authority', (t) => {
  const root = realpathSync(mkdtempSync(resolve('node_modules/.cache', 'migration-operational-')));
  t.diagnostic(`controlled operational evidence: ${root}`);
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
    sha256: sha(readFileSync(producerPath)),
    head: git(trusted, 'rev-parse', 'HEAD') };
  const input = { checkout, base, head, contract_sha256: contract.sha256, accepted_contract_path,
    approved_producer, lane_id: 'controlled-test-only', issue: 42, evidence_parent };
  const inputPath = resolve(root, 'capture-input.json');
  const invoke = (name, value) => {
    writeFileSync(inputPath, JSON.stringify(value));
    const result = spawnSync(process.execPath, [producerPath, inputPath], { encoding: 'utf8', timeout: 600_000 });
    writeFileSync(resolve(root, `${name}.json`), JSON.stringify({ input: value, status: result.status,
      signal: result.signal, error: result.error?.message, stdout: result.stdout, stderr: result.stderr }, null, 2));
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    return result;
  };
  const rejected = invoke('rejected-producer', { ...input, approved_producer: { ...approved_producer, sha256: '0'.repeat(64) } });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(JSON.parse(rejected.stderr).kind, 'input-preparation');
  assert.equal(readdirSync(evidence_parent).length, 0);
  const wrongContract = invoke('rejected-contract', { ...input, contract_sha256: '0'.repeat(64) });
  assert.equal(wrongContract.status, 1, wrongContract.stderr);
  assert.match(JSON.parse(wrongContract.stderr).error, /capture profile not approved/);
  assert.equal(readdirSync(evidence_parent).length, 0);
  const started = new Date().toISOString();
  const result = invoke('operational-success', input);
  assert.equal(result.status, 0, result.stderr);
  const references = JSON.parse(result.stdout);
  const artifact = resolve(evidence_parent, references.capture_id);
  const receipt = JSON.parse(readFileSync(resolve(artifact, references.receipt.path)));
  verifyReference(artifact, references.receipt);
  const observation = JSON.parse(verifyReference(artifact, references.observation));
  assert.deepEqual(observation.identity, receipt.identity);
  assert.deepEqual(observation.receipt, references.receipt);
  assert.equal(receipt.fixture, false);
  assert.deepEqual(receipt.producer, approved_producer);
  assert.equal(receipt.identity.head, head);
  assert.equal(receipt.identity.base, base);
  assert.equal(receipt.identity.tree, git(checkout, 'rev-parse', 'HEAD^{tree}'));
  assert.equal(receipt.contract_sha256, contract.sha256);
  assert.equal(receipt.issue, 42);
  assert.equal(receipt.lane_id, input.lane_id);
  assert.equal(receipt.actual.platform, 'linux');
  assert.equal(receipt.actual.arch, 'arm64');
  const [pinned] = JSON.parse(docker('image', 'inspect', receipt.image_id));
  assert.equal(pinned.Os, 'linux');
  assert.equal(pinned.Architecture, 'arm64');
  assert.equal(pinned.Config.Labels['org.fluo.verification.image-key'], receipt.image_key);
  assert.deepEqual(receipt.commands.map(({ argv }) => argv), [
    ['git', 'diff', '--check', base, head],
    ['node', '--test', 'tooling/ci/verification-plan.test.mjs'],
  ]);
  const profileOutput = readFileSync(resolve(artifact, receipt.commands[1].stdout.path), 'utf8');
  assert.deepEqual(receipt.commands.map(({ exit_code }) => exit_code), [0, 0], profileOutput);
  assert.match(profileOutput, /Vitest: zero-match selected command -> nonzero real process exit/u);
  for (const command of receipt.commands) {
    assert.equal(command.signal, null);
    verifyReference(artifact, command.stdout);
    verifyReference(artifact, command.stderr);
  }
  for (const name of ['dependency-fetch', 'candidate-build']) {
    const preparation = JSON.parse(readFileSync(resolve(artifact, `${name}.json`)));
    assert.equal(preparation.complete, true);
    assert.equal(preparation.exit_code, 0);
    assert.equal(preparation.signal, null);
    assert.equal(preparation.argv[3], name === 'dependency-fetch' ? 'default' : 'none');
    for (const stream of [preparation.stdout, preparation.stderr]) {
      const bytes = readFileSync(resolve(artifact, stream.path));
      assert.equal(bytes.length, stream.bytes);
      assert.equal(sha(bytes), stream.sha256);
    }
  }
  const authority = { ...references, evidence_parent, identity: receipt.identity,
    lane_id: receipt.lane_id, issue: receipt.issue, contract_sha256: receipt.contract_sha256,
    producer: receipt.producer, image_id: receipt.image_id, image_key: receipt.image_key,
    candidate_image_id: receipt.candidate_image_id };
  assert.equal(readMigrationCapture(authority, references.capture_id).identity.head, head);
  assert.equal(readMigrationCapture(authority, references.capture_id).identity.tree, receipt.identity.tree);
  assert.throws(() => readMigrationCapture(undefined, references.capture_id), /independently selected/);
  assertCleanup({ evidence: evidence_parent, capture_id: references.capture_id, since: started, fixture: false });

  // Write to the runner's descriptors so reporter buffering cannot hide the
  // partial streams when this committed candidate reaches the real timeout.
  const testPath = resolve(checkout, 'tooling/ci/verification-plan.test.mjs');
  writeFileSync(testPath, `import {writeFileSync} from 'node:fs';\nimport {test} from 'node:test';\n`
    + `writeFileSync('/proc/1/fd/1', 'operational incomplete stdout\\n');\n`
    + `writeFileSync('/proc/1/fd/2', 'operational incomplete stderr\\n');\n`
    + `test('unfinished operational candidate', () => new Promise(() => { setInterval(() => {}, 1000); }));\n`);
  git(checkout, 'add', 'tooling/ci/verification-plan.test.mjs');
  git(checkout, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'Controlled operational incomplete candidate');
  const incompleteStarted = new Date().toISOString();
  const unfinished = invoke('operational-incomplete', { ...input, head: git(checkout, 'rev-parse', 'HEAD') });
  assert.equal(unfinished.status, 1, unfinished.stderr);
  assert.match(JSON.parse(unfinished.stderr).error, /incomplete or ambiguous process completion/u);
  const incomplete = readdirSync(evidence_parent).filter((id) => id !== references.capture_id);
  assert.equal(incomplete.length, 1);
  const incompleteRoot = resolve(evidence_parent, incomplete[0]);
  assert.equal(existsSync(resolve(incompleteRoot, 'receipt.json')), false);
  assert.equal(existsSync(resolve(incompleteRoot, 'observation.json')), false);
  assert.match(readFileSync(resolve(incompleteRoot, '1.stdout'), 'utf8'), /operational incomplete stdout/u);
  assert.match(readFileSync(resolve(incompleteRoot, '1.stderr'), 'utf8'), /operational incomplete stderr/u);
  assertCleanup({ evidence: evidence_parent, capture_id: incomplete[0], since: incompleteStarted,
    fixture: false, incomplete: true });
  assert.equal(JSON.parse(docker('image', 'inspect', receipt.image_id))[0].Id, receipt.image_id);

  const packagePath = resolve(checkout, 'package.json');
  const manifest = JSON.parse(readFileSync(packagePath));
  writeFileSync(packagePath, JSON.stringify({ ...manifest, description: 'Different fixture dependency input' }));
  git(checkout, 'add', 'package.json');
  git(checkout, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'Change fixture manifest');
  const mismatch = invoke('rejected-dependency-input', { ...input, head: git(checkout, 'rev-parse', 'HEAD') });
  assert.equal(mismatch.status, 1, mismatch.stderr);
  assert.match(JSON.parse(mismatch.stderr).error, /candidate dependency inputs differ/);
});
