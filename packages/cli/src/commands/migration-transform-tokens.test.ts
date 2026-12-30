import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { MIGRATION_TRANSFORMS } from '../transforms/nestjs-migrate.js';
import { runMigrateCommand } from './migrate.js';
import { MIGRATION_TRANSFORM_CLI_TOKENS, parseMigrationTransformList } from './migration-transform-tokens.js';

const temporaryDirectories: string[] = [];
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const BOOTSTRAP_AUTOMATION_BOUNDARY =
  'fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen';

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('documented migration transform tokens', () => {
  it('shares one canonical transform list with CLI token parsing', () => {
    expect(MIGRATION_TRANSFORM_CLI_TOKENS).toBe(MIGRATION_TRANSFORMS);
  });

  it.each([
    ['inject-params', 'injectable'],
    ['tests', 'testing'],
  ] as const)('normalizes legacy token %s to canonical %s', (legacyToken, canonicalToken) => {
    expect(parseMigrationTransformList(legacyToken, '--only')).toEqual([canonicalToken]);
  });

  it.each(MIGRATION_TRANSFORMS)('round-trips canonical token %s without aliases', (canonicalToken) => {
    expect(parseMigrationTransformList(canonicalToken, '--skip')).toEqual([canonicalToken]);
  });

  it('rejects unknown transform token values', () => {
    expect(() => parseMigrationTransformList('unknown', '--only')).toThrow(/unknown/);
  });

  it('trims whitespace and round-trips the full independent canonical list', () => {
    const canonical = ['imports', 'injectable', 'scope', 'bootstrap', 'testing', 'tsconfig'];
    expect(parseMigrationTransformList(' imports, injectable ,scope, bootstrap , testing,tsconfig ', '--only')).toEqual(
      canonical,
    );
    expect(parseMigrationTransformList(canonical.join(','), '--skip')).toEqual(canonical);
  });

  it.each(['', ' ', ', ,'])('rejects an empty transform list %j', (value) => {
    expect(() => parseMigrationTransformList(value, '--only')).toThrow('--only requires a non-empty');
  });

  it.each([
    'packages/cli/README.md',
    'packages/cli/README.ko.md',
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
  ])('keeps the bootstrap automation boundary in %s', (relativePath) => {
    // Given
    const documentation = readFileSync(resolve(repoRoot, relativePath), 'utf8');

    // When / Then
    expect(documentation).toContain(`<!-- ${BOOTSTRAP_AUTOMATION_BOUNDARY} -->`);
  });

  it('applies documented --only transform tokens', async () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    temporaryDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const servicePath = join(workspaceDirectory, 'src', 'users.service.ts');
    const testPath = join(workspaceDirectory, 'src', 'users.spec.ts');
    writeFileSync(
      servicePath,
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {}
`,
    );
    writeFileSync(
      testPath,
      `import { Test } from '@nestjs/testing';

class UsersModule {}

void Test.createTestingModule({ imports: [UsersModule] }).compile();
`,
    );

    // When
    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply', '--json', '--only', 'inject-params,tests'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    const report: unknown = JSON.parse(stdoutBuffer.join(''));
    expect(report).toMatchObject({
      schemaVersion: 1,
      transforms: ['injectable', 'testing'],
      files: [
        {
          appliedTransforms: ['injectable'],
          filePath: servicePath,
        },
        {
          appliedTransforms: ['testing'],
          filePath: testPath,
        },
      ],
    });
    expect(readFileSync(servicePath, 'utf8')).toBe('export class UsersService {\n}\n');
    expect(readFileSync(testPath, 'utf8')).toMatch(/Test\.createTestingModule\(\{\s*rootModule: UsersModule\s*\}\)/u);
  });

  it('applies documented --skip transform tokens', async () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    temporaryDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const servicePath = join(workspaceDirectory, 'src', 'users.service.ts');
    const testPath = join(workspaceDirectory, 'src', 'users.spec.ts');
    writeFileSync(
      servicePath,
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {}
`,
    );
    writeFileSync(
      testPath,
      `import { Test } from '@nestjs/testing';

void Test;
`,
    );

    // When
    const exitCode = await runMigrateCommand(['./src', '--apply', '--skip', 'tests'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(readFileSync(servicePath, 'utf8')).not.toContain('@Injectable');
    expect(readFileSync(testPath, 'utf8')).toBe("import { Test } from '@nestjs/testing';\n\nvoid Test;\n");
  });

  it('keeps unselected import and bootstrap bytes intact when only injectable is applied', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-only-consumer-'));
    temporaryDirectories.push(cwd);
    const service =
      "import { Controller, Injectable } from '@nestjs/common';\n@Injectable()\n@Controller('users')\nexport class Users {}\n";
    const bootstrap =
      "import { NestFactory } from '@nestjs/core';\nclass AppModule {}\nasync function main() { const app = await NestFactory.create(AppModule); await app.listen(3000); }\n";
    writeFileSync(join(cwd, 'service.ts'), service);
    writeFileSync(join(cwd, 'main.ts'), bootstrap);

    const exit = await runMigrateCommand(['.', '--apply', '--platform', 'express', '--only', ' injectable '], {
      cwd,
      stdout: { write() {} },
      stderr: { write() {} },
    });

    expect(exit).toBe(0);
    expect(readFileSync(join(cwd, 'main.ts'))).toEqual(Buffer.from(bootstrap));
    expect(readFileSync(join(cwd, 'service.ts'), 'utf8')).toMatch(
      /import \{ Controller \} from ['"]@nestjs\/common['"]/u,
    );
    expect(readFileSync(join(cwd, 'service.ts'), 'utf8')).not.toContain('@Injectable');
  });

  it('preserves stable transform values in default JSON reports', async () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    temporaryDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });

    // When
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--json'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdoutBuffer.join(''))).toMatchObject({
      schemaVersion: 1,
      transforms: ['imports', 'injectable', 'scope', 'bootstrap', 'testing', 'tsconfig'],
    });
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'rejects inherited alias token "%s" at the CLI boundary',
    async (token) => {
      // Given
      const stderrBuffer: string[] = [];
      const stdoutBuffer: string[] = [];

      // When
      const exitCode = await runMigrateCommand(['./src', '--json', '--only', token], {
        cwd: process.cwd(),
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      });

      // Then
      expect(exitCode).toBe(1);
      expect(stdoutBuffer.join('')).toBe('');
      expect(stderrBuffer.join('')).toContain(`Unknown transform(s): ${token}`);
    },
  );

  it('accepts the injectable alias at the CLI boundary', async () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    temporaryDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'users.service.ts'),
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {}
`,
    );

    // When
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply', '--json', '--only', 'injectable'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('"injectable"');
  });

  it('accepts the testing alias at the CLI boundary', async () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    temporaryDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const testPath = join(workspaceDirectory, 'src', 'users.spec.ts');
    writeFileSync(
      testPath,
      `import { Test } from '@nestjs/testing';

void Test;
`,
    );

    // When
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply', '--json', '--skip', 'testing'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('"injectable"');
    expect(stdoutBuffer.join('')).not.toContain('"testing"');
    expect(readFileSync(testPath, 'utf8')).toContain('@nestjs/testing');
  });
});
