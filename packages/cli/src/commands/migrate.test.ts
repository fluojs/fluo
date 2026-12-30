import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { runMigrateCommand } from './migrate.js';

const tempDirectories: string[] = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('runMigrateCommand', () => {
  it('compiles a whole applied import, injection and testing-module consumer against target declarations', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-migrated-consumer-'));
    tempDirectories.push(cwd);
    const file = join(cwd, 'consumer.ts');
    writeFileSync(join(cwd, 'package.json'), '{"type":"module"}\n');
    symlinkSync(fileURLToPath(new URL('../../../../node_modules', import.meta.url)), join(cwd, 'node_modules'), 'dir');
    writeFileSync(
      file,
      `
import { Controller, Get, Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
class Store { list(): string[] { return []; } }
@Injectable()
export class Service {
  constructor(@Inject(Store) private readonly store: Store) {}
  list(): string[] { return this.store.list(); }
}
@Controller('users')
export class UsersController {
  @Get()
  list(): string[] { return []; }
}
@Module({ controllers: [UsersController], providers: [Store, Service] })
export class AppModule {}
export async function verify(): Promise<string[]> {
  const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
  try { return (await ref.resolve<Service>(Service)).list(); }
  finally { await ref.container.dispose(); }
}
`,
    );
    const output: string[] = [];
    const errors: string[] = [];
    const exit = await runMigrateCommand(['consumer.ts', '--apply', '--json'], {
      cwd,
      stdout: { write: (message) => output.push(message) },
      stderr: { write: (message) => errors.push(message) },
    });
    expect({ exit, errors }).toEqual({ exit: 0, errors: [] });
    expect(JSON.parse(output.join(''))).toMatchObject({
      schemaVersion: 1,
      transforms: ['imports', 'injectable', 'scope', 'bootstrap', 'testing', 'tsconfig'],
      files: [{ filePath: file, changed: true, appliedTransforms: ['injectable', 'imports', 'scope', 'testing'] }],
    });
    const applied = readFileSync(file, 'utf8');
    const paths = Object.fromEntries(
      ['core', 'http', 'testing'].map((name) => [
        `@fluojs/${name}`,
        [fileURLToPath(new URL(`../../../${name}/dist/index.d.ts`, import.meta.url))],
      ]),
    );
    const compile = (source: string) => {
      const options: ts.CompilerOptions = {
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        verbatimModuleSyntax: true,
        noEmit: true,
        target: ts.ScriptTarget.ES2022,
        lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.esnext.disposable.d.ts'],
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        paths,
      };
      const host = ts.createCompilerHost(options);
      const getSourceFile = host.getSourceFile.bind(host);
      host.getSourceFile = (name, version, onError, fresh) =>
        name === file ? ts.createSourceFile(name, source, version, true) : getSourceFile(name, version, onError, fresh);
      return ts.getPreEmitDiagnostics(ts.createProgram([file], options, host));
    };
    expect(
      compile(applied).map((diagnostic) => ({
        file: diagnostic.file?.fileName,
        code: diagnostic.code,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      })),
    ).toEqual([]);
    for (const mutated of [
      applied.replace(/import \{ Test \} from ["']@fluojs\/testing["'];/u, ''),
      applied.replace('rootModule: AppModule', 'imports: [AppModule]'),
    ]) {
      expect(mutated).not.toBe(applied);
      const diagnostics = compile(mutated);
      expect(diagnostics.some((diagnostic) => diagnostic.file?.fileName === file)).toBe(true);
    }
  }, 30_000);

  it('keeps invalid option errors on stderr without JSON stdout', async () => {
    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--json', '--unknown'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Unknown option for migrate command: --unknown');
  });

  it('rejects unknown transform names in --only', async () => {
    const stderrBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--only', 'unknown'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Unknown transform(s): unknown');
  });

  it('rejects empty transform selections after --only/--skip filtering', async () => {
    const stderrBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--only', 'imports', '--skip', 'imports'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('No transforms remain');
  });

  it('reports adapter selection for an unselected bootstrap in dry-run mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
void bootstrap();
`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Mode: dry-run');
    expect(stdoutBuffer.join('')).toContain('Changed files: 0');
    expect(stdoutBuffer.join('')).toContain('Warnings: 1');
    expect(stdoutBuffer.join('')).toContain('Select a Fluo platform adapter');
  });

  it('retains adapter-unknown bootstraps and reports adapter selection', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const sourceFilePath = join(workspaceDirectory, 'src', 'main.ts');
    writeFileSync(
      sourceFilePath,
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
void bootstrap();
`,
    );

    const exitCode = await runMigrateCommand(['./src', '--apply'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    expect(exitCode).toBe(0);
    expect(migratedSource).toContain('NestFactory.create(AppModule)');
    expect(migratedSource).toContain('await app.listen(3000);');
    expect(migratedSource).not.toContain('FluoFactory.create');
  });

  it('applies an Express-backed bootstrap rewrite only when explicitly selected', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const sourceFilePath = join(workspaceDirectory, 'src', 'main.ts');
    writeFileSync(
      sourceFilePath,
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
void bootstrap();
`,
    );

    const exitCode = await runMigrateCommand(['./src', '--apply', '--platform', 'express'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    expect(exitCode).toBe(0);
    expect(migratedSource).not.toContain('NestFactory.create');
    expect(migratedSource).toContain('FluoFactory.create(AppModule, {');
    expect(migratedSource).toContain('import { ExpressHttpApplicationAdapter } from "@fluojs/platform-express";');
    expect(migratedSource).toContain('adapter: ExpressHttpApplicationAdapter.create({');
    expect(migratedSource).toMatch(/port:\s*3000/);
    expect(migratedSource).toContain('await app.listen();');
  });

  it('keeps bootstrap unchanged for CLI-selected adapter-independent transforms', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const sourceFilePath = join(workspaceDirectory, 'src', 'main.ts');
    const serviceFilePath = join(workspaceDirectory, 'src', 'users.service.ts');
    writeFileSync(
      sourceFilePath,
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
void bootstrap();
`,
    );
    writeFileSync(
      serviceFilePath,
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {}
`,
    );

    const exitCode = await runMigrateCommand(['./src', '--apply', '--only', 'injectable'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(readFileSync(sourceFilePath, 'utf8')).toContain('NestFactory.create(AppModule)');
    expect(readFileSync(serviceFilePath, 'utf8')).not.toContain('@Injectable');
  });

  it('emits structured JSON summary in dry-run mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    const sourceFilePath = join(workspaceDirectory, 'src', 'main.ts');
    writeFileSync(
      sourceFilePath,
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}
void bootstrap();
`,
    );

    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--json'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    const report = JSON.parse(output) as {
      apply: boolean;
      changedFiles: number;
      command: string;
      dryRun: boolean;
      files: {
        appliedTransforms: string[];
        changed: boolean;
        filePath: string;
        warningCount: number;
        warnings: unknown[];
      }[];
      mode: string;
      scannedFiles: number;
      transforms: string[];
      warningCount: number;
    };

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(output).not.toContain('Mode: dry-run');
    expect(report).toMatchObject({
      apply: false,
      changedFiles: 0,
      command: 'migrate',
      dryRun: true,
      mode: 'dry-run',
      scannedFiles: 1,
      warningCount: 1,
    });
    expect(report.transforms).toContain('bootstrap');
    expect(report.files).toEqual([
      {
        appliedTransforms: [],
        changed: false,
        filePath: sourceFilePath,
        warningCount: 1,
        warnings: [
          expect.objectContaining({
            category: 'bootstrap-unsupported',
            message: expect.stringContaining('Select a Fluo platform adapter'),
          }),
        ],
      },
    ]);
  });

  it('emits structured JSON summary in apply mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'app.controller.ts'),
      `import { Controller, Inject } from '@nestjs/common';

@Controller('app')
export class AppController {
  constructor(@Inject('SVC') private readonly svc: unknown) {}
}
`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply', '--json'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const report = JSON.parse(stdoutBuffer.join('')) as {
      schemaVersion: number;
      transforms: string[];
      apply: boolean;
      changedFiles: number;
      dryRun: boolean;
      files: {
        appliedTransforms: string[];
        filePath: string;
        changed: boolean;
        warningCount: number;
        warnings: { category: string; categoryLabel: string; line: number; message: string }[];
      }[];
      mode: string;
      warningCount: number;
    };

    expect(exitCode).toBe(0);
    expect(report.schemaVersion).toBe(1);
    expect(report.transforms).toEqual(['imports', 'injectable', 'scope', 'bootstrap', 'testing', 'tsconfig']);
    expect(report.apply).toBe(true);
    expect(report.dryRun).toBe(false);
    expect(report.mode).toBe('apply');
    expect(report.changedFiles).toBe(1);
    expect(report.warningCount).toBe(0);
    expect(report.files[0]?.warningCount).toBe(0);
    expect(report.files[0]?.warnings).toEqual([]);
    expect(report.files[0]).toMatchObject({
      filePath: join(workspaceDirectory, 'src', 'app.controller.ts'),
      changed: true,
      appliedTransforms: ['injectable', 'imports'],
    });
    const applied = readFileSync(join(workspaceDirectory, 'src', 'app.controller.ts'), 'utf8');
    expect(applied).toMatch(/from ["']@fluojs\/http["']/u);
    expect(applied).toMatch(/@Inject\(['"]SVC['"]\)/u);
    expect(applied).not.toContain('@nestjs/common');
    expect(applied).not.toContain('constructor(@Inject');
  });

  it('outputs "Automated rewrites:" section header for changed files', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {}
`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply', '--only', 'injectable'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('Automated rewrites:');
    expect(output).not.toContain('Changed file(s):');
  });

  it('groups manual follow-up warnings by category with label headers', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'users.controller.ts'),
      `import { Body, Controller, Post, UsePipes, ValidationPipe, Inject } from '@nestjs/common';

@Controller('users')
export class UsersController {
  constructor(
    @Inject('TOKEN') private readonly token: string,
    private readonly secondary: SecondaryDependency,
    ...remaining: readonly RemainingDependency[]
  ) {}

  @Post()
  @UsePipes(new ValidationPipe({ transform: true }))
  create(@Body() body: unknown) {
    return body;
  }
}
`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('Manual follow-up required:');
    expect(output).toMatch(/\[Unsupported constructor injection\]/);
    expect(output).toContain('Docs: https://github.com/fluojs/fluo');
    expect(output).toContain('post-codemod checklist');
  });

  it('outputs clean-run message when no warnings are produced', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    writeFileSync(
      join(workspaceDirectory, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            emitDecoratorMetadata: true,
            experimentalDecorators: true,
            strict: true,
          },
        },
        null,
        2,
      )}\n`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['.', '--apply', '--only', 'tsconfig'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('All transforms applied cleanly. No manual follow-ups detected.');
  });

  it('outputs docs link when warnings are present', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-command-'));
    tempDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'app.controller.ts'),
      `import { Controller, Inject } from '@nestjs/common';

@Controller('app')
export class AppController {
  constructor(
    @Inject('SVC') private readonly svc: unknown,
    private readonly secondary: SecondaryDependency,
    ...remaining: readonly RemainingDependency[]
  ) {}
}
`,
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runMigrateCommand(['./src', '--apply'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/migrate-from-nestjs.md',
    );
    expect(output).toContain('Use the post-codemod checklist in the migration guide to address each warning category.');
  });
});
