import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runCli } from '../cli.js';
import { STARTER_PROFILE_REGISTRY } from './starter-profiles.js';

const toolContracts = [
  {
    config: '.oxlintrc.json',
    flag: '--no-lint',
    name: 'oxlint',
    scripts: { lint: 'oxlint --deny-warnings', 'lint:fix': 'oxlint --deny-warnings --fix' },
    version: '1.100.0',
  },
  {
    config: '.oxfmtrc.json',
    flag: '--no-format',
    name: 'oxfmt',
    scripts: { format: 'oxfmt --write', 'format:check': 'oxfmt --check' },
    version: '0.45.0',
  },
] as const;

describe('starter linting and formatting', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'fluo-quality-tools-'));
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it.each(STARTER_PROFILE_REGISTRY)('$id previews and scaffolds all four independent selections', async (profile) => {
    const { platform, runtime, shape, transport } = profile.schema;
    const args = [
      'new',
      'starter-app',
      '--starter',
      profile.starter,
      '--platform',
      platform,
      '--runtime',
      runtime,
      '--shape',
      shape,
      '--transport',
      transport,
      '--package-manager',
      'pnpm',
      '--no-install',
      '--no-git',
    ];

    for (const flags of [[], ['--no-lint'], ['--no-format'], ['--no-lint', '--no-format']]) {
      const target = join(directory, `project${flags.join('')}`);
      const projectArgs = [...args, '--target-directory', target, ...flags];
      let preview = '';

      const previewExit = await runCli([...projectArgs, '--dry-run'], {
        cwd: directory,
        interactive: false,
        stdout: { write: (text) => (preview += text) },
      });
      expect(previewExit).toBe(0);
      expect(existsSync(target)).toBe(false);
      const scaffoldExit = await runCli(projectArgs, {
        cwd: directory,
        interactive: false,
        stdout: { write: () => {} },
      });
      expect(scaffoldExit).toBe(0);

      const manifest: unknown = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
      for (const { config, flag, name, scripts, version } of toolContracts) {
        const enabled = !flags.includes(flag);
        expect(existsSync(join(target, config))).toBe(enabled);
        expect(preview.includes(config)).toBe(enabled);
        expect(preview.includes(`${name}@${version}`)).toBe(enabled);
        if (enabled) {
          expect(manifest).toMatchObject({ devDependencies: { [name]: version }, scripts });
        } else {
          expect(manifest).not.toHaveProperty(['devDependencies', name]);
        }
        for (const [script, command] of Object.entries(scripts)) {
          expect(preview.includes(`  ${script}: ${command}\n`)).toBe(enabled);
          if (!enabled) expect(manifest).not.toHaveProperty(['scripts', script]);
        }
      }
      for (const path of ['node_modules', 'pnpm-lock.yaml', '.git']) {
        expect(existsSync(join(target, path))).toBe(false);
      }
    }
  });

  it('create help includes both flags and existing configuration is not overwritten without --force', async () => {
    const config = join(directory, '.oxlintrc.json');
    writeFileSync(config, '{"existing":true}\n');
    let help = '';
    let error = '';

    const helpExit = await runCli(['create', '--help'], { stdout: { write: (text) => (help += text) } });
    const createExit = await runCli(['create', 'starter-app', '--target-directory', '.', '--no-install', '--no-git'], {
      cwd: directory,
      interactive: false,
      stdout: { write: () => {} },
      stderr: { write: (text) => (error += text) },
    });

    expect(helpExit).toBe(0);
    expect(help).toContain('--no-lint');
    expect(help).toContain('--no-format');
    expect(createExit).toBe(1);
    expect(error).toContain('is not empty');
    expect(readFileSync(config, 'utf8')).toBe('{"existing":true}\n');
    expect(existsSync(join(directory, 'package.json'))).toBe(false);
  });
});
