import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertIsolatedToolchain, createIndependentCheckout } from './isolated-fix-back.mjs';

test('isolated toolchain: alternate adopted main pins -> require each exact observation, independent of candidate and caller PATH', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fix-back-toolchain-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('/usr/bin/git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const lock = JSON.parse(readFileSync(new URL('../../../../tooling/ci/environment.lock.json', import.meta.url), 'utf8'));
  lock.node.primary.version = '24.31.2';
  lock.pnpm.version = '10.31.2';
  lock.pnpm.url = 'https://registry.npmjs.org/pnpm/-/pnpm-10.31.2.tgz';
  const put = (directory, environment) => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ packageManager: `pnpm@${environment.pnpm.version}` }));
    writeFileSync(join(directory, 'tooling/ci/environment.lock.json'), JSON.stringify(environment));
  };
  git(root, 'init', '-b', 'main');
  mkdirSync(join(root, 'tooling/ci'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), '.worktrees/\n');
  put(root, lock);
  const commit = (cwd) => {
    git(cwd, 'add', '.');
    git(cwd, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'runtime pins');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const base = commit(root);
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  const candidate = join(root, '.worktrees/source');
  git(root, 'worktree', 'add', '-b', 'issue-42', candidate, base);
  lock.node.primary.version = '24.31.3';
  lock.pnpm.version = '10.31.3';
  lock.pnpm.url = 'https://registry.npmjs.org/pnpm/-/pnpm-10.31.3.tgz';
  put(candidate, lock);
  const candidateHead = commit(candidate);
  // A caller-selected git executable must not become a source of trusted pins.
  writeFileSync(join(candidate, 'git'), '#!/bin/sh\nexit 72\n', { mode: 0o755 });
  const originalPath = process.env.PATH;
  process.env.PATH = `${candidate}:${originalPath}`;
  t.after(() => { process.env.PATH = originalPath; });
  const observed = (node, pnpm) => `${node}\0${pnpm}\0`;

  assert.doesNotThrow(() => assertIsolatedToolchain(root, base, observed('v24.31.2', '10.31.2')));
  assert.throws(() => assertIsolatedToolchain(root, base, observed('v24.31.3', '10.31.2')), /Node version mismatch/u);
  assert.throws(() => assertIsolatedToolchain(root, base, observed('v24.31.2', '10.31.3')), /pnpm version mismatch/u);
  assert.throws(() => assertIsolatedToolchain(root, candidateHead, observed('v24.31.3', '10.31.3')), /adopted clean main/u);
});

test('isolated fix-back: only the approved base reaches the private repository, never source edits or later commits', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fix-back-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  git(root, 'init', '-b', 'main');
  const commit = value => {
    writeFileSync(join(root, 'guide'), value);
    git(root, 'add', 'guide');
    git(root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test',
      '-c', 'commit.gpgsign=false', 'commit', '-m', value);
    return git(root, 'rev-parse', 'HEAD');
  };
  const base = commit('base');
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  git(root, 'remote', 'add', 'origin', 'https://github.com/fluojs/fluo.git');
  const source = join(root, '.worktrees/issue-42');
  git(root, 'worktree', 'add', '-b', 'issue-42', source, base);
  const later = commit('not accepted');
  writeFileSync(join(source, 'guide'), 'unfinished');
  const before = git(source, 'status', '--porcelain');
  const identity = { issue: 42, base, branch: 'main', repository: 'fluojs/fluo' };
  assert.throws(() => createIndependentCheckout(root, { ...identity, base: later }), /base/u);
  assert.throws(() => createIndependentCheckout(root, { ...identity, repository: 'other/repo' }), /origin/u);
  const template = join(root, 'template');
  mkdirSync(join(template, 'hooks'), { recursive: true });
  writeFileSync(join(template, 'hooks/post-checkout'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const inherited = process.env.GIT_TEMPLATE_DIR;
  git(root, 'config', '--local', 'core.hooksPath', join(template, 'hooks'));
  process.env.GIT_TEMPLATE_DIR = template;
  let checkout;
  try {
    checkout = createIndependentCheckout(root, identity);
  } finally {
    if (inherited === undefined) delete process.env.GIT_TEMPLATE_DIR;
    else process.env.GIT_TEMPLATE_DIR = inherited;
  }

  const target = join(checkout, '.worktrees/issue-42-isolated');
  assert.equal(git(target, 'rev-parse', 'HEAD'), base);
  assert.equal(git(target, 'branch', '--show-current'), 'issue-42-isolated');
  assert.equal(git(target, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(target, 'guide'), 'utf8'), 'base');
  assert.throws(() => git(target, 'cat-file', '-e', later));
  assert.equal(git(target, 'rev-parse', '--path-format=absolute', '--git-common-dir'), join(checkout, '.git'));
  assert.equal(git(checkout, 'remote', 'get-url', 'origin'), 'https://github.com/fluojs/fluo.git');
  assert.equal(statSync(join(target, 'guide')).nlink, 1);
  assert.equal(existsSync(join(checkout, '.git/objects/info/alternates')), false);
  assert.equal(existsSync(join(checkout, '.git/hooks/post-checkout')), false);
  assert.throws(() => git(checkout, 'config', '--local', '--get', 'core.hooksPath'));
  const privateHooks = join(checkout, '.git/hooks');
  mkdirSync(privateHooks);
  writeFileSync(join(privateHooks, 'pre-commit'), '#!/bin/sh\nprintf private-hook >&2\nexit 1\n', { mode: 0o755 });
  assert.throws(() => git(target, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'must run private hook'), /private-hook/u);
  assert.throws(() => createIndependentCheckout(root, identity), /EEXIST/u);
  assert.equal(git(source, 'status', '--porcelain'), before);
  assert.equal(readFileSync(join(source, 'guide'), 'utf8'), 'unfinished');
});

test('isolated fix-back: a linked destination cannot redirect preparation', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fix-back-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'elsewhere'));
  symlinkSync(join(root, 'elsewhere'), join(root, '.worktrees'));
  assert.throws(() => createIndependentCheckout(root, {
    issue: 42, base: 'a'.repeat(40), branch: 'main', repository: 'fluojs/fluo',
  }), /worktree directory/u);
});
