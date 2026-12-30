import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import {
  getWarningCategoryLabel,
  groupWarningsByCategory,
  MIGRATION_TRANSFORMS,
  type MigrationWarning,
  runNestJsMigration,
  WARNING_CATEGORIES,
} from './nestjs-migrate.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function createMigrationFixture(): string {
  const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
  temporaryDirectories.push(workspaceDirectory);

  mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
  writeFileSync(join(workspaceDirectory, 'package.json'), '{"type":"module"}\n');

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

  writeFileSync(
    join(workspaceDirectory, 'src', 'users.service.ts'),
    `import { Injectable, Scope } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

@Injectable({ scope: Scope.REQUEST })
export class UsersService implements OnModuleInit {
  onModuleInit(): void {}
}
`,
  );

  writeFileSync(
    join(workspaceDirectory, 'src', 'type-only-controller.ts'),
    `import type { Controller } from '@nestjs/common';

export type ControllerContract = Controller;
`,
  );

  writeFileSync(
    join(workspaceDirectory, 'src', 'type-only-provider.ts'),
    `import { Injectable, type OnModuleInit } from '@nestjs/common';

@Injectable()
export class TypeOnlyProvider implements OnModuleInit {
  onModuleInit(): void {}
}
`,
  );

  writeFileSync(
    join(workspaceDirectory, 'src', 'users.controller.ts'),
    `import { Body, Controller, Post, UsePipes, ValidationPipe, Inject } from '@nestjs/common';

@Controller('users')
export class UsersController {
  constructor(@Inject('TOKEN') private readonly token: string) {}

  @Post()
  @UsePipes(new ValidationPipe({ transform: true }))
  create(@Body() body: unknown) {
    return body;
  }
}
`,
  );

  writeFileSync(
    join(workspaceDirectory, 'src', 'users.spec.ts'),
    `import { Test, type TestingModule } from '@nestjs/testing';
import { UsersModule } from './users.module';

describe('users', () => {
  it('works', async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [UsersModule],
    }).compile();

    expect(moduleRef).toBeDefined();
  });
});
`,
  );

  writeFileSync(
    join(workspaceDirectory, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          baseUrl: 'src',
          emitDecoratorMetadata: true,
          experimentalDecorators: true,
          paths: {
            '@app/*': ['app/*'],
            '@health': ['./health/health.module.ts'],
          },
          strict: true,
        },
      },
      null,
      2,
    )}\n`,
  );

  return workspaceDirectory;
}

describe('runNestJsMigration', () => {
  it('keeps files unchanged in dry-run mode while reporting planned changes', () => {
    const workspaceDirectory = createMigrationFixture();
    const beforeMain = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');

    const report = runNestJsMigration({
      apply: false,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });

    expect(report.scannedFiles).toBeGreaterThanOrEqual(7);
    expect(report.changedFiles).toBeGreaterThan(0);
    expect(report.warningCount).toBeGreaterThan(0);
    expect(readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8')).toBe(beforeMain);
  });

  it('retains an adapter-unknown bootstrap and reports the required platform selection', () => {
    const workspaceDirectory = createMigrationFixture();

    const firstReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'users.service.ts'), 'utf8');
    const testContent = readFileSync(join(workspaceDirectory, 'src', 'users.spec.ts'), 'utf8');
    const typeOnlyControllerContent = readFileSync(join(workspaceDirectory, 'src', 'type-only-controller.ts'), 'utf8');
    const typeOnlyProviderContent = readFileSync(join(workspaceDirectory, 'src', 'type-only-provider.ts'), 'utf8');
    const tsconfigContent = readFileSync(join(workspaceDirectory, 'tsconfig.json'), 'utf8');
    const tsconfig = JSON.parse(tsconfigContent) as {
      compilerOptions?: {
        baseUrl?: string;
        paths?: Record<string, string[]>;
      };
    };

    expect(firstReport.changedFiles).toBeGreaterThan(0);
    expect(mainContent).toContain('NestFactory.create(AppModule)');
    expect(mainContent).toContain('await app.listen(3000);');
    expect(mainContent).not.toContain('FluoFactory.create');
    expect(mainContent).not.toContain('@fluojs/platform-express');
    expect(
      firstReport.fileResults
        .flatMap((result) => result.warnings)
        .some(
          (warning) =>
            warning.category === 'bootstrap-unsupported' && warning.message.includes('Select a Fluo platform adapter'),
        ),
    ).toBe(true);
    expect(serviceContent).toMatch(/@Scope\(("|')request\1\)/);
    expect(serviceContent).not.toContain('@Injectable');
    expect(serviceContent).toContain('from "@fluojs/core"');
    expect(serviceContent).toMatch(/import type \{ OnModuleInit \} from ['"]@nestjs\/common['"];/);
    expect(typeOnlyControllerContent).toMatch(/import type \{ Controller \} from ['"]@fluojs\/http['"];/);
    expect(typeOnlyProviderContent).toMatch(/import type \{ OnModuleInit \} from ['"]@nestjs\/common['"];/);
    expect(testContent).toContain('from "@fluojs/testing"');
    expect(testContent).toMatch(/Test\.createTestingModule\(\{[\s\S]*rootModule:\s*UsersModule[\s\S]*\}\)/);
    expect(testContent).toMatch(/import \{ Test \} from ['"]@fluojs\/testing['"];/);
    expect(testContent).toMatch(/import type \{ TestingModule \} from ['"]@nestjs\/testing['"];/);
    expect(testContent).toContain('const moduleRef: TestingModule');
    expect(tsconfigContent).not.toContain('experimentalDecorators');
    expect(tsconfigContent).not.toContain('emitDecoratorMetadata');
    expect(tsconfig.compilerOptions?.baseUrl).toBeUndefined();
    expect(tsconfig.compilerOptions?.paths).toEqual({
      '@app/*': ['src/app/*'],
      '@health': ['src/health/health.module.ts'],
    });

    const emittedTypeOnlyProvider = ts.transpileModule(typeOnlyProviderContent, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: true,
      },
      fileName: 'type-only-provider.ts',
      reportDiagnostics: true,
    });

    expect(emittedTypeOnlyProvider.diagnostics).toEqual([]);
    expect(emittedTypeOnlyProvider.outputText).not.toContain('@nestjs/common');

    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });

    expect(secondReport.changedFiles).toBe(0);
  });

  it('folds a static port into an explicitly selected Express adapter', () => {
    const workspaceDirectory = createMigrationFixture();

    const report = runNestJsMigration({
      apply: true,
      bootstrapPlatform: 'express',
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');

    expect(mainContent).toContain('FluoFactory.create(AppModule, {');
    expect(mainContent).toContain('import { ExpressHttpApplicationAdapter } from "@fluojs/platform-express";');
    expect(mainContent).toContain('adapter: ExpressHttpApplicationAdapter.create({');
    expect(mainContent).toMatch(/port:\s*3000/);
    expect(mainContent).toContain('await app.listen();');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'bootstrap-unsupported'),
    ).toBe(false);
  });

  it('retains multi-argument Nest listen bootstraps and reports a port warning', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    mkdirSync(join(workspaceDirectory, 'node_modules', '@nestjs', 'core'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'app.module.ts'), 'export class AppModule {}\n');
    writeFileSync(
      join(workspaceDirectory, 'node_modules', '@nestjs', 'core', 'index.d.ts'),
      'export declare const NestFactory: { create(module: unknown): Promise<{ listen(port: number, host: string): Promise<void> }> };\n',
    );
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000, '127.0.0.1');
}

void bootstrap();
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      bootstrapPlatform: 'express',
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });
    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');
    const program = ts.createProgram([join(workspaceDirectory, 'src', 'main.ts')], {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
    });

    // Then
    expect(report.changedFiles).toBe(0);
    expect(mainContent).toContain("import { NestFactory } from '@nestjs/core';");
    expect(mainContent).toContain('NestFactory.create(AppModule)');
    expect(mainContent).toContain("await app.listen(3000, '127.0.0.1');");
    expect(mainContent).not.toContain('@fluojs/runtime');
    expect(mainContent).not.toContain('@fluojs/platform-express');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some(
          (warning) =>
            warning.category === 'bootstrap-port' && warning.message.includes('exactly one numeric port argument'),
        ),
    ).toBe(true);
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    ).toEqual([]);
  });

  it('retains unsafe single-argument Nest listen bootstraps and reports port warnings', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    mkdirSync(join(workspaceDirectory, 'node_modules', '@nestjs', 'core'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'app.module.ts'), 'export class AppModule {}\n');
    writeFileSync(
      join(workspaceDirectory, 'node_modules', '@nestjs', 'core', 'index.d.ts'),
      'export declare const NestFactory: { create(module: unknown): Promise<{ listen(port: number | string | undefined): Promise<void> }> };\n',
    );
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

declare const process: { readonly env: { readonly PORT?: string } };

async function bootstrap() {
  const stringApp = await NestFactory.create(AppModule);
  await stringApp.listen('3000');

  const environmentApp = await NestFactory.create(AppModule);
  await environmentApp.listen(process.env.PORT);

  const mixedApp = await NestFactory.create(AppModule);
  await mixedApp.listen(3000);
  await mixedApp.listen(process.env.PORT);
}

void bootstrap();
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      bootstrapPlatform: 'express',
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });
    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');
    const program = ts.createProgram([join(workspaceDirectory, 'src', 'main.ts')], {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
    });

    // Then
    expect(report.changedFiles).toBe(0);
    expect(mainContent).toContain("import { NestFactory } from '@nestjs/core';");
    expect(mainContent).toContain("await stringApp.listen('3000');");
    expect(mainContent).toContain('await environmentApp.listen(process.env.PORT);');
    expect(mainContent).toContain('NestFactory.create(AppModule)');
    expect(mainContent).toContain('await mixedApp.listen(3000);');
    expect(mainContent).toContain('await mixedApp.listen(process.env.PORT);');
    expect(mainContent).not.toContain('@fluojs/runtime');
    expect(mainContent).not.toContain('@fluojs/platform-express');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .filter(
          (warning) =>
            warning.category === 'bootstrap-port' && warning.message.includes('exactly one numeric port argument'),
        ),
    ).toHaveLength(2);
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some(
          (warning) =>
            warning.category === 'bootstrap-unsupported' && warning.message.includes('Multiple app.listen(...) calls'),
        ),
    ).toBe(true);
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    ).toEqual([]);
  });

  it('keeps a clause-level type-only import type-only after migration', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'controller.ts');
    writeFileSync(sourceFilePath, "import type { Controller } from '@nestjs/common';\n");

    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['imports']),
      targetPath: sourceFilePath,
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    expect(migratedSource).toMatch(/import type \{ Controller \} from ['"]@fluojs\/http['"];/);
  });

  it('preserves type specifiers in a mixed type and value import clause', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'module.ts');
    writeFileSync(sourceFilePath, "import { type Controller, Module } from '@nestjs/common';\n");

    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['imports']),
      targetPath: sourceFilePath,
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    expect(migratedSource).toMatch(/import type \{ Controller \} from ['"]@fluojs\/http['"];/);
    expect(migratedSource).toMatch(/import \{ Module \} from ['"]@fluojs\/core['"];/);
  });

  it('demotes an existing type-only target import when adding a runtime binding', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'module.ts');
    writeFileSync(
      sourceFilePath,
      `import type { Existing } from '@fluojs/core';
import { Module } from '@nestjs/common';

@Module({})
export class AppModule {}
`,
    );

    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['imports']),
      targetPath: sourceFilePath,
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    expect(migratedSource).toMatch(/import \{ type Existing, Module \} from ['"]@fluojs\/core['"];/);
  });

  it('drops an emptied type-only Nest import under verbatim module syntax', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'provider.ts');
    writeFileSync(
      sourceFilePath,
      `import { type Injectable } from '@nestjs/common';

@Injectable()
export class Provider {}
`,
    );

    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['injectable']),
      targetPath: sourceFilePath,
    });

    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    const emitted = ts.transpileModule(migratedSource, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: true,
      },
      fileName: sourceFilePath,
      reportDiagnostics: true,
    });

    expect(migratedSource).not.toMatch(/import\s*\{\s*\}\s*from\s*['"]@nestjs\/common['"];/);
    expect(emitted.diagnostics).toEqual([]);
    expect(emitted.outputText).not.toContain('@nestjs/common');
  });

  it('supports --only/--skip equivalent transform filtering', () => {
    const workspaceDirectory = createMigrationFixture();

    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['tsconfig']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');
    const tsconfigContent = readFileSync(join(workspaceDirectory, 'tsconfig.json'), 'utf8');
    const tsconfig = JSON.parse(tsconfigContent) as {
      compilerOptions?: {
        baseUrl?: string;
        paths?: Record<string, string[]>;
      };
    };

    expect(mainContent).toContain('NestFactory.create');
    expect(tsconfigContent).not.toContain('experimentalDecorators');
    expect(tsconfig.compilerOptions?.baseUrl).toBeUndefined();
    expect(tsconfig.compilerOptions?.paths).toEqual({
      '@app/*': ['src/app/*'],
      '@health': ['src/health/health.module.ts'],
    });
  });

  it('leaves bootstrap unchanged when only an adapter-independent transform is selected', () => {
    const workspaceDirectory = createMigrationFixture();

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['injectable']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'users.service.ts'), 'utf8');

    expect(mainContent).toContain('NestFactory.create(AppModule)');
    expect(mainContent).not.toContain('FluoFactory.create');
    expect(serviceContent).not.toContain('@Injectable');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'bootstrap-unsupported'),
    ).toBe(false);
  });

  it('keeps Nest bootstrap options and imports unchanged when they cannot be mapped safely', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  await app.listen(3000);
}

void bootstrap();
`,
    );

    const report = runNestJsMigration({
      apply: true,
      bootstrapPlatform: 'express',
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');

    expect(mainContent).toContain("import { NestFactory } from '@nestjs/core';");
    expect(mainContent).not.toContain('@fluojs/runtime');
    expect(mainContent).not.toContain('@fluojs/platform-express');
    expect(mainContent).toContain('NestFactory.create(AppModule, { bufferLogs: true })');
    expect(mainContent).toContain('await app.listen(3000);');
    expect(report.changedFiles).toBe(0);
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some(
          (warning) =>
            warning.category === 'bootstrap-unsupported' &&
            warning.message.includes('NestFactory.create options object'),
        ),
    ).toBe(true);
  });

  it('retains NestFactory imports for unsupported bootstrap calls in mixed files', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    mkdirSync(join(workspaceDirectory, 'node_modules', '@nestjs', 'core'), { recursive: true });
    mkdirSync(join(workspaceDirectory, 'node_modules', '@fluojs', 'runtime'), { recursive: true });
    mkdirSync(join(workspaceDirectory, 'node_modules', '@fluojs', 'platform-express'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'app.module.ts'), 'export class AppModule {}\n');
    writeFileSync(
      join(workspaceDirectory, 'node_modules', '@nestjs', 'core', 'index.d.ts'),
      'export declare const NestFactory: { create(module: unknown, options?: { bufferLogs?: boolean }): Promise<{ listen(port?: number): Promise<void> }> };\n',
    );
    writeFileSync(
      join(workspaceDirectory, 'node_modules', '@fluojs', 'runtime', 'index.d.ts'),
      'export declare const FluoFactory: { create(module: unknown, options: { adapter: unknown }): Promise<{ listen(): Promise<void> }> };\n',
    );
    writeFileSync(
      join(workspaceDirectory, 'node_modules', '@fluojs', 'platform-express', 'index.d.ts'),
      'export declare class ExpressHttpApplicationAdapter { static create(options: { port?: number }): ExpressHttpApplicationAdapter; }\n',
    );
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const defaultApp = await NestFactory.create(AppModule);
  await defaultApp.listen(3000);

  const bufferedApp = await NestFactory.create(AppModule, { bufferLogs: true });
  await bufferedApp.listen(4000);
}

void bootstrap();
`,
    );

    const report = runNestJsMigration({
      apply: true,
      bootstrapPlatform: 'express',
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');

    expect(mainContent).toMatch(/import\s*\{\s*NestFactory\s*\}\s*from\s*["']@nestjs\/core["'];/u);
    expect(mainContent).toMatch(/import\s*\{\s*FluoFactory\s*\}\s*from\s*["']@fluojs\/runtime["'];/u);
    expect(mainContent).toMatch(
      /import\s*\{\s*ExpressHttpApplicationAdapter\s*\}\s*from\s*["']@fluojs\/platform-express["'];/u,
    );
    expect(mainContent).toContain('FluoFactory.create(AppModule');
    expect(mainContent).toContain('NestFactory.create(AppModule, { bufferLogs: true })');
    expect(mainContent).toContain('await bufferedApp.listen(4000);');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some(
          (warning) =>
            warning.category === 'bootstrap-unsupported' &&
            warning.message.includes('NestFactory.create options object'),
        ),
    ).toBe(true);

    const program = ts.createProgram([join(workspaceDirectory, 'src', 'main.ts')], {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
    });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    expect(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
  });

  it('skips bootstrap rewrite for unsupported NestFactory.create type arguments and adapter arguments', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter());
  await app.listen(3000);
}

void bootstrap();
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const mainContent = readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8');

    expect(mainContent).toContain('NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter())');
    expect(mainContent).toContain('await app.listen(3000);');
    expect(mainContent).not.toContain('FluoFactory.create');
    expect(report.warningCount).toBeGreaterThan(0);
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.message.includes('Unsupported NestFactory.create type-argument usage')),
    ).toBe(true);
  });

  it('keeps unsupported Nest testing metadata unchanged and reports manual follow-up warning', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'users.spec.ts'),
      `import { Test, type TestingModule } from '@nestjs/testing';

describe('users', () => {
  it('works', async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [],
    }).compile();

    expect(moduleRef).toBeDefined();
  });
});
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: workspaceDirectory,
    });

    const specContent = readFileSync(join(workspaceDirectory, 'src', 'users.spec.ts'), 'utf8');

    expect(specContent).toContain('Test.createTestingModule({');
    expect(specContent).toContain('providers: []');
    expect(specContent).not.toContain('from "@fluojs/testing"');
    expect(report.warningCount).toBeGreaterThan(0);
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.message.includes('Unsupported Test.createTestingModule metadata shape')),
    ).toBe(true);
  });

  it('retains spread imports metadata with one fail-closed warning', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'users.spec.ts');
    const source = `import { Test } from '@nestjs/testing';

declare const modules: readonly unknown[];

async function createModule() {
  return Test.createTestingModule({ imports: [...modules] }).compile();
}

void createModule();
`;
    writeFileSync(sourceFilePath, source);

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(report.changedFiles).toBe(0);
    expect(report.fileResults.flatMap((result) => result.warnings)).toEqual([
      expect.objectContaining({
        category: 'testing-unsupported',
        message: expect.stringContaining('exactly one root module expression'),
      }),
    ]);
  });

  it('skips testing rewrite for unsupported builder chains and reports warning', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'users.spec.ts'),
      `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

describe('users', () => {
  it('works', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [UsersModule] })
      .useMocker(() => ({}))
      .compile();

    expect(moduleRef).toBeDefined();
  });
});
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: workspaceDirectory,
    });

    const specContent = readFileSync(join(workspaceDirectory, 'src', 'users.spec.ts'), 'utf8');

    expect(specContent).toContain('Test.createTestingModule({ imports: [UsersModule] })');
    expect(specContent).toContain('.useMocker(() => ({}))');
    expect(specContent).not.toContain('createTestingModule({ rootModule: UsersModule })');
    expect(specContent).not.toContain('from "@fluojs/testing"');
    expect(report.warningCount).toBeGreaterThan(0);
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.message.includes('Unsupported testing builder method "useMocker"')),
    ).toBe(true);
  });

  it.each([
    {
      name: 'supported later use',
      source: `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

async function createModule() {
  const builder = Test.createTestingModule({ imports: [UsersModule] });
  return builder.compile();
}

void createModule();
`,
    },
    {
      name: 'unsupported later use',
      source: `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

async function createModule() {
  const builder = Test.createTestingModule({ imports: [UsersModule] });
  builder.useMocker(() => ({}));
  return builder.compile();
}

void createModule();
`,
    },
  ])('retains detached Nest testing builders with one warning for $name', ({ source }) => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'users.spec.ts');
    writeFileSync(sourceFilePath, source);

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(report.changedFiles).toBe(0);
    expect(report.fileResults.flatMap((result) => result.warnings)).toEqual([
      expect.objectContaining({
        category: 'testing-unsupported',
        message: expect.stringContaining('directly inspectable builder chain'),
      }),
    ]);
  });

  it('normalizes specialized testing overrides to canonical provider strategies', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'users.spec.ts');
    writeFileSync(
      sourceFilePath,
      `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const GUARD_TOKEN = Symbol('guard');
const INTERCEPTOR_TOKEN = Symbol('interceptor');
const FILTER_TOKEN = Symbol('filter');
const PROVIDER_TOKEN = Symbol('provider');
const guard = {};
class Interceptor {}
const createFilter = () => ({});
class ExistingProvider {}

async function createModule() {
  return Test.createTestingModule({ imports: [UsersModule] })
    .overrideGuard(GUARD_TOKEN).useValue(guard)
    .overrideInterceptor(INTERCEPTOR_TOKEN).useClass(Interceptor)
    .overrideFilter(FILTER_TOKEN).useFactory(createFilter)
    .overrideProvider(PROVIDER_TOKEN).useExisting(ExistingProvider)
    .compile();
}

void createModule();
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    const emitted = ts.transpileModule(migratedSource, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: sourceFilePath,
      reportDiagnostics: true,
    });

    // Then
    expect(report.warningCount).toBe(0);
    expect(migratedSource).toContain('import { Test } from "@fluojs/testing";');
    expect(migratedSource).toContain('Test.createTestingModule({');
    expect(migratedSource).toContain('rootModule: UsersModule');
    expect(migratedSource).toContain('.overrideProvider(GUARD_TOKEN).useValue(guard)');
    expect(migratedSource).toContain('.overrideProvider(INTERCEPTOR_TOKEN).useClass(Interceptor)');
    expect(migratedSource).toContain('.overrideProvider(FILTER_TOKEN).useFactory(createFilter)');
    expect(migratedSource).toContain('.overrideProvider(PROVIDER_TOKEN).useExisting(ExistingProvider)');
    expect(migratedSource).not.toContain('overrideGuard');
    expect(migratedSource).not.toContain('overrideInterceptor');
    expect(migratedSource).not.toContain('overrideFilter');
    expect(migratedSource).not.toContain('@nestjs/testing');
    expect(emitted.diagnostics).toEqual([]);
  });

  it('retains batch testing overrides unchanged with one fail-closed warning', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'users.spec.ts');
    const source = `import { Test, type TestingModule as NestTestingModule } from '@nestjs/testing';
import { UsersModule } from './users.module';

async function createModule(): Promise<NestTestingModule> {
  return Test.createTestingModule({ imports: [UsersModule] })
    .overrideProviders([{ provide: 'token', useValue: 'value' }])
    .compile();
}

void createModule();
`;
    writeFileSync(sourceFilePath, source);

    // When
    const firstReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(firstReport.changedFiles).toBe(0);
    expect(firstReport.fileResults.flatMap((result) => result.warnings)).toEqual([
      expect.objectContaining({
        category: 'testing-unsupported',
        message: expect.stringContaining('overrideProviders'),
      }),
    ]);
    expect(secondReport.changedFiles).toBe(0);
    expect(secondReport.warningCount).toBe(1);
  });

  it.each([
    {
      compileCall: 'compile<NestTestingModule>()',
      name: 'compile type arguments',
    },
    {
      compileCall: 'compile({ snapshot: true })',
      name: 'snapshot compile options',
    },
    {
      compileCall: 'compile({ preview: true })',
      name: 'preview compile options',
    },
    {
      compileCall: 'compile(options)',
      name: 'arbitrary compile options',
    },
    {
      compileCall: 'compile(firstOption, secondOption)',
      name: 'multiple compile options',
    },
  ])('retains Nest testing chains with $name unchanged and emits one warning', ({ compileCall }) => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'users.spec.ts');
    const source = `import { Test, type TestingModule as NestTestingModule } from '@nestjs/testing';
import { UsersModule } from './users.module';

declare const firstOption: unknown;
declare const options: unknown;
declare const secondOption: unknown;

async function createModule(): Promise<NestTestingModule> {
  return Test.createTestingModule({ imports: [UsersModule] }).${compileCall};
}

void createModule();
`;
    writeFileSync(sourceFilePath, source);

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(report.changedFiles).toBe(0);
    expect(report.fileResults.flatMap((result) => result.warnings)).toEqual([
      expect.objectContaining({
        category: 'testing-unsupported',
      }),
    ]);
  });

  it('keeps mixed Nest testing calls separate from canonical Fluo calls without import collisions', () => {
    const workspaceDirectory = createMigrationFixture();
    const specPath = join(workspaceDirectory, 'src', 'users.spec.ts');
    writeFileSync(
      specPath,
      `import { Test, type TestingModule } from '@nestjs/testing';
import { UsersModule } from './users.module';
const FluoTest = 'occupied';
const supported: TestingModule = await Test.createTestingModule({ imports: [UsersModule] }).compile();
const unsupported = await Test.createTestingModule({ providers: [] }).compile();
void [FluoTest, supported, unsupported];
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: specPath,
    });
    const content = readFileSync(specPath, 'utf8');

    expect(content).toMatch(/import \{ Test, type TestingModule \} from ['"]@nestjs\/testing['"];/);
    expect(content).toMatch(/import \{ Test as FluoTest2 \} from ['"]@fluojs\/testing['"];/);
    expect(content).toMatch(/FluoTest2\.createTestingModule\(\{\s*rootModule: UsersModule\s*\}\)\.compile\(\)/);
    expect(content).toContain('Test.createTestingModule({ providers: [] }).compile()');
    expect(report.fileResults.flatMap((result) => result.warnings)).toEqual([
      expect.objectContaining({ category: 'testing-unsupported' }),
    ]);
    expect(
      runNestJsMigration({ apply: true, enabledTransforms: new Set(['testing']), targetPath: workspaceDirectory })
        .changedFiles,
    ).toBe(0);
  });

  it('does not rewrite an existing canonical Fluo Test import', () => {
    const workspaceDirectory = createMigrationFixture();
    const specPath = join(workspaceDirectory, 'src', 'users.spec.ts');
    const source = `import { Test, type TestingModuleRef } from '@fluojs/testing';
import { UsersModule } from './users.module';
const moduleRef: TestingModuleRef = await Test.createTestingModule({ rootModule: UsersModule }).compile();
`;
    writeFileSync(specPath, source);

    const report = runNestJsMigration({ apply: true, enabledTransforms: new Set(['testing']), targetPath: specPath });

    expect(report.changedFiles).toBe(0);
    expect(report.warningCount).toBe(0);
    expect(readFileSync(specPath, 'utf8')).toBe(source);
  });

  it('applies scope mapping when only scope transform is enabled', () => {
    const workspaceDirectory = createMigrationFixture();

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['scope']),
      targetPath: workspaceDirectory,
    });

    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'users.service.ts'), 'utf8');

    expect(report.changedFiles).toBeGreaterThan(0);
    expect(serviceContent).toContain('@Injectable({ scope: Scope.REQUEST })');
    expect(serviceContent).toMatch(/@FluoScope\(("|')request\1\)/);
    expect(serviceContent).toContain('import { Injectable');
    expect(serviceContent).toContain('import { Scope as FluoScope } from "@fluojs/core";');

    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['scope']),
      targetPath: workspaceDirectory,
    });

    expect(secondReport.changedFiles).toBe(0);
  });

  it('converts every constructor dependency to an ordered class-level Inject tuple', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'three-dependencies.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';

class SecondaryDependency {}
const PRIMARY_TOKEN = Symbol('primary');
const TERTIARY_TOKEN = Symbol('tertiary');

@Injectable()
export class ThreeDependenciesService {
  constructor(
    @Inject(PRIMARY_TOKEN) private readonly primary: string,
    private readonly secondary: SecondaryDependency,
    @Inject(TERTIARY_TOKEN) private readonly tertiary: string,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'three-dependencies.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(PRIMARY_TOKEN, SecondaryDependency, TERTIARY_TOKEN)');
    expect(serviceContent).not.toContain('constructor(@Inject');
    expect(
      report.fileResults.flatMap((result) => result.warnings).some((warning) => warning.category === 'inject-token'),
    ).toBe(false);
  });

  it('migrates Nest Inject from an overloaded constructor implementation', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'overloaded-constructor.service.ts'),
      `import { Inject as NestInject } from '@nestjs/common';

const TOKEN = Symbol('token');

export class OverloadedConstructorService {
  constructor(token: string);
  constructor(@NestInject(TOKEN) private readonly token: string) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'overloaded-constructor.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('import { Inject as NestInject } from "@fluojs/core";');
    expect(serviceContent).toContain('@NestInject(TOKEN)');
    expect(serviceContent).not.toContain('constructor(@NestInject');
    expect(
      report.fileResults.flatMap((result) => result.warnings).some((warning) => warning.category === 'inject-token'),
    ).toBe(false);
  });

  it('merges existing Fluo Inject tokens with migrated Nest Inject tokens', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'partially-migrated.service.ts'),
      `import { Inject as FluoInject } from '@fluojs/core';
import { Inject as NestInject } from '@nestjs/common';

const A_TOKEN = Symbol('a');
const B_TOKEN = Symbol('b');

@FluoInject(A_TOKEN)
export class PartiallyMigratedService {
  constructor(
    private readonly existing: object,
    @NestInject(B_TOKEN) private readonly dependency: string,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'partially-migrated.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@FluoInject(A_TOKEN, B_TOKEN)');
    expect(serviceContent.match(/@FluoInject\(/g)).toHaveLength(1);
    expect(serviceContent).not.toContain('@NestInject(');
    expect(
      report.fileResults.flatMap((result) => result.warnings).some((warning) => warning.category === 'inject-token'),
    ).toBe(false);
  });

  it('merges Nest Inject tokens into an existing namespace Fluo Inject decorator', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'namespace-decorator.service.ts'),
      `import * as Core from '@fluojs/core';
import { Inject as NestInject } from '@nestjs/common';

const A_TOKEN = Symbol('a');
const B_TOKEN = Symbol('b');

@Core.Inject(A_TOKEN)
export class NamespaceDecoratorService {
  constructor(
    private readonly existing: object,
    @NestInject(B_TOKEN) private readonly dependency: string,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'namespace-decorator.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Core.Inject(A_TOKEN, B_TOKEN)');
    expect(serviceContent.match(/@Core\.Inject\(/g)).toHaveLength(1);
    expect(serviceContent).not.toContain('@NestInject(');
    expect(report.warningCount).toBe(0);
  });

  it('normalizes legacy Fluo Inject arrays while replacing converted token positions', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'legacy-array-decorator.service.ts'),
      `import { Inject as FluoInject } from '@fluojs/core';
import { Inject as NestInject } from '@nestjs/common';

const A_TOKEN = Symbol('a');
const B_TOKEN = Symbol('b');

@FluoInject([A_TOKEN])
export class LegacyArrayDecoratorService {
  constructor(
    private readonly existing: object,
    @NestInject(B_TOKEN) private readonly dependency: string,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'legacy-array-decorator.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@FluoInject(A_TOKEN, B_TOKEN)');
    expect(serviceContent).not.toContain('@FluoInject([');
    expect(serviceContent.match(/@FluoInject\(/g)).toHaveLength(1);
    expect(report.warningCount).toBe(0);
  });

  it('reports injectable when constructor token rewriting is the only change', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'constructor-only.service.ts'),
      `import { Inject } from '@nestjs/common';

const TOKEN = Symbol('token');

export class ConstructorOnlyService {
  constructor(@Inject(TOKEN) private readonly dependency: string) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['injectable']),
      targetPath: workspaceDirectory,
    });

    // Then
    expect(report.fileResults[0]?.appliedTransforms).toEqual(['injectable']);
  });

  it('retains constructor injection when a type name collides with a runtime value', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'colliding-dependency.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';

const TOKEN = Symbol('token');
const Dependency = Symbol('wrong-token');
interface Dependency {
  readonly id: string;
}

@Injectable()
export class CollidingDependencyService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: Dependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'colliding-dependency.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).not.toContain('@Inject(TOKEN, Dependency)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructor injection when an imported type collides with a runtime value', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'imported-type-collision.service.ts'),
      `import type { Dependency } from './types';
import { Inject } from '@nestjs/common';

const TOKEN = Symbol('token');
const Dependency = Symbol('wrong-token');

export class ImportedTypeCollisionService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: Dependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'imported-type-collision.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).not.toContain('@Inject(TOKEN, Dependency)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructor injection when a class type parameter collides with a runtime value', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'generic-type-parameter-collision.service.ts'),
      `import { Inject } from '@nestjs/common';

const TOKEN = Symbol('token');
const Dependency = Symbol('wrong-token');

class Consumer<Dependency> {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: Dependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(
      join(workspaceDirectory, 'src', 'generic-type-parameter-collision.service.ts'),
      'utf8',
    );

    // Then
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).not.toContain('@Inject(TOKEN, Dependency)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('rewrites generated Inject imports when only injectable is enabled', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'injectable-only.service.ts'),
      `import { Inject } from '@nestjs/common';

const TOKEN = Symbol('token');

export class InjectableOnlyService {
  constructor(@Inject(TOKEN) private readonly dependency: string) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['injectable']),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'injectable-only.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('import { Inject } from "@fluojs/core";');
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).not.toContain('@nestjs/common');
    expect(
      report.fileResults.flatMap((result) => result.warnings).some((warning) => warning.category === 'inject-token'),
    ).toBe(false);
  });

  it('adds a named Fluo Inject import alongside a namespace core import', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'namespace-core-import.service.ts'),
      `import * as Core from '@fluojs/core';
import { Inject } from '@nestjs/common';

const TOKEN = Symbol('token');

export class NamespaceCoreImportService {
  constructor(@Inject(TOKEN) private readonly dependency: string) {}
}

void Core;
`,
    );

    // When
    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'namespace-core-import.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain("import * as Core from '@fluojs/core';");
    expect(serviceContent).toContain('import { Inject } from "@fluojs/core";');
    expect(serviceContent).toContain('@Inject(TOKEN)');
  });

  it('converts safe constructors while retaining unsafe constructors with diagnostics', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'mixed-constructor-safety.service.ts'),
      `import { Inject } from '@nestjs/common';

const SAFE_TOKEN = Symbol('safe');
const UNSAFE_TOKEN = Symbol('unsafe');

export class SafeConstructorService {
  constructor(@Inject(SAFE_TOKEN) private readonly dependency: string) {}
}

export class UnsafeConstructorService {
  constructor(
    @Inject(UNSAFE_TOKEN) private readonly dependency: string,
    ...remaining: readonly unknown[]
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'mixed-constructor-safety.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('import { Inject as FluoInject } from "@fluojs/core";');
    expect(serviceContent).toContain("import { Inject } from '@nestjs/common';");
    expect(serviceContent).toContain('@FluoInject(SAFE_TOKEN)');
    expect(serviceContent).toContain('@Inject(UNSAFE_TOKEN)');
    expect(serviceContent).toContain('...remaining: readonly unknown[]');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains unsafe constructor dependencies and reports an unsupported inject-token diagnostic', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'unsafe-dependencies.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';

const PRIMARY_TOKEN = Symbol('primary');

@Injectable()
export class UnsafeDependenciesService {
  constructor(
    @Inject(PRIMARY_TOKEN) private readonly primary: string,
    private readonly secondary: SecondaryDependency,
    ...remaining: readonly RemainingDependency[]
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'unsafe-dependencies.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(PRIMARY_TOKEN)');
    expect(serviceContent).toContain('...remaining: readonly RemainingDependency[]');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructors that infer a token from an unresolved value import', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'unresolved-import.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';
import { ImportedDependency } from './dependencies';

const TOKEN = Symbol('token');

@Injectable()
export class UnresolvedImportService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: ImportedDependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'unresolved-import.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain("import { Inject } from '@nestjs/common';");
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructors that infer a token from an import type', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'import-type.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';
import type { ImportedDependency } from './dependencies';

const TOKEN = Symbol('token');

@Injectable()
export class ImportTypeService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: ImportedDependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'import-type.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain("import { Inject } from '@nestjs/common';");
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructors that infer a token from an interface', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'interface.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';

interface InterfaceDependency {}
const TOKEN = Symbol('token');

@Injectable()
export class InterfaceService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: InterfaceDependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'interface.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).toContain('dependency: InterfaceDependency');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('retains constructors that infer a token from a type alias', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'type-alias.service.ts'),
      `import { Inject, Injectable } from '@nestjs/common';

type AliasDependency = { readonly id: string };
const TOKEN = Symbol('token');

@Injectable()
export class TypeAliasService {
  constructor(
    @Inject(TOKEN) private readonly token: string,
    private readonly dependency: AliasDependency,
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'type-alias.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('@Inject(TOKEN)');
    expect(serviceContent).toContain('dependency: AliasDependency');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('converts a safe aliased Nest Inject decorator', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'aliased-inject.service.ts'),
      `import { Inject as NestInject, Injectable } from '@nestjs/common';

const TOKEN = Symbol('token');
class RuntimeDependency {}

@Injectable()
export class AliasedInjectService {
  constructor(
    @NestInject(TOKEN) private readonly token: string,
    private readonly dependency: RuntimeDependency,
  ) {}
}
`,
    );

    // When
    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'aliased-inject.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain('import { Inject as NestInject } from "@fluojs/core";');
    expect(serviceContent).toContain('@NestInject(TOKEN, RuntimeDependency)');
  });

  it('retains unsafe aliased Nest Inject decorators with a diagnostic', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'unsafe-aliased-inject.service.ts'),
      `import { Inject as NestInject, Injectable } from '@nestjs/common';

const TOKEN = Symbol('token');

@Injectable()
export class UnsafeAliasedInjectService {
  constructor(
    @NestInject(TOKEN) private readonly token: string,
    private readonly dependency: Dependency,
    ...remaining: readonly RemainingDependency[]
  ) {}
}
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'unsafe-aliased-inject.service.ts'), 'utf8');

    // Then
    expect(serviceContent).toContain("import { Inject as NestInject } from '@nestjs/common';");
    expect(serviceContent).toContain('@NestInject(TOKEN)');
    expect(
      report.fileResults
        .flatMap((result) => result.warnings)
        .some((warning) => warning.category === 'inject-token-unsupported'),
    ).toBe(true);
  });

  it('emits a runtime Inject binding from a mixed type/value core import', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'type-only-core-import.service.ts'),
      `import { type InjectionToken } from '@fluojs/core';
import { Inject as NestInject, Injectable } from '@nestjs/common';

const TOKEN = Symbol('token');
class RuntimeDependency {}
type RuntimeMarker = InjectionToken;

@Injectable()
export class TypeOnlyCoreImportService {
  constructor(
    @NestInject(TOKEN) private readonly token: string,
    private readonly dependency: RuntimeDependency,
  ) {}
}
`,
    );

    // When
    runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });
    const serviceContent = readFileSync(join(workspaceDirectory, 'src', 'type-only-core-import.service.ts'), 'utf8');
    const emitted = ts.transpileModule(serviceContent, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });

    // Then
    expect(serviceContent).toContain("import { type InjectionToken, Inject as NestInject } from '@fluojs/core';");
    expect(emitted.diagnostics).toEqual([]);
    expect(emitted.outputText).toContain("import { Inject as NestInject } from '@fluojs/core';");
    expect(emitted.outputText).toContain('NestInject(TOKEN, RuntimeDependency)');
    expect(emitted.outputText).not.toContain('InjectionToken');
  });

  it('attaches correct warning categories to each warning type', () => {
    const workspaceDirectory = createMigrationFixture();

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(MIGRATION_TRANSFORMS),
      targetPath: workspaceDirectory,
    });

    const allWarnings = report.fileResults.flatMap((result) => result.warnings);

    expect(allWarnings.length).toBeGreaterThan(0);

    for (const warning of allWarnings) {
      expect(WARNING_CATEGORIES).toContain(warning.category);
      expect(warning.category).toBeTruthy();
    }

    const categories = new Set(allWarnings.map((w) => w.category));
    expect(categories.has('inject-token-unsupported')).toBe(false);
    expect(categories.has('request-dto')).toBe(true);
    expect(categories.has('pipe-converter')).toBe(true);
  });

  it('attaches bootstrap-unsupported category to unsupported NestFactory.create variants', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter());
  await app.listen(3000);
}

void bootstrap();
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const allWarnings = report.fileResults.flatMap((result) => result.warnings);
    const bootstrapWarnings = allWarnings.filter((w) => w.category === 'bootstrap-unsupported');
    expect(bootstrapWarnings.length).toBeGreaterThan(0);
  });

  it('attaches bootstrap-unsupported category to NestFactory.create options objects', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'main.ts'),
      `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  await app.listen(3000);
}

void bootstrap();
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['bootstrap']),
      targetPath: workspaceDirectory,
    });

    const allWarnings = report.fileResults.flatMap((result) => result.warnings);
    const bootstrapWarnings = allWarnings.filter((w) => w.category === 'bootstrap-unsupported');
    expect(bootstrapWarnings.length).toBeGreaterThan(0);
  });

  it('attaches testing-unsupported category to unsupported testing patterns', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'src', 'users.spec.ts'),
      `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

describe('users', () => {
  it('works', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [UsersModule] })
      .useMocker(() => ({}))
      .compile();

    expect(moduleRef).toBeDefined();
  });
});
`,
    );

    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: workspaceDirectory,
    });

    const allWarnings = report.fileResults.flatMap((result) => result.warnings);
    const testingWarnings = allWarnings.filter((w) => w.category === 'testing-unsupported');
    expect(testingWarnings.length).toBeGreaterThan(0);
  });

  it('migrates the imported Nest Test alias without rewriting shadowed Test bindings', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'aliased-testing.spec.ts');
    writeFileSync(
      sourceFilePath,
      `import { Test as NestTest } from '@nestjs/testing';
import { UsersModule } from './users.module';

const Test = { createTestingModule: () => 'local test helper' };

async function createModule() {
  const migrated = await NestTest.createTestingModule({ imports: [UsersModule] }).compile();
  const shadowed = ((Test: { createTestingModule(options: unknown): { compile(): unknown } }) =>
    Test.createTestingModule({ imports: [UsersModule] }).compile())({
      createTestingModule: () => ({ compile: () => undefined }),
    });

  return [migrated, shadowed];
}

void createModule();
`,
    );

    // When
    const firstReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const migratedSource = readFileSync(sourceFilePath, 'utf8');
    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(migratedSource).toMatch(/import \{ Test as NestTest \} from ['"]@fluojs\/testing['"];/);
    expect(migratedSource).not.toContain('@nestjs/testing');
    expect(migratedSource).toContain('NestTest.createTestingModule({');
    expect(migratedSource).toContain('rootModule: UsersModule');
    expect(migratedSource).toContain("const Test = { createTestingModule: () => 'local test helper' };");
    expect(migratedSource).toContain('Test.createTestingModule({ imports: [UsersModule] }).compile()');
    expect(firstReport.warningCount).toBe(0);
    expect(secondReport.changedFiles).toBe(0);
  });

  it('retains a Nest Test import when every matching identifier is shadowed', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'shadowed-testing.spec.ts');
    const source = `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

function createModule(Test: { createTestingModule(options: unknown): { compile(): unknown } }) {
  return Test.createTestingModule({ imports: [UsersModule] }).compile();
}

void createModule({ createTestingModule: () => ({ compile: () => undefined }) });
`;
    writeFileSync(sourceFilePath, source);

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(report.changedFiles).toBe(0);
    expect(report.warningCount).toBe(0);
  });

  it('normalizes specialized overrides through transparent testing chain wrappers', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'wrapped-overrides.spec.ts');
    writeFileSync(
      sourceFilePath,
      `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const GUARD = Symbol('guard');
const INTERCEPTOR = Symbol('interceptor');
const FILTER = Symbol('filter');
const value = {};
class Replacement {}
const createFilter = () => value;

async function createModules() {
  const guardModule = await ((Test.createTestingModule({ imports: [UsersModule] })!).overrideGuard(GUARD).useValue(value)).compile();
  const interceptorModule = await ((Test.createTestingModule({ imports: [UsersModule] }) as unknown).overrideInterceptor(INTERCEPTOR).useClass(Replacement)).compile();
  const filterModule = await ((<unknown>Test.createTestingModule({ imports: [UsersModule] })).overrideFilter(FILTER).useFactory(createFilter)).compile();
  const satisfiedModule = await ((Test.createTestingModule({ imports: [UsersModule] }) satisfies unknown).overrideGuard(GUARD).useValue(value)).compile();

  return [guardModule, interceptorModule, filterModule, satisfiedModule];
}

void createModules();
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const migratedSource = readFileSync(sourceFilePath, 'utf8');

    // Then
    expect(report.warningCount).toBe(0);
    expect(migratedSource).toContain('.overrideProvider(GUARD).useValue(value)');
    expect(migratedSource).toContain('.overrideProvider(INTERCEPTOR).useClass(Replacement)');
    expect(migratedSource).toContain('.overrideProvider(FILTER).useFactory(createFilter)');
    expect(migratedSource).not.toContain('overrideGuard');
    expect(migratedSource).not.toContain('overrideInterceptor');
    expect(migratedSource).not.toContain('overrideFilter');
    expect(
      runNestJsMigration({ apply: true, enabledTransforms: new Set(['testing']), targetPath: sourceFilePath })
        .changedFiles,
    ).toBe(0);
  });

  it('retains unsupported builder methods behind transparent wrappers without partial migration', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'wrapped-unsupported.spec.ts');
    const source = `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const moduleRef = ((Test.createTestingModule({ imports: [UsersModule] }) as unknown)
  .overrideProviders([{ provide: 'token', useValue: 'value' }]))
  .compile();

void moduleRef;
`;
    writeFileSync(sourceFilePath, source);

    // When
    const firstReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(firstReport.changedFiles).toBe(0);
    expect(firstReport.fileResults.flatMap((result) => result.warnings)).toHaveLength(1);
    expect(firstReport.fileResults.flatMap((result) => result.warnings)[0]).toMatchObject({
      category: 'testing-unsupported',
    });
    expect(secondReport.warningCount).toBe(1);
  });

  it('converts safe Nest useFactory options to Fluo positional arguments', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'factory-options.spec.ts');
    writeFileSync(
      sourceFilePath,
      `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const TOKEN = Symbol('token');
const DEPENDENCY = Symbol('dependency');
const createValue = () => ({ value: true });

const withInject = Test.createTestingModule({ imports: [UsersModule] })
  .overrideProvider(TOKEN)
  .useFactory({ factory: createValue, inject: [DEPENDENCY] })
  .compile();
const withoutInject = Test.createTestingModule({ imports: [UsersModule] })
  .overrideProvider(TOKEN)
  .useFactory({ factory: createValue })
  .compile();
const canonical = Test.createTestingModule({ imports: [UsersModule] })
  .overrideProvider(TOKEN)
  .useFactory(createValue, [DEPENDENCY])
  .compile();

void [withInject, withoutInject, canonical];
`,
    );

    // When
    const report = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const migratedSource = readFileSync(sourceFilePath, 'utf8');

    // Then
    expect(report.warningCount).toBe(0);
    expect(migratedSource).toContain('.useFactory(createValue, [DEPENDENCY])');
    expect(migratedSource).toMatch(/\.useFactory\(createValue\)\s*\.compile\(\)/);
    expect(migratedSource).not.toContain('.useFactory({');
    expect(
      runNestJsMigration({ apply: true, enabledTransforms: new Set(['testing']), targetPath: sourceFilePath })
        .changedFiles,
    ).toBe(0);
  });

  it('retains every unsafe Nest useFactory options shape without partial migration', () => {
    // Given
    const unsafeOptions = [
      '{ ...options, factory: createValue }',
      '{ [factoryKey]: createValue }',
      '{ factory: createValue, inject: [DEPENDENCY], extra: true }',
      '{ factory: createValue, factory: createValue }',
      '{ inject: [DEPENDENCY] }',
    ];

    // When / Then
    for (const options of unsafeOptions) {
      const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
      temporaryDirectories.push(workspaceDirectory);
      const sourceFilePath = join(workspaceDirectory, 'unsafe-factory-options.spec.ts');
      const source = `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const TOKEN = Symbol('token');
const DEPENDENCY = Symbol('dependency');
const factoryKey = 'factory';
const options = {};
const createValue = () => ({ value: true });
const moduleRef = Test.createTestingModule({ imports: [UsersModule] })
  .overrideProvider(TOKEN)
  .useFactory(${options})
  .compile();

void moduleRef;
`;
      writeFileSync(sourceFilePath, source);

      const firstReport = runNestJsMigration({
        apply: true,
        enabledTransforms: new Set(['testing']),
        targetPath: sourceFilePath,
      });
      const secondReport = runNestJsMigration({
        apply: true,
        enabledTransforms: new Set(['testing']),
        targetPath: sourceFilePath,
      });

      expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
      expect(firstReport.changedFiles).toBe(0);
      expect(firstReport.fileResults.flatMap((result) => result.warnings)).toHaveLength(1);
      expect(firstReport.fileResults.flatMap((result) => result.warnings)[0]).toMatchObject({
        category: 'testing-unsupported',
      });
      expect(secondReport.warningCount).toBe(1);
    }
  });

  it('retains computed testing builder access without partial migration', () => {
    // Given
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-migrate-'));
    temporaryDirectories.push(workspaceDirectory);
    const sourceFilePath = join(workspaceDirectory, 'computed-builder-access.spec.ts');
    const source = `import { Test } from '@nestjs/testing';
import { UsersModule } from './users.module';

const moduleRef = Test.createTestingModule({ imports: [UsersModule] })
  ['overrideProviders']([])
  .compile();

void moduleRef;
`;
    writeFileSync(sourceFilePath, source);

    // When
    const firstReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });
    const secondReport = runNestJsMigration({
      apply: true,
      enabledTransforms: new Set(['testing']),
      targetPath: sourceFilePath,
    });

    // Then
    expect(readFileSync(sourceFilePath, 'utf8')).toBe(source);
    expect(firstReport.changedFiles).toBe(0);
    expect(firstReport.fileResults.flatMap((result) => result.warnings)).toHaveLength(1);
    expect(firstReport.fileResults.flatMap((result) => result.warnings)[0]).toMatchObject({
      category: 'testing-unsupported',
    });
    expect(secondReport.warningCount).toBe(1);
  });
});

describe('getWarningCategoryLabel', () => {
  it('returns human-readable labels for all warning categories', () => {
    for (const category of WARNING_CATEGORIES) {
      const label = getWarningCategoryLabel(category);
      expect(label).toBeTruthy();
      expect(typeof label).toBe('string');
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it('returns expected label for inject-token category', () => {
    expect(getWarningCategoryLabel('inject-token')).toBe('DI token migration (@Inject)');
  });

  it('returns expected label for bootstrap-unsupported category', () => {
    expect(getWarningCategoryLabel('bootstrap-unsupported')).toBe('Unsupported bootstrap variant');
  });
});

describe('groupWarningsByCategory', () => {
  it('groups warnings by their category field', () => {
    const warnings: MigrationWarning[] = [
      { category: 'inject-token', filePath: 'a.ts', line: 1, message: 'msg1' },
      { category: 'inject-token', filePath: 'b.ts', line: 2, message: 'msg2' },
      { category: 'request-dto', filePath: 'c.ts', line: 3, message: 'msg3' },
      { category: 'pipe-converter', filePath: 'd.ts', line: 4, message: 'msg4' },
    ];

    const grouped = groupWarningsByCategory(warnings);

    expect(grouped.size).toBe(3);
    expect(grouped.get('inject-token')).toHaveLength(2);
    expect(grouped.get('request-dto')).toHaveLength(1);
    expect(grouped.get('pipe-converter')).toHaveLength(1);
  });

  it('returns empty map for empty input', () => {
    const grouped = groupWarningsByCategory([]);
    expect(grouped.size).toBe(0);
  });

  it('preserves warning order within each group', () => {
    const warnings: MigrationWarning[] = [
      { category: 'inject-token', filePath: 'first.ts', line: 1, message: 'first' },
      { category: 'inject-token', filePath: 'second.ts', line: 2, message: 'second' },
    ];

    const grouped = groupWarningsByCategory(warnings);
    const group = grouped.get('inject-token')!;
    expect(group[0].filePath).toBe('first.ts');
    expect(group[1].filePath).toBe('second.ts');
  });
});
