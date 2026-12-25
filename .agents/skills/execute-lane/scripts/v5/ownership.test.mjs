import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { acquireOwnership, assertOwnership, interruptOwnership, releaseOwnership } from './ownership.mjs';

/** @param {import('node:test').TestContext} t */
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'v5-owners-')));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, '.omo'));
  const repository = join(root, 'origin.git');
  execFileSync('git', ['init', '--quiet', '--bare', repository]);
  /** @param {number} issue @param {string} execution */
  function checkoutFor(issue, execution, origin = repository) {
    const checkout = join(root, execution);
    execFileSync('git', ['clone', '--quiet', '--no-local', origin, checkout], { stdio: 'pipe', timeout: 5000 });
    return { root, repository: origin, issue, checkout, lane: 'lane', execution };
  }
  return checkoutFor;
}

/** @param {import('./ownership.mjs').Assignment[]} inputs */
async function race(inputs) {
  const script = `import {acquireOwnership} from './ownership.mjs';
    process.stdout.write(JSON.stringify(acquireOwnership(JSON.parse(process.argv[1]))))`;

  return Promise.all(inputs.map(async input => {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--input-type=module', '-e', script, JSON.stringify(input)],
      { cwd: import.meta.dirname, timeout: 10000 });
    return JSON.parse(stdout);
  }));
}

test('acquireOwnership: competing processes in separate clones admit exactly one issue writer', async t => {
  const setup = fixture(t);

  const results = await race([setup(7, 'first'), setup(7, 'second')]);

  assert.deepEqual(results.map(r => r.status).sort(), ['owned', 'waiting']);
  assert.equal(assertOwnership(results.find(r => r.status === 'owned').owner).state, 'active');
});

test('acquireOwnership: concurrent absolute origin aliases share one issue writer', async t => {
  const setup = fixture(t);
  const first = setup(7, 'first');
  const alias = join(first.root, 'link.git');
  symlinkSync(first.repository, alias);
  const second = setup(7, 'second', alias);
  assert.equal(execFileSync('git', ['-C', second.checkout, 'config', 'remote.origin.url'], { encoding: 'utf8' }).trim(), alias);

  const results = await race([first, second]);

  assert.deepEqual(results.map(r => r.status).sort(), ['owned', 'waiting']);
  const winner = results.find(r => r.owner).owner;
  assert.equal(assertOwnership({ ...winner, repository: first.repository }).state, 'active');
  assert.equal(assertOwnership({ ...winner, repository: alias }).state, 'active');
});

test('ownership: independent repositories allow the same issue but retargeting an alias invalidates its owner', t => {
  const setup = fixture(t);
  const first = setup(7, 'first');
  const other = join(first.root, 'other.git');
  const alias = join(first.root, 'link.git');
  execFileSync('git', ['init', '--quiet', '--bare', other]);
  symlinkSync(other, alias);
  const second = setup(7, 'second', alias);
  assert.equal(acquireOwnership(first).status, 'owned');
  const { owner } = acquireOwnership(second);
  assert.ok(owner);

  unlinkSync(alias);
  symlinkSync(first.repository, alias);

  assert.throws(() => assertOwnership(owner), /owner/);
  assert.throws(() => interruptOwnership(owner), /owner/);
  assert.equal(acquireOwnership(setup(7, 'third', other)).status, 'waiting');
});

test('ownership: GitHub slug, HTTPS and SSH aliases still identify one repository', t => {
  const setup = fixture(t);
  const first = setup(7, 'first');
  const second = setup(7, 'second');
  execFileSync('git', ['-C', first.checkout, 'remote', 'set-url', 'origin', 'git@github.com:Example/Repo.git']);
  execFileSync('git', ['-C', second.checkout, 'remote', 'set-url', 'origin', 'https://github.com/example/repo']);

  const { owner } = acquireOwnership({ ...first, repository: 'example/repo' });

  assert.ok(owner);
  assert.equal(assertOwnership(owner).state, 'active');
  assert.equal(acquireOwnership({ ...second, repository: 'ssh://git@github.com/example/repo.git' }).status, 'waiting');
});

test('ownership: checkout, execution and epoch are exclusive even across different issues', t => {
  const setup = fixture(t);
  const first = setup(1, 'first');
  const second = setup(2, 'second');
  const { owner } = acquireOwnership(first);
  assert.ok(owner);

  assert.equal(acquireOwnership({ ...second, checkout: first.checkout }).status, 'waiting');
  assert.equal(acquireOwnership({ ...second, execution: first.execution }).status, 'waiting');
  assert.throws(() => assertOwnership({ ...owner, checkout: second.checkout }), /owner/);
  assert.throws(() => interruptOwnership({ ...owner, epoch: 'other' }), /owner/);
  assert.throws(() => releaseOwnership(owner), /settled/);
  assert.equal(assertOwnership(owner).state, 'active');
});

test('acquireOwnership: a dirty or wrong-origin checkout is rejected without taking the issue', t => {
  const setup = fixture(t);
  const input = setup(1, 'dirty');
  writeFileSync(join(input.checkout, 'untracked'), 'preserve');

  assert.throws(() => acquireOwnership(input), /dirty/);
  const clean = setup(1, 'clean');
  assert.throws(() => acquireOwnership({ ...clean, repository: '/wrong' }), /origin/);
  assert.equal(acquireOwnership(clean).status, 'owned');
});
