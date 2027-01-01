import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { productionInputsPath, productionManifestDigest } from '../../../../tooling/governance/package-production-inputs.mjs';
import { contractDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { reviewInputDigest } from '../../review-head/scripts/contracts.mjs';
import { fixture, git, recordReturns } from './guard.fixture.mjs';

const runner = join(import.meta.dirname, 'verify-with-node.mjs');
const { scripts } = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url)));
const second = 'tooling/ci/second.test.mjs';

function setup(t, verify = 'pnpm test:node', { additionalTest, selected = true } = {}) {
  const context = fixture(t);
  const { cwd, root, input, allow, collect } = context;
  const file = join(cwd, 'package.json');
  const manifest = JSON.parse(readFileSync(file));
  manifest.scripts = { verify, 'test:node': scripts['test:node'] };
  writeFileSync(file, JSON.stringify(manifest));
  const inputs = join(cwd, productionInputsPath);
  const definitions = JSON.parse(readFileSync(inputs));
  definitions.manifests['package.json'] = productionManifestDigest(manifest);
  writeFileSync(inputs, JSON.stringify(definitions));
  for (const pattern of scripts['test:node'].split(' ').slice(2)) {
    const path = join(cwd, pattern.replace('*', 'example'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `import test from 'node:test'; test('covered', () => {});\n`);
  }
  if (additionalTest) { writeFileSync(join(cwd, second), additionalTest); }
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-m', 'exercise real nested pnpm and Node');
  // Make the fixture workspace the base, not a change in release inputs.
  input.base = git(cwd, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', input.base);
  writeFileSync(join(cwd, 'README.md'), 'Example: 42\n');
  git(cwd, 'add', 'README.md');
  git(cwd, 'commit', '-m', 'focused change');
  input.axes = ['contract', 'code', 'verification'];
  input.resourceImpact = selected;
  const inspection = allow('inspect');
  input.proof = collect(inspection.binding, ['node --check fixture.mjs'], selected ? 'pnpm verify' : undefined);
  const capture = (log = join(root, `${randomUUID()}.log`)) => spawnSync(process.execPath, [runner, inspection.work_sha256, log], {
    cwd, encoding: 'utf8', timeout: 60000, env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  return { ...context, capture };
}

for (const direct of ['completed', 'scheduled', 'absent', 'unselected']) {
  test(`ordinary verify is delivered but never supplies Node coverage: direct ${direct}`, t => {
    const { cwd, input, runCheck, allow, deny } = setup(t, 'node --check fixture.mjs', { selected: direct !== 'unselected' });
    const { proof } = input;
    const { binding, checks, reviews } = proof;
    const ordinary = runCheck(binding, 'pnpm verify');
    checks.push(ordinary);
    if (direct === 'completed') checks.push(runCheck(binding, 'pnpm test:node'));
    const delivery = { id: randomUUID(), checks: structuredClone(checks), artifacts: [] };
    if (direct === 'scheduled') delivery.afterReviewNode = 'pnpm test:node';
    const prepare = value => reviewInputDigest(value, checks, { binding, cwd });
    proof.reviewInput = delivery;
    proof.reviews = reviews.map(r => ({ ...r, review_input_sha256: contractDigest(delivery) }));
    recordReturns(proof);
    assert.throws(() => prepare({ ...delivery, checks: checks.filter(c => c !== ordinary) }), /review input/);
    assert.throws(() => prepare({ ...delivery, afterReviewNode: 'pnpm verify' }), /review input/);
    if (direct === 'absent') {
      deny('push', /Node evidence/);
      assert.throws(() => prepare(delivery), /review input/);
      return;
    }
    assert.equal(prepare(delivery), contractDigest(delivery));
    if (direct === 'scheduled') {
      deny('push', /Node evidence/);
      checks.push(runCheck(binding, 'pnpm test:node'));
      assert.throws(() => prepare(delivery), /review input/);
    }
    allow('push');
    if (direct === 'completed' || direct === 'scheduled') {
      const replay = [...checks.slice(0, -1), { ...ordinary, command: 'pnpm test:node' }];
      const repeated = direct === 'completed' ? { ...delivery, checks: replay } : delivery;
      const votes = reviews.map(r => ({ ...r, review_input_sha256: contractDigest(repeated) }));
      deny('push', /duplicate/, { ...input, proof: { ...proof, checks: replay, reviewInput: repeated, reviews: votes } });
      if (direct === 'completed') {
        assert.throws(() => reviewInputDigest(repeated, replay, { binding, cwd }), /duplicate/);
      }
    }
    const duplicate = [...checks, ordinary];
    assert.throws(() => reviewInputDigest({ ...delivery, checks: duplicate }, duplicate, { binding, cwd }), /duplicate/);
  });
}

for (const selected of [false, true]) {
  test(`dispatch and publication: completed verify is always delivered (Node selected: ${selected})`, t => {
    const { cwd, input, capture, allow, deny, runCheck } = setup(t, undefined, { selected });
    const { proof } = input;
    const { checks, binding, reviews } = proof;
    assert.deepEqual(binding.checks, selected ? ['pnpm test:node'] : []);
    const run = capture();
    assert.equal(run.status, 0, run.stderr);
    const verify = JSON.parse(run.stdout);
    const early = { id: randomUUID(), checks: structuredClone(checks), artifacts: [] };
    const pending = { ...early, afterReviewNode: 'pnpm verify' };
    const present = { ...early, checks: [...checks, verify] };
    const prepare = delivery => reviewInputDigest(delivery, checks, { binding, cwd });
    const respond = delivery => {
      proof.reviewInput = delivery;
      proof.reviews = reviews.map(r => ({ ...r, review_input_sha256: contractDigest(delivery) }));
      recordReturns(proof);
    };
    if (selected) {
      assert.throws(() => prepare(early), /review input/);
      assert.equal(prepare(pending), contractDigest(pending));
      deny('push', /missing required companion/);
    } else {
      assert.throws(() => prepare(pending), /review input/);
      allow('push');
    }
    checks.push(verify);
    assert.throws(() => prepare(early), /review input/);
    assert.throws(() => prepare(pending), /review input/);
    assert.throws(() => prepare({ ...present, afterReviewNode: 'pnpm verify' }), /review input/);
    respond(early);
    deny('push', /review input/);
    respond(pending);
    if (selected) allow('push');
    else deny('push', /review input/);
    assert.equal(prepare(present), contractDigest(present));
    respond(present);
    allow('push');
    checks.push(verify);
    assert.throws(() => prepare({ ...present, checks }), /duplicate|review input/);
    deny('push', /duplicate|review input/);
    checks[2] = { ...verify, command: 'pnpm test:node' };
    respond({ ...present, checks });
    deny('push', /review input/);
    checks[2] = runCheck(binding, 'pnpm test:node');
    assert.throws(() => prepare({ ...present, checks }), /duplicate/);
    respond({ ...present, checks });
    deny('push', /duplicate/);
  });
}

test('verify: a clean sparse checkout cannot omit a failing test committed in HEAD', t => {
  const { cwd, root, capture } = setup(t, undefined, { additionalTest: "throw new Error('must run');" });
  git(cwd, 'update-index', '--skip-worktree', second);
  unlinkSync(join(cwd, second));
  assert.equal(git(cwd, 'status', '--porcelain'), '');
  assert.equal(git(cwd, 'show', `HEAD:${second}`), "throw new Error('must run');");
  const log = join(root, 'missing.log');

  const run = capture(log);

  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /Node inventory/u);
  assert.equal(existsSync(log), false);
});

test('guard: reject hidden changes to committed Node inputs after an observed success', t => {
  const { cwd, capture, input, allow, deny } = setup(t, undefined,
    { additionalTest: "import test from 'node:test'; test('extra', () => {});" });
  const run = capture();
  assert.equal(run.status, 0, run.stderr);
  input.proof.checks.push(JSON.parse(run.stdout));
  assert.equal(allow('push').action, 'push');
  git(cwd, 'update-index', '--assume-unchanged', second);
  writeFileSync(join(cwd, second), "throw new Error('different input');");
  assert.equal(git(cwd, 'status', '--porcelain'), '');

  deny('push', /Node inventory/u);
});

test('verify: reject internal, aliased or occupied log paths before launching the command', t => {
  const { root, cwd, capture } = setup(t, `node -e "require('node:fs').writeFileSync('launched.log', 'yes')" && pnpm test:node`);
  const alias = join(root, 'alias');
  symlinkSync(cwd, alias, 'dir');
  const occupied = join(root, 'prior.log');
  writeFileSync(occupied, 'original');
  for (const path of [join(cwd, 'inside.log'), join(alias, 'alias.log'), occupied]) {
    const run = capture(path);

    assert.equal(existsSync(join(cwd, 'launched.log')), false, path);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /outside the checkout|EEXIST/u);
  }
  assert.equal(readFileSync(occupied, 'utf8'), 'original');
  assert.equal(existsSync(join(cwd, 'inside.log')), false);
  assert.equal(existsSync(join(cwd, 'alias.log')), false);
  const control = capture();
  assert.equal(control.status, 0, control.stderr);
  assert.equal(readFileSync(join(cwd, 'launched.log'), 'utf8'), 'yes');
});

test('guard: one observed verify covers Node, never the direct check or a different attempt', t => {
  const { capture, input, allow, deny, own, collect, cwd } = setup(t);
  const [focused] = input.proof.checks;
  const run = capture();
  assert.equal(run.status, 0, run.stderr);
  const verify = JSON.parse(run.stdout);
  assert.equal(verify.command, 'pnpm verify');
  input.proof.checks = [focused, verify];

  assert.equal(allow('push').action, 'push');

  const internal = join(cwd, 'copied.log');
  writeFileSync(internal, readFileSync(verify.log));
  input.proof.checks = [focused, { ...verify, log: internal }];
  deny('push', /outside the checkout/);
  deny('inspect', /stale review floor/, { ...input, resourceImpact: false });
  input.proof.checks = [verify];
  deny('push', /missing focused/);
  input.proof.checks = [focused, { ...verify, exitCode: 1 }];
  deny('push', /failed or missing/);
  input.proof.checks = [focused, { ...focused, command: 'pnpm verify' }];
  deny('push', /Node evidence/);
  own('push-intent');
  own('release', '--workers-closed');
  input.token = randomUUID();
  own('claim', '--workers-closed', '--remote-checked');
  const current = allow('inspect');
  input.proof = collect(current.binding, ['node --check fixture.mjs'], 'pnpm verify');
  input.proof.checks[1] = { ...verify, work_sha256: current.work_sha256 };
  deny('push', /Node evidence/);
});

test('guard: altered Node observations with a fresh outer log digest are not verify evidence', t => {
  const { cwd, capture, input, deny, runCheck } = setup(t);
  const run = capture();
  assert.equal(run.status, 0, run.stderr);
  const check = JSON.parse(run.stdout);
  const original = readFileSync(check.log, 'utf8');
  const { binding } = input.proof;
  const direct = runCheck(binding, 'pnpm test:node');
  for (const change of [
    receipt => receipt.node.cases.pop(),
    receipt => { receipt.node.headSha = input.base; },
    receipt => { receipt.node.attempt = 'a'.repeat(64); },
    receipt => { receipt.node.root = join(receipt.node.root, 'other'); },
    receipt => { receipt.node.optionsMatch = false; },
    receipt => { receipt.output += `\n${receipt.output.match(/^# fluo-node-inventory .+$/mu)[0]}\n`; },
    receipt => { receipt.exitCode = 1; },
  ]) {
    const receipt = JSON.parse(original);
    change(receipt);
    const bytes = JSON.stringify(receipt);
    writeFileSync(check.log, bytes);
    input.proof.checks[1] = { ...check, sha256: createHash('sha256').update(bytes).digest('hex') };

    deny('push', /Node evidence/);
    for (const checks of [input.proof.checks, [...input.proof.checks, direct]]) {
      const delivery = { id: randomUUID(), checks, artifacts: [] };
      assert.throws(() => reviewInputDigest(delivery, checks, { binding, cwd }), /Node evidence/);
    }
  }
});

for (const [label, verify] of [
  ['echoed command', 'echo pnpm test:node'],
  ['partial selection', 'node --test tooling/ci/example.test.mjs'],
  ['failure after Node', 'pnpm test:node && node -e "process.exit(2)"'],
]) {
  test(`verify: ${label} cannot replace the concurrent Node suite`, t => {
    const { capture } = setup(t, verify);

    const run = capture();

    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /Node evidence|pnpm verify failed/);
    assert.equal(run.stdout, '');
  });
}
