import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
  function checkoutFor(issue, execution) {
    const checkout = join(root, execution);
    execFileSync('git', ['clone', '--quiet', repository, checkout], { stdio: 'pipe' });
    return { root, repository, issue, checkout, lane: 'lane', execution };
  }
  return checkoutFor;
}

test('acquireOwnership: competing processes in separate clones admit exactly one issue writer', async t => {
  const setup = fixture(t);
  const script = `import {acquireOwnership} from './ownership.mjs';
    process.stdout.write(JSON.stringify(acquireOwnership(JSON.parse(process.argv[1]))))`;

  const results = await Promise.all(['first', 'second'].map(async id => {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--input-type=module', '-e', script, JSON.stringify(setup(7, id))],
      { cwd: import.meta.dirname, timeout: 10000 });
    return JSON.parse(stdout);
  }));

  assert.deepEqual(results.map(r => r.status).sort(), ['owned', 'waiting']);
  assert.equal(assertOwnership(results.find(r => r.status === 'owned').owner).state, 'active');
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
