import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { runCli } from '../cli.js';

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function setup() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-cli-test-')));
  directories.push(cwd);
  const stdout: string[] = [];
  const stderr: string[] = [];
  let updateChecks = 0;
  const run = (argv: string[], directory = cwd, env: NodeJS.ProcessEnv = {}) =>
    runCli(argv, {
      cwd: directory,
      env,
      interactive: true,
      stderr: { isTTY: true, write: (chunk) => stderr.push(chunk) },
      stdin: { isTTY: true },
      stdout: { isTTY: true, write: (chunk) => stdout.push(chunk) },
      updateCheck: {
        cacheFile: join(directory, 'update-cache.json'),
        currentVersion: '1.0.0',
        fetchLatestVersion: async () => {
          updateChecks += 1;
          return undefined;
        },
      },
    });
  return { cwd, run, stderr, stdout, updateChecks: () => updateChecks };
}

function installProbe(cwd: string) {
  const vitest = join(cwd, 'node_modules', 'vitest');
  mkdirSync(vitest, { recursive: true });
  writeFileSync(join(cwd, 'package.json'), '{"scripts":{"test":"fluo test"},"devDependencies":{"vitest":"*"}}');
  writeFileSync(join(vitest, 'package.json'), '{"name":"vitest","bin":{"vitest":"./vitest.mjs"}}');
  writeFileSync(
    join(vitest, 'vitest.mjs'),
    `console.log(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), token: process.env.PROBE }));
console.error('vitest stderr');
process.exitCode = 7;
`,
  );
}

it('runs project-local Vitest from explicit cwd without a shell, recursive script, or update check', async () => {
  const { cwd, run, stderr, stdout, updateChecks } = setup();
  installProbe(cwd);
  const args = [
    '--watch',
    '--coverage',
    '-t',
    'name with spaces; $(echo unexpected)',
    '--',
    '--help',
    '--no-update-check',
  ];

  expect(await run(['test', ...args], cwd, { PROBE: 'forwarded' })).toBe(7);
  expect(JSON.parse(stdout.join(''))).toEqual({ argv: ['run', ...args], cwd, token: 'forwarded' });
  expect(stderr.join('').trim()).toBe('vitest stderr');
  expect(updateChecks()).toBe(0);
});

it('fails when the project has no Vitest, without looking at PATH or an ancestor project', async () => {
  const { cwd, run, stderr, stdout, updateChecks } = setup();
  installProbe(cwd);
  const nested = join(cwd, 'another-app');
  const globalBin = join(cwd, 'global-bin');
  mkdirSync(nested);
  mkdirSync(globalBin);
  writeFileSync(join(nested, 'package.json'), '{"scripts":{"test":"fluo test"}}');
  writeFileSync(join(globalBin, 'vitest'), '#!/bin/sh\necho unexpected fallback\nexit 0\n', { mode: 0o755 });

  expect(await run(['test'], nested, { PATH: globalBin, NODE_PATH: join(cwd, 'node_modules') })).toBe(1);
  expect(stdout.join('')).toBe('');
  expect(stderr.join('')).toContain('Vitest is not installed in');
  expect(stderr.join('')).toContain(nested);
  expect(updateChecks()).toBe(0);
});

it.each([
  ['help', 'test'],
  ['test', '--help'],
  ['test', '-h'],
])('shows command help for fluo %s %s without requiring Vitest', async (...argv) => {
  const { run, stdout, stderr, updateChecks } = setup();

  expect(await run(argv)).toBe(0);
  expect(stdout.join('')).toContain('Usage: fluo test [Vitest arguments]');
  expect(stdout.join('')).toContain('--watch');
  expect(stdout.join('')).toContain('--coverage');
  expect(stderr.join('')).toBe('');
  expect(updateChecks()).toBe(0);
});
