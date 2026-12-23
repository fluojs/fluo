import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkInputs } from './verification-readiness.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-ready-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe', encoding: 'utf8' }).trim();
  git('init');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'base');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  const original = process.env.PATH;
  process.env.PATH = `${bin}:${original}`;
  t.after(() => { process.env.PATH = original; });
  writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\necho 10.4.1\n', { mode: 0o755 });
  return { root, head: git('rev-parse', 'HEAD') };
}

test('readiness refuses a different checkout revision before probing tools', t => {
  const { root } = fixture(t);
  const result = checkInputs(root, ['packages/react/src/index.ts'], 'a'.repeat(40));
  assert.equal(result.status, 'input-preparation');
  assert.deepEqual(result.checks.map(item => item.label), ['checkout']);
});

test('post-integration checks report stale catalogs and missing declarations without regenerating', t => {
  const { root, head } = fixture(t);
  const app = join(root, 'examples/react-vite-ssr');
  mkdirSync(app, { recursive: true });
  mkdirSync(join(root, 'packages/cli/bin'), { recursive: true });
  writeFileSync(join(root, 'packages/cli/package.json'), JSON.stringify({ types: './dist/index.d.ts' }));
  writeFileSync(join(root, 'packages/cli/bin/fluo.mjs'), `
    if (!process.argv.includes('--check')) throw new Error('write attempted');
    console.error('STALE', process.cwd()); process.exitCode = 3;
  `);
  const result = checkInputs(root, ['packages/cli/src/index.ts'], head);
  assert.equal(result.status, 'input-preparation');
  const generated = result.checks.filter(row => row.label === 'generated catalog');
  assert.equal(generated.length, 2);
  assert.ok(generated.every(row => row.status === 3 && row.stderr.includes(row.cwd)));
  assert.equal(result.checks.find(row => row.label === 'declaration').status, 1);
});

test('an unpinned launcher blocks work before consumer checks', t => {
  const { root, head } = fixture(t);
  writeFileSync(join(root, 'bin/pnpm'), '#!/bin/sh\necho 12.25.1\n');
  const result = checkInputs(root, ['packages/react/src/index.ts'], head);
  assert.equal(result.status, 'input-preparation');
  assert.equal(result.checks.at(-1).label, 'toolchain');
  assert.equal(JSON.parse(result.checks.at(-1).stdout).tools.pnpm.observed, '12.25.1');
});
