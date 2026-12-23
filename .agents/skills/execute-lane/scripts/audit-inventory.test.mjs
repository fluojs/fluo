import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { auditInventory } from './audit-inventory.mjs';

test('audit ownership and runner selection come from the pinned tree even when checkout data changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-audit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (path, data) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(data));
  };
  git('init');
  const path = 'packages/studio/src/entry.test.ts';
  const project = { include: ['packages/**/*.test.ts'], exclude: [] };
  put('tooling/ci/local-verification-manifest.json', { testProjects: { packages: project, delegated: project,
    excluded: { ...project, exclude: ['packages/studio/**'] } } });
  put('packages/studio/package.json', { name: '@fluojs/studio', scripts: { test: 'pnpm --filter other test' } });
  put(path, '');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'base');
  const head = git('rev-parse', 'HEAD');
  rmSync(join(root, 'packages/studio/package.json'));
  const paths = [path];
  const rows = [{ path, owner: 'packages/studio', projects: ['packages', 'delegated'], status: 'reviewed' }];
  const check = ko => auditInventory(root, head, { paths, en: rows, ko });
  assert.equal(check(rows).inventory.length, 1);
  assert.deepEqual(check(rows).differences, []);
  for (const change of [{ owner: 'packages/cli' }, { status: 'pending' }, { projects: ['packages'] }]) {
    assert.deepEqual(check([{ ...rows[0], ...change }]).differences, [{ locale: 'ko', path }]);
  }
  assert.throws(() => check([...rows, ...rows]), /Duplicate/u);
  assert.throws(() => check(undefined), /Missing ko/u);
});
