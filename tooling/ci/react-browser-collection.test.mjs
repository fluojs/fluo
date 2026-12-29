import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('ordinary React browser collection: mixed suites -> lists only ordinary browser specs', (t) => {
  const example = fileURLToPath(new URL('../../integration-apps/react-vite-ssr/', import.meta.url));
  const fixture = mkdtempSync(join(tmpdir(), 'react-browser-collection-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  copyFileSync(join(example, 'playwright.config.ts'), join(fixture, 'playwright.config.ts'));
  symlinkSync(join(example, 'node_modules'), join(fixture, 'node_modules'), 'junction');
  mkdirSync(join(fixture, 'tests'));
  const spec = "import { test } from '@playwright/test'; test('browser case', () => {});";
  writeFileSync(join(fixture, 'tests/ordinary.spec.ts'), spec);
  writeFileSync(join(fixture, 'tests/long-session.spec.ts'), spec);
  writeFileSync(join(fixture, 'tests/node-only.test.mjs'), 'throw new Error("Node suite imported by Playwright");');
  const cli = createRequire(join(example, 'package.json')).resolve('@playwright/test/cli');

  const output = execFileSync(process.execPath, [cli, 'test', '--list', '--reporter=json'], {
    cwd: fixture,
    encoding: 'utf8',
    timeout: 30_000,
  });

  assert.deepEqual(
    JSON.parse(output).suites.map((suite) => suite.file),
    ['ordinary.spec.ts'],
  );
});
