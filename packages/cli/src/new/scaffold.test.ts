import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { transformAsync } from '@babel/core';
import { afterEach, describe, expect, it } from 'vitest';
import { generateControllerFiles } from '../generators/controller.js';
import { generateRepoFiles } from '../generators/repository.js';
import { generateResourceFiles } from '../generators/resource.js';
import { generateServiceFiles } from '../generators/service.js';
import { DEFAULT_BOOTSTRAP_SCHEMA } from './resolver.js';
import { scaffoldBootstrapApp } from './scaffold.js';
import { STARTER_PROFILE_REGISTRY } from './starter-profiles.js';

const temporaryDirectories: string[] = [];
const require = createRequire(import.meta.url);
const LOCAL_PACKAGE_DIRECTORY_BY_NAME = {
  '@fluojs/platform-bun': 'platform-bun',
  '@fluojs/cli': 'cli',
  '@fluojs/config': 'config',
  '@fluojs/core': 'core',
  '@fluojs/di': 'di',
  '@fluojs/http': 'http',
  '@fluojs/platform-cloudflare-workers': 'platform-cloudflare-workers',
  '@fluojs/microservices': 'microservices',
  '@fluojs/platform-express': 'platform-express',
  '@fluojs/platform-fastify': 'platform-fastify',
  '@fluojs/platform-nodejs': 'platform-nodejs',
  '@fluojs/react': 'react',
  '@fluojs/runtime': 'runtime',
  '@fluojs/studio': 'studio',
  '@fluojs/testing': 'testing',
  '@fluojs/validation': 'validation',
  '@fluojs/vite': 'vite',
} as const;

const FIXTURE_WORKSPACE_DEPENDENCIES: Partial<
  Record<keyof typeof LOCAL_PACKAGE_DIRECTORY_BY_NAME, Record<string, string>>
> = {
  '@fluojs/http': {
    '@fluojs/core': 'workspace:^',
    '@fluojs/di': 'workspace:^',
    '@fluojs/validation': 'workspace:^',
  },
  '@fluojs/platform-fastify': {
    '@fluojs/http': 'workspace:^',
    '@fluojs/runtime': 'workspace:^',
  },
  '@fluojs/platform-express': {
    '@fluojs/http': 'workspace:^',
    '@fluojs/runtime': 'workspace:^',
  },
  '@fluojs/platform-nodejs': {
    '@fluojs/http': 'workspace:^',
    '@fluojs/runtime': 'workspace:^',
  },
  '@fluojs/runtime': {
    '@fluojs/config': 'workspace:^',
    '@fluojs/core': 'workspace:^',
    '@fluojs/studio': 'workspace:^',
  },
  '@fluojs/testing': {
    '@fluojs/runtime': 'workspace:^',
  },
};

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function readDirectorySnapshot(rootDirectory: string): Record<string, string> {
  const snapshot: Record<string, string> = {};
  const pending = [rootDirectory];

  while (pending.length > 0) {
    const currentDirectory = pending.pop();

    if (!currentDirectory) {
      continue;
    }

    for (const entry of readdirSync(currentDirectory)) {
      const entryPath = join(currentDirectory, entry);
      const entryStat = statSync(entryPath);

      if (entryStat.isDirectory()) {
        pending.push(entryPath);
        continue;
      }

      snapshot[relative(rootDirectory, entryPath)] = readFileSync(entryPath, 'utf8');
    }
  }

  return snapshot;
}

function createLocalPackageCacheDirectory(repoRoot: string): string {
  return join(
    tmpdir(),
    'fluo-cli-local-packages',
    createHash('sha1').update(resolve(repoRoot)).digest('hex').slice(0, 12),
  );
}

function createFixtureLocalRepo(): string {
  const repoRoot = mkdtempSync(join(tmpdir(), 'fluo-local-repo-'));
  temporaryDirectories.push(repoRoot, createLocalPackageCacheDirectory(repoRoot));

  for (const [packageName, packageDirectory] of Object.entries(LOCAL_PACKAGE_DIRECTORY_BY_NAME)) {
    const packageRoot = join(repoRoot, 'packages', packageDirectory);
    const distDirectory = join(packageRoot, 'dist');
    mkdirSync(distDirectory, { recursive: true });
    writeFileSync(
      join(packageRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: packageName,
          version: '1.0.0',
          type: 'module',
          files: ['dist'],
          main: 'dist/index.js',
          types: 'dist/index.d.ts',
          dependencies:
            FIXTURE_WORKSPACE_DEPENDENCIES[packageName as keyof typeof LOCAL_PACKAGE_DIRECTORY_BY_NAME] ?? {},
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    writeFileSync(join(distDirectory, 'index.js'), `export const packageName = '${packageName}';\n`, 'utf8');
    writeFileSync(join(distDirectory, 'index.d.ts'), `export declare const packageName: '${packageName}';\n`, 'utf8');
  }

  execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: repoRoot, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-m', 'fixture'], {
    cwd: repoRoot,
    stdio: 'ignore',
  });

  return repoRoot;
}

function createDefaultLocalScaffoldOptions(targetDirectory: string, repoRoot: string) {
  return {
    ...DEFAULT_BOOTSTRAP_SCHEMA,
    dependencySource: 'local' as const,
    packageManager: 'pnpm' as const,
    projectName: 'starter-app',
    repoRoot,
    skipInstall: true,
    targetDirectory,
  };
}

function expectGeneratedConfigRegistration(appFile: string): void {
  expect(appFile).toContain(
    "ConfigModule.forRoot({\n      envFilePaths: ['.env'],\n      processEnv: process.env,\n    })",
  );
  expect(appFile).not.toContain("envFile: '.env'");
}

function readLocalDependencyTarballPaths(targetDirectory: string): string[] {
  const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const fileSpecs = new Set<string>();

  for (const section of [packageJson.dependencies, packageJson.devDependencies]) {
    for (const specifier of Object.values(section ?? {})) {
      if (specifier.startsWith('file:')) {
        fileSpecs.add(specifier.slice('file:'.length));
      }
    }
  }

  return Array.from(fileSpecs);
}

function readPackedPackageManifest(tarballPath: string): {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
} {
  return JSON.parse(
    execFileSync('tar', ['-xOf', tarballPath, 'package/package.json'], {
      encoding: 'utf8',
    }),
  ) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
}

function expectPackedManifestUsesPublishedWorkspaceCaretPolicy(tarballPath: string): void {
  const manifest = readPackedPackageManifest(tarballPath);

  for (const section of [manifest.dependencies, manifest.optionalDependencies, manifest.peerDependencies]) {
    for (const [packageName, specifier] of Object.entries(section ?? {})) {
      expect(specifier).not.toContain('workspace:');

      if (packageName.startsWith('@fluojs/')) {
        expect(specifier).toBe('^1.0.0');
      }
    }
  }
}

function writeStubPackage(projectDirectory: string, packageName: string, source: string): void {
  const packageDirectory = join(projectDirectory, 'node_modules', ...packageName.split('/'));
  mkdirSync(packageDirectory, { recursive: true });
  writeFileSync(
    join(packageDirectory, 'package.json'),
    `${JSON.stringify(
      {
        exports:
          packageName === '@fluojs/microservices'
            ? {
                '.': './index.js',
                './kafka': './index.js',
                './nats': './index.js',
                './rabbitmq': './index.js',
              }
            : './index.js',
        name: packageName,
        type: 'module',
        version: '0.0.0-test',
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(join(packageDirectory, 'index.js'), source, 'utf8');
}

function installImportSafeBrokerStarterStubs(projectDirectory: string): void {
  writeStubPackage(projectDirectory, '@fluojs/core', `export function Module() {\n  return () => undefined;\n}\n`);
  writeStubPackage(
    projectDirectory,
    '@fluojs/config',
    `export class ConfigModule {\n  static forRoot() {\n    return class ConfigModuleDefinition {};\n  }\n}\n`,
  );
  writeStubPackage(
    projectDirectory,
    '@fluojs/microservices',
    `export function MessagePattern() {\n  return () => undefined;\n}\nexport class KafkaMicroserviceTransport {\n  static create(options) {\n    return new this(options);\n  }\n  constructor(options) {\n    this.options = options;\n  }\n  async close() {}\n  async emit() {}\n  async listen() {}\n  async send() {}\n}\nexport class NatsMicroserviceTransport extends KafkaMicroserviceTransport {}\nexport class RabbitMqMicroserviceTransport extends KafkaMicroserviceTransport {}\nexport class MicroservicesModule {\n  static forRoot(options) {\n    globalThis.__fluoGeneratedTransport = options.transport;\n    return class MicroservicesModuleDefinition {};\n  }\n}\n`,
  );
  writeStubPackage(
    projectDirectory,
    'nats',
    `export function JSONCodec() {\n  return {\n    decode(value) {\n      return new TextDecoder().decode(value);\n    },\n    encode(value) {\n      return new TextEncoder().encode(value);\n    },\n  };\n}\nexport async function connect() {\n  throw new Error('NATS connect must not run during generated module import or inspect-style close.');\n}\n`,
  );
  writeStubPackage(
    projectDirectory,
    'kafkajs',
    `export const logLevel = { NOTHING: 0 };\nexport class Kafka {\n  constructor() {\n    throw new Error('Kafka client construction must not run during generated module import or inspect-style close.');\n  }\n}\n`,
  );
  writeStubPackage(
    projectDirectory,
    'amqplib',
    `export async function connect() {\n  throw new Error('RabbitMQ connect must not run during generated module import or inspect-style close.');\n}\n`,
  );
}

function assertGeneratedBrokerStarterIsImportAndInspectSafe(projectDirectory: string): void {
  installImportSafeBrokerStarterStubs(projectDirectory);
  const scriptPath = join(projectDirectory, 'assert-import-safe.mjs');
  const moduleUrl = pathToFileURL(join(projectDirectory, 'src', 'app.ts')).href;

  writeFileSync(
    scriptPath,
    `const imported = await import(${JSON.stringify(moduleUrl)});\nif (typeof imported.AppModule !== 'function') {\n  throw new Error('Generated app module did not export AppModule.');\n}\nconst transport = globalThis.__fluoGeneratedTransport;\nif (!transport) {\n  throw new Error('Generated app module did not register a microservice transport.');\n}\nawait transport.close();\n`,
    'utf8',
  );

  execFileSync(process.execPath, ['--import', require.resolve('tsx'), scriptPath], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      KAFKA_BROKERS: '127.0.0.1:1',
      NATS_SERVERS: 'nats://127.0.0.1:1',
      RABBITMQ_URL: 'amqp://127.0.0.1:1',
    },
    stdio: 'pipe',
  });
}

describe('scaffoldBootstrapApp', () => {
  it.each(STARTER_PROFILE_REGISTRY)('generates local test commands for $id', async (profile) => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-test-scripts-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      ...profile.schema,
      packageManager: 'pnpm',
      projectName: 'test-scripts',
      skipInstall: true,
      starter: profile.starter,
      targetDirectory,
    });

    const manifest = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(manifest.scripts.test).toBe('fluo test');
    expect(manifest.scripts['test:watch']).toBe('fluo test --watch');
    if (profile.emitter.type === 'http') {
      expect(manifest.scripts['test:cov']).toBe('fluo test --coverage');
      expect(manifest.scripts['test:e2e']).toBe('vitest run test/**/*.e2e.test.ts');
    } else {
      expect(manifest.scripts).not.toHaveProperty('test:cov');
      expect(manifest.scripts).not.toHaveProperty('test:e2e');
    }
    if (profile.starter === 'react-vite-ssr') {
      expect(manifest.scripts['test:browser']).toBe('playwright test --config playwright.config.ts');
    }
  });

  it.each([false, true])(
    'compiles and discovers generated HTTP and unit consumers (siblings: %s)',
    async (dependencies) => {
      const targetDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-generated-consumer-')));
      temporaryDirectories.push(targetDirectory);
      await scaffoldBootstrapApp({
        ...DEFAULT_BOOTSTRAP_SCHEMA,
        packageManager: 'pnpm',
        projectName: 'consumer',
        skipInstall: true,
        targetDirectory,
      });
      const directory = join(targetDirectory, 'src/users');
      mkdirSync(directory);
      for (const file of [
        ...generateResourceFiles('User'),
        ...generateControllerFiles('User', { hasService: dependencies }),
        ...generateServiceFiles('User', { hasRepo: dependencies }),
        ...generateRepoFiles('User'),
      ])
        writeFileSync(join(directory, file.path), file.content);
      const expectedTests = Object.keys(readDirectorySnapshot(targetDirectory))
        .filter((path) => path.endsWith('.test.ts'))
        .map((path) => join(targetDirectory, path))
        .sort();
      const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
      const nodeModules = join(targetDirectory, 'node_modules');
      mkdirSync(nodeModules);
      for (const entry of readdirSync(join(workspace, 'node_modules'))) {
        if (entry === '.bin') continue;
        symlinkSync(join(workspace, 'node_modules', entry), join(nodeModules, entry));
      }
      const localBin = join(nodeModules, '.bin');
      mkdirSync(localBin);
      const cliBin = pathToFileURL(join(workspace, 'packages/cli/bin/fluo.mjs')).href;
      writeFileSync(join(localBin, 'fluo'), `#!/usr/bin/env node\nimport(${JSON.stringify(cliBin)});\n`, {
        mode: 0o755,
      });
      mkdirSync(join(nodeModules, '@fluojs'));
      for (const [name, path] of Object.entries(LOCAL_PACKAGE_DIRECTORY_BY_NAME)) {
        symlinkSync(join(workspace, 'packages', path), join(nodeModules, name));
      }
      const compile = () =>
        spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.json', '--noEmit'], {
          cwd: targetDirectory,
          encoding: 'utf8',
          timeout: 30_000,
        });
      const reportPath = join(targetDirectory, 'discovery.json');
      const test = () =>
        spawnSync('pnpm', ['test', '--maxWorkers=1', '--reporter=json', `--outputFile=${reportPath}`], {
          cwd: targetDirectory,
          encoding: 'utf8',
          timeout: 30_000,
        });
      const compiled = compile();
      expect(compiled.error).toBeUndefined();
      expect(compiled.status, compiled.stdout + compiled.stderr).toBe(0);
      const tested = test();
      expect(tested.error).toBeUndefined();
      expect(tested.status, tested.stdout + tested.stderr).toBe(0);
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      expect(report.numFailedTests).toBe(0);
      expect(report.testResults.map((result: { name: string }) => result.name).sort()).toEqual(expectedTests);
      expect(expectedTests).toEqual(
        expect.arrayContaining([
          join(directory, 'user.controller.test.ts'),
          join(directory, 'user.service.test.ts'),
          join(directory, 'user.repo.test.ts'),
          join(targetDirectory, 'test/app.e2e.test.ts'),
        ]),
      );

      const file = join(directory, 'user.controller.test.ts');
      const original = readFileSync(file, 'utf8');
      for (const mutation of [
        `${original}\nconst = ;\n`,
        original.replace(/import \{ UserController \} from ['"].\/user.controller['"];?/u, ''),
      ]) {
        expect(mutation).not.toBe(original);
        try {
          writeFileSync(file, mutation);
          const invalidCompile = compile();
          expect(invalidCompile.error).toBeUndefined();
          expect(invalidCompile.status).toBe(2);
          expect(invalidCompile.stdout).toContain('user.controller.test.ts');
          const invalidTest = test();
          expect(invalidTest.error).toBeUndefined();
          expect(invalidTest.status).toBe(1);
        } finally {
          writeFileSync(file, original);
        }
      }
      const restored = compile();
      expect(restored.status, restored.stdout + restored.stderr).toBe(0);
      const restoredTest = test();
      expect(restoredTest.status, restoredTest.stdout + restoredTest.stderr).toBe(0);
    },
    120_000,
  );

  it.each([{ version: 'workspace Babel 8' }, { version: 'isolated Babel 8' }])(
    'transforms decorated application and test files through the generated config with $version',
    async ({ version }) => {
      const babelRoot =
        version === 'isolated Babel 8'
          ? execFileSync(
              process.execPath,
              [fileURLToPath(new URL('../../../../tooling/babel/babel8-fixture.mjs', import.meta.url))],
              { encoding: 'utf8' },
            )
          : undefined;
      if (babelRoot) {
        temporaryDirectories.push(babelRoot);
      }
      const targetDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-scaffold-test-decorators-')));
      temporaryDirectories.push(targetDirectory);
      await scaffoldBootstrapApp({
        ...DEFAULT_BOOTSTRAP_SCHEMA,
        packageManager: 'pnpm',
        projectName: 'starter-app',
        skipInstall: true,
        targetDirectory,
      });
      symlinkSync(
        babelRoot
          ? join(babelRoot, 'node_modules')
          : fileURLToPath(new URL('../../../../node_modules', import.meta.url)),
        join(targetDirectory, 'node_modules'),
        'dir',
      );

      const babel: typeof import('@babel/core') = babelRoot
        ? await import(pathToFileURL(join(babelRoot, 'node_modules/@babel/core/lib/index.js')).href)
        : { transformAsync };
      for (const file of ['src/dto.ts', 'src/dto.test.ts']) {
        const transformed = await babel.transformAsync(
          `
      const bindings: string[] = [];
      function Field(_value: undefined, context: ClassFieldDecoratorContext) {
        bindings.push(String(context.name));
      }
      class BaseDto {
        code = 'base';
      }
      class TestDto extends BaseDto {
        declare readonly code: string;
        @Field
        name = '';
      }
      const dto = new TestDto();
      export default { bindings, code: dto.code };
    `,
          {
            babelrc: false,
            configFile: join(targetDirectory, 'babel.config.cjs'),
            cwd: targetDirectory,
            filename: join(targetDirectory, file),
          },
        );

        expect(transformed).not.toBeNull();
        if (!transformed?.code) {
          throw new TypeError(`Expected generated Babel config to transform ${file}.`);
        }
        const module = await import(`data:text/javascript;base64,${Buffer.from(transformed.code).toString('base64')}`);
        expect(module.default).toEqual({ bindings: ['name'], code: 'base' });
      }
    },
  );

  it('generates TS6 starter configs without deprecated baseUrl aliases', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      ...DEFAULT_BOOTSTRAP_SCHEMA,
      packageManager: 'pnpm',
      projectName: 'starter-app',
      skipInstall: true,
      targetDirectory,
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      engines?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const tsconfig = readFileSync(join(targetDirectory, 'tsconfig.json'), 'utf8');
    const tsconfigBuild = readFileSync(join(targetDirectory, 'tsconfig.build.json'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');
    const greetingControllerFile = readFileSync(
      join(targetDirectory, 'src', 'greeting', 'greeting.controller.ts'),
      'utf8',
    );
    const greetingRepoFile = readFileSync(join(targetDirectory, 'src', 'greeting', 'greeting.repo.ts'), 'utf8');
    const greetingModuleFile = readFileSync(join(targetDirectory, 'src', 'greeting', 'greeting.module.ts'), 'utf8');
    const greetingSliceTest = readFileSync(join(targetDirectory, 'src', 'greeting', 'greeting.slice.test.ts'), 'utf8');
    const appE2eTest = readFileSync(join(targetDirectory, 'test', 'app.e2e.test.ts'), 'utf8');
    const viteConfig = readFileSync(join(targetDirectory, 'vite.config.ts'), 'utf8');
    const vitestConfig = readFileSync(join(targetDirectory, 'vitest.config.ts'), 'utf8');
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const cliManifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string };
    const publishedRange = (directory: string): string => {
      const manifest = JSON.parse(readFileSync(join(packageRoot, '..', directory, 'package.json'), 'utf8'));
      return `^${manifest.version}`;
    };

    expect(packageJson.devDependencies?.typescript).toBe('^6.0.2');
    expect(packageJson.engines?.node).toBe('^24.11.0 || ^26.0.0');
    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/config': publishedRange('config'),
      '@fluojs/core': publishedRange('core'),
      '@fluojs/di': publishedRange('di'),
      '@fluojs/http': publishedRange('http'),
      '@fluojs/platform-fastify': publishedRange('platform-fastify'),
      '@fluojs/runtime': publishedRange('runtime'),
      '@fluojs/validation': publishedRange('validation'),
    });
    expect(packageJson.devDependencies).toMatchObject({
      '@fluojs/cli': `^${cliManifest.version}`,
      '@fluojs/testing': publishedRange('testing'),
      '@fluojs/vite': publishedRange('vite'),
      '@vitest/coverage-v8': '^4.1.11',
      vite: '^8.2.2',
      vitest: '^4.1.11',
    });
    expect(packageJson.scripts?.build).toBe('fluo build');
    expect(packageJson.scripts?.dev).toBe('fluo dev');
    expect(packageJson.scripts?.start).toBe('fluo start');
    expect(packageJson.scripts?.['test:cov']).toBe('fluo test --coverage');
    expect(packageJson.scripts?.['test:e2e']).toBe('vitest run test/**/*.e2e.test.ts');
    expect(packageJson.scripts?.['test:watch']).toBe('fluo test --watch');
    expect(tsconfig).not.toContain('baseUrl');
    expect(tsconfigBuild).not.toContain('baseUrl');
    expect(appFile).toContain("import { HealthModule } from '@fluojs/runtime';");
    expect(appFile).toContain('HealthModule.forRoot()');
    expect(appFile).toContain("import { GreetingModule } from './greeting/greeting.module';");
    expect(appFile).toContain('GreetingModule');
    expect(appFile).not.toContain('./health/health.module');
    expect(appFile).not.toContain('createHealthModule');
    expect(greetingControllerFile).toContain("import { Inject } from '@fluojs/core';");
    expect(greetingControllerFile).not.toContain('ensureMetadataSymbol');
    expect(greetingRepoFile).toContain('findGreeting');
    expect(greetingRepoFile).toContain("message: 'Hello from fluo'");
    expect(greetingModuleFile).toContain('export class GreetingModule');
    expect(greetingSliceTest).toContain("import { Test } from '@fluojs/testing';");
    expect(greetingSliceTest).toContain('Test.createTestingModule({ rootModule: GreetingModule }).compile()');
    expect(greetingSliceTest).toContain('defer(() => testingModule.container.dispose());');
    expect(appE2eTest).toContain("import { Test } from '@fluojs/testing';");
    expect(appE2eTest).toContain('Test.createApp({ rootModule: AppModule })');
    for (const path of ['/health', '/ready', '/greeting/']) {
      expect(appE2eTest).toContain(`app.request('GET', '${path}').send()`);
    }
    expect(appE2eTest).toContain('defer(() => app.close());');
    expect(viteConfig).toContain("import { fluoDecoratorsPlugin } from '@fluojs/vite';");
    expect(viteConfig).toContain("import { defineConfig } from 'vite';");
    expect(viteConfig).toContain('rolldownOptions:');
    expect(viteConfig).not.toMatch(/\b(?:rollupOptions|oxc|esbuild)\s*:/u);
    expect(viteConfig).not.toContain("import { transformAsync } from '@babel/core';");
    expect(viteConfig).not.toContain('function fluoDecoratorsPlugin');
    expect(viteConfig).not.toContain('baseUrl');
    expect(vitestConfig).toContain("import { fluoDecoratorsPlugin } from '@fluojs/vite';");
    expect(vitestConfig).toContain("include: ['src/**/*.test.ts', 'test/**/*.test.ts']");
    expect(vitestConfig).toContain("setupFiles: ['@fluojs/core/metadata-preload']");
    expect(mainFile).toMatch(/^import '@fluojs\/core\/metadata-preload';/u);
    expect(vitestConfig).not.toContain('baseUrl');
  });

  it('pins generated local CLI scripts to the generator package version', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-cli-version-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      ...DEFAULT_BOOTSTRAP_SCHEMA,
      packageManager: 'pnpm',
      projectName: 'starter-app',
      skipInstall: true,
      targetDirectory,
    });

    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const cliManifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string };
    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
    };

    expect(packageJson.devDependencies?.['@fluojs/cli']).toBe(`^${cliManifest.version}`);

    const scaffoldSource = readFileSync(join(packageRoot, 'src', 'new', 'scaffold.ts'), 'utf8');
    expect(scaffoldSource).not.toContain("'@fluojs/cli': '^1.0.0'");
  });

  it('packs local starter tarballs from staged package manifests with published workspace caret semantics', async () => {
    const repoRoot = createFixtureLocalRepo();
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-local-pack-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp(createDefaultLocalScaffoldOptions(targetDirectory, repoRoot));

    const tarballPaths = readLocalDependencyTarballPaths(targetDirectory);

    expect(tarballPaths.length).toBeGreaterThan(0);

    for (const tarballPath of tarballPaths) {
      expectPackedManifestUsesPublishedWorkspaceCaretPolicy(tarballPath);
    }
  }, 30_000);

  it('installs newly introduced transitive workspace dependencies from local tarballs outside the workspace', async () => {
    const repoRoot = createFixtureLocalRepo();
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-local-install-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp(createDefaultLocalScaffoldOptions(targetDirectory, repoRoot));

    const packageJsonPath = join(targetDirectory, 'package.json');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
      dependencies: Record<string, string>;
      overrides: Record<string, string>;
      resolutions: Record<string, string>;
    };
    const runtimeTarballPath = packageJson.dependencies['@fluojs/runtime'].slice('file:'.length);

    expect(packageJson.overrides['@fluojs/studio']).toMatch(/^file:.*fluojs-studio-1\.0\.0\.tgz$/);
    expect(readPackedPackageManifest(runtimeTarballPath).dependencies?.['@fluojs/studio']).toBe('^1.0.0');

    writeFileSync(
      packageJsonPath,
      `${JSON.stringify(
        {
          name: 'external-runtime-consumer',
          version: '1.0.0',
          private: true,
          dependencies: {
            '@fluojs/runtime': packageJson.dependencies['@fluojs/runtime'],
          },
          overrides: packageJson.overrides,
          resolutions: packageJson.resolutions,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    execFileSync('pnpm', ['install', '--ignore-scripts'], {
      cwd: targetDirectory,
      stdio: 'pipe',
    });
  }, 30_000);

  it('invalidates stale local package cache tarballs from the old rewrite pipeline', async () => {
    const repoRoot = createFixtureLocalRepo();
    const localPackageCacheDirectory = createLocalPackageCacheDirectory(repoRoot);
    const warmupTargetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-local-cache-warmup-'));
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-local-cache-refresh-'));
    temporaryDirectories.push(warmupTargetDirectory, targetDirectory);

    await scaffoldBootstrapApp(createDefaultLocalScaffoldOptions(warmupTargetDirectory, repoRoot));

    const tarballPaths = readLocalDependencyTarballPaths(warmupTargetDirectory);
    expect(tarballPaths.length).toBeGreaterThan(0);

    const staleTarballPath = tarballPaths[0];
    const staleTarballName = staleTarballPath.split('/').at(-1);
    expect(staleTarballName).toBeTruthy();

    const cacheStampPath = join(localPackageCacheDirectory, 'cache-stamp.json');
    const cacheStamp = JSON.parse(readFileSync(cacheStampPath, 'utf8')) as {
      cacheFormatVersion?: number;
      dirtyFingerprint: string;
      headCommit: string;
      packageVersions: Record<string, string>;
    };

    writeFileSync(staleTarballPath, 'stale tarball from old rewrite pipeline', 'utf8');
    writeFileSync(
      cacheStampPath,
      `${JSON.stringify(
        {
          dirtyFingerprint: cacheStamp.dirtyFingerprint,
          headCommit: cacheStamp.headCommit,
          packageVersions: cacheStamp.packageVersions,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    await scaffoldBootstrapApp(createDefaultLocalScaffoldOptions(targetDirectory, repoRoot));

    const refreshedTarballPath = readLocalDependencyTarballPaths(targetDirectory).find((tarballPath) =>
      tarballPath.endsWith(`/${staleTarballName}`),
    );
    expect(refreshedTarballPath).toBeTruthy();
    expect(readFileSync(refreshedTarballPath!, 'utf8')).not.toContain('stale tarball from old rewrite pipeline');
    expectPackedManifestUsesPublishedWorkspaceCaretPolicy(refreshedTarballPath!);
  }, 30_000);

  it('keeps the default Node + Fastify HTTP scaffold identical when explicit shape flags are provided', async () => {
    const defaultTargetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-default-'));
    const explicitTargetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-explicit-'));
    temporaryDirectories.push(defaultTargetDirectory, explicitTargetDirectory);

    await scaffoldBootstrapApp({
      ...DEFAULT_BOOTSTRAP_SCHEMA,
      packageManager: 'pnpm',
      projectName: 'starter-app',
      skipInstall: true,
      targetDirectory: defaultTargetDirectory,
    });

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'fastify',
      projectName: 'starter-app',
      runtime: 'node',
      shape: 'application',
      skipInstall: true,
      targetDirectory: explicitTargetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'http',
    });

    expect(readDirectorySnapshot(explicitTargetDirectory)).toEqual(readDirectorySnapshot(defaultTargetDirectory));
  });

  it('describes only the wired application starter path in generated HTTP starter output', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-http-wording-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      ...DEFAULT_BOOTSTRAP_SCHEMA,
      packageManager: 'pnpm',
      projectName: 'starter-app',
      skipInstall: true,
      targetDirectory,
    });

    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');

    expect(mainFile).toContain('const app = await FluoFactory.create(AppModule, {');
    expect(readme).toContain(
      'Default baseline: when you omit `--platform`, `fluo new` still generates the Node.js + Fastify HTTP starter by default',
    );
    expect(readme).toContain(
      'Broader runtime/adapter package coverage is documented in the fluo docs and package READMEs; this generated starter intentionally describes only the wired starter path above',
    );
    expect(readme).not.toContain('Bun');
    expect(readme).not.toContain('Deno');
    expect(readme).not.toContain('Cloudflare');
    expect(readme).not.toContain('@fluojs/platform-nodejs');
    expect(mainFile).toContain("import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';");
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).toContain('logger: createConsoleApplicationLogger(),');
    expect(mainFile).not.toContain('logger,');
    expect(mainFile).not.toContain('Bun');
    expect(mainFile).not.toContain('Deno');
    expect(mainFile).not.toContain('Cloudflare');
    expect(mainFile).toContain(
      "import { createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';",
    );
  });

  it('generates the Express application starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-express-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'express',
      projectName: 'starter-express',
      runtime: 'node',
      shape: 'application',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'http',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      engines?: Record<string, string>;
    };
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/platform-express': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.engines?.node).toBe('^24.11.0 || ^26.0.0');
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/platform-fastify');
    expect(packageJson.dependencies).toHaveProperty('@fluojs/platform-nodejs');
    expect(mainFile).toContain('const app = await FluoFactory.create(AppModule, {');
    expect(mainFile).toContain("import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';");
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).toContain('logger: createConsoleApplicationLogger(),');
    expect(mainFile).not.toContain('logger,');
  });

  it('generates the Bun application starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-bun-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'bun',
      projectName: 'starter-bun',
      runtime: 'bun',
      shape: 'application',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'http',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      engines?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');
    const tsconfig = JSON.parse(readFileSync(join(targetDirectory, 'tsconfig.json'), 'utf8')) as {
      compilerOptions?: { types?: string[] };
    };

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/platform-bun': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.engines).toEqual({ bun: '>=1.2.5' });
    expect(packageJson.devDependencies).toMatchObject({
      '@types/bun': '^1.2.5',
    });
    expect(packageJson.scripts?.build).toBe('bun build ./src/main.ts --outdir ./dist --target bun');
    expect(packageJson.scripts?.dev).toBe('fluo dev');
    expect(packageJson.scripts?.start).toBe('bun dist/main.js');
    expect(tsconfig.compilerOptions?.types).toEqual(['node', 'bun']);
    expect(readme).toContain(
      'Bun runtime + Bun native HTTP via `FluoFactory.create(..., { adapter, shutdownRegistration })` then `app.listen()`',
    );
    expect(readme).toContain("defaulting to Bun's native watch loop");
    expect(readme).toContain('fluo dev --runner fluo');
    expect(readme).toContain('Bun-native production commands');
    expect(readme).toContain('bun dist/main.js');
    expect(appFile).toContain('processEnv: process.env');
    expect(appFile).not.toContain('Bun.env');
    expect(mainFile).toContain(
      "import { BunHttpApplicationAdapter, createBunShutdownSignalRegistration } from '@fluojs/platform-bun';",
    );
    expect(mainFile).toContain("Bun.env.PORT ?? '3000'");
    expect(mainFile).toContain('adapter: BunHttpApplicationAdapter.create({ port, shutdownTimeoutMs: 30_000 })');
    expect(mainFile).toContain('shutdownRegistration: createBunShutdownSignalRegistration()');
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).toContain('FluoFactory.create');
  });

  it('generates the raw Node.js application starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-nodejs-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'nodejs',
      projectName: 'starter-nodejs',
      runtime: 'node',
      shape: 'application',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'http',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      engines?: Record<string, string>;
    };
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/platform-nodejs': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.engines?.node).toBe('^24.11.0 || ^26.0.0');
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/platform-fastify');
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/platform-express');
    expect(mainFile).toContain('const app = await FluoFactory.create(AppModule, {');
    expect(mainFile).toContain(
      `import {
  NodeHttpApplicationAdapter,
  createConsoleApplicationLogger,
  createNodeShutdownSignalRegistration,
} from '@fluojs/platform-nodejs';`,
    );
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).toContain('logger: createConsoleApplicationLogger(),');
    expect(mainFile).toContain("import { FluoFactory } from '@fluojs/runtime';");
    expect(mainFile).toContain('adapter: NodeHttpApplicationAdapter.create({ port }),');
    expect(mainFile).toContain('shutdownRegistration: createNodeShutdownSignalRegistration()');
    expect(mainFile).not.toContain('runNodejsApplication');
    expect(mainFile).not.toContain('logger,');
  });

  it('generates the Cloudflare Workers application starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-workers-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'cloudflare-workers',
      projectName: 'starter-workers',
      runtime: 'cloudflare-workers',
      shape: 'application',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'http',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const workerFile = readFileSync(join(targetDirectory, 'src', 'worker.ts'), 'utf8');
    const wranglerConfig = readFileSync(join(targetDirectory, 'wrangler.jsonc'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/platform-cloudflare-workers': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/config');
    expect(packageJson.devDependencies).toHaveProperty('wrangler');
    expect(packageJson.scripts?.build).toBe('wrangler deploy --dry-run');
    expect(packageJson.scripts?.deploy).toBe('wrangler deploy');
    expect(packageJson.scripts?.dev).toBe('fluo dev');
    expect(packageJson.scripts?.preview).toBe('wrangler dev --remote --show-interactive-dev-session=false');
    expect(packageJson.scripts).not.toHaveProperty('start');
    expect(readDirectorySnapshot(targetDirectory)).not.toHaveProperty('.env');
    expect(appFile).not.toContain('ConfigModule.forRoot');
    expect(appFile).toContain("import { HealthModule } from '@fluojs/runtime';");
    expect(appFile).toContain('HealthModule.forRoot()');
    expect(appFile).not.toContain('createHealthModule');
    expect(workerFile).toContain('CloudflareWorkerApplicationHost.create(AppModule)');
    expect(wranglerConfig).toContain('src/worker.ts');
  });

  it('generates a runnable TCP microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'tcp',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      engines?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');
    const appTestFile = readFileSync(join(targetDirectory, 'src', 'app.test.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/config': expect.any(String),
      '@fluojs/microservices': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.engines?.node).toBe('^24.11.0 || ^26.0.0');
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/http');
    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/platform-fastify');
    expect(packageJson.scripts?.build).toBe('fluo build');
    expect(packageJson.scripts?.dev).toBe('fluo dev');
    expect(packageJson.scripts?.start).toBe('fluo start');
    expect(packageJson.scripts?.['test:watch']).toBe('fluo test --watch');
    expect(readme).toContain('Shape: `microservice`');
    expect(readme).toContain('Transport: `tcp` is the generated runnable starter contract for this project');
    expect(envFile).toContain('MICROSERVICE_PORT=4000');
    expect(appFile).toContain('TcpMicroserviceTransport.create({ host, port })');
    expect(mainFile).toContain('FluoFactory.createMicroservice(AppModule)');
    expect(appTestFile).toContain('InMemoryLoopbackTransport');
  });

  it('generates a runnable Redis Streams microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-redis-streams-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-redis-streams',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'redis-streams',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      ioredis: '^5.0.0',
    });
    expect(readme).toContain('Transport: `redis-streams` is the generated runnable starter contract for this project');
    expect(readme).toContain('REDIS_URL');
    expect(envFile).toContain('REDIS_URL=redis://127.0.0.1:6379');
    expect(envFile).toContain('REDIS_STREAMS_NAMESPACE=fluo:streams');
    expect(appFile).toContain("import Redis from 'ioredis';");
    expect(appFile).toContain('RedisStreamsMicroserviceTransport.create({');
    expect(appFile).toContain('readerClient');
    expect(appFile).toContain('async get(key)');
    expect(appFile).toContain('async incr(key)');
    expect(appFile).toContain('async decr(key)');
    expect(appFile).toContain('async set(key, value)');
    expect(appFile).toContain('async xdel(stream, id)');
  });

  it('generates a runnable MQTT microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-mqtt-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-mqtt',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'mqtt',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      mqtt: '^5.0.0',
    });
    expect(readme).toContain('Transport: `mqtt` is the generated runnable starter contract for this project');
    expect(envFile).toContain('MQTT_URL=mqtt://127.0.0.1:1883');
    expect(envFile).toContain('MQTT_NAMESPACE=fluo.microservices');
    expect(appFile).toContain('MqttMicroserviceTransport.create({');
    expect(appFile).toContain('requestTimeoutMs: 3_000');
  });

  it('generates a runnable gRPC microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-grpc-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-grpc',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'grpc',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const mathHandlerFile = readFileSync(join(targetDirectory, 'src', 'math', 'math.handler.ts'), 'utf8');
    const protoFile = readFileSync(join(targetDirectory, 'proto', 'math.proto'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      '@grpc/grpc-js': '^1.14.5',
      '@grpc/proto-loader': '^0.8.0',
    });
    expect(readme).toContain('Transport: `grpc` is the generated runnable starter contract for this project');
    expect(readme).toContain('proto/math.proto');
    expect(envFile).toContain('GRPC_URL=127.0.0.1:50051');
    expect(appFile).toContain('GrpcMicroserviceTransport.create({');
    expect(appFile).toContain("packageName: 'fluo.microservices'");
    expect(mathHandlerFile).toContain('MathService.Sum');
    expect(protoFile).toContain('service MathService');
    expect(protoFile).toContain('rpc Sum (SumRequest) returns (SumResponse);');
  });

  it('generates a runnable NATS microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-nats-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-nats',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'nats',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      nats: '^2.29.3',
    });
    expect(readme).toContain('Transport: `nats` is the generated runnable starter contract for this project');
    expect(readme).toContain('generated wrapper creates, owns, and lifecycle-manages that client');
    expect(envFile).toContain('NATS_SERVERS=nats://127.0.0.1:4222');
    expect(envFile).toContain('NATS_MESSAGE_SUBJECT=fluo.microservices.messages');
    expect(appFile).toContain("import { JSONCodec, connect, type NatsConnection } from 'nats';");
    expect(appFile).toContain('NatsMicroserviceTransport.create({');
    expect(appFile).toContain('class LazyNatsTransport implements MicroserviceTransport');
    expect(appFile).toContain('private initializing: Promise<NatsMicroserviceTransport> | undefined;');
    expect(appFile).toContain('this.initializing ??= this.createTransport();');
    expect(appFile).toContain("name: 'fluo-microservice-starter'");
  });

  it('generates a runnable Kafka microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-kafka-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-kafka',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'kafka',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      kafkajs: '^2.2.4',
    });
    expect(readme).toContain('Transport: `kafka` is the generated runnable starter contract for this project');
    expect(readme).toContain('producer/consumer collaborators');
    expect(envFile).toContain('KAFKA_BROKERS=127.0.0.1:9092');
    expect(envFile).not.toContain('KAFKA_RESPONSE_TOPIC=');
    expect(appFile).toContain("import { Kafka, logLevel, type Consumer, type Producer } from 'kafkajs';");
    expect(appFile).toContain('const responseTopic = process.env.KAFKA_RESPONSE_TOPIC;');
    expect(appFile).toContain('KafkaMicroserviceTransport.create({');
    expect(appFile).toContain('class LazyKafkaTransport implements MicroserviceTransport');
    expect(appFile).toContain('readonly ownsResources = true;');
    expect(appFile).toContain("outboundClients: 'framework'");
    expect(appFile).toContain("server: 'framework'");
    expect(appFile).toContain('setLogger(');
    expect(appFile).toContain('private initializing: Promise<KafkaMicroserviceTransport> | undefined;');
    expect(appFile).toContain('this.initializing ??= this.createTransport();');
    expect(appFile).toContain('this.producer = producer;');
    expect(appFile).toContain('await producer.connect();');
    expect(appFile).toContain('await consumer.connect();');
  });

  it('generates a runnable RabbitMQ microservice starter scaffold', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-microservice-rabbitmq-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'none',
      projectName: 'starter-microservice-rabbitmq',
      runtime: 'node',
      shape: 'microservice',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'rabbitmq',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/microservices': expect.any(String),
      amqplib: '^0.10.5',
    });
    expect(packageJson.devDependencies).toMatchObject({
      '@types/amqplib': '^0.10.7',
    });
    expect(readme).toContain('Transport: `rabbitmq` is the generated runnable starter contract for this project');
    expect(readme).toContain('publisher/consumer collaborators');
    expect(envFile).toContain('RABBITMQ_URL=amqp://127.0.0.1:5672');
    expect(envFile).not.toContain('RABBITMQ_RESPONSE_QUEUE=');
    expect(appFile).toContain("import { connect } from 'amqplib';");
    expect(appFile).toContain('const responseQueue = process.env.RABBITMQ_RESPONSE_QUEUE;');
    expect(appFile).toContain('RabbitMqMicroserviceTransport.create({');
    expect(appFile).toContain('class LazyRabbitMqTransport implements MicroserviceTransport');
    expect(appFile).toContain('readonly ownsResources = true;');
    expect(appFile).toContain("outboundClients: 'framework'");
    expect(appFile).toContain("server: 'framework'");
    expect(appFile).toContain('setLogger(');
    expect(appFile).toContain('private initializing: Promise<RabbitMqMicroserviceTransport> | undefined;');
    expect(appFile).toContain('this.initializing ??= this.createTransport();');
    expect(appFile).toContain('createConfirmChannel()');
  });

  it('keeps generated broker starter modules import-safe for inspect-style tooling without a live broker', async () => {
    for (const transport of ['nats', 'kafka', 'rabbitmq'] as const) {
      const targetDirectory = mkdtempSync(join(tmpdir(), `fluo-scaffold-import-safe-${transport}-`));
      temporaryDirectories.push(targetDirectory);

      await scaffoldBootstrapApp({
        packageManager: 'pnpm',
        platform: 'none',
        projectName: `starter-${transport}`,
        runtime: 'node',
        shape: 'microservice',
        skipInstall: true,
        targetDirectory,
        tooling: 'standard',
        topology: {
          deferred: true,
          mode: 'single-package',
        },
        transport,
      });

      assertGeneratedBrokerStarterIsImportAndInspectSafe(targetDirectory);
    }
  });

  it('uses envFilePaths for every generated transport and mixed config registration', async () => {
    const recipes = [
      ...(['tcp', 'redis-streams', 'mqtt', 'grpc', 'nats', 'kafka', 'rabbitmq'] as const).map((transport) => ({
        shape: 'microservice' as const,
        transport,
      })),
      { shape: 'mixed' as const, transport: 'tcp' as const },
    ];

    for (const { shape, transport } of recipes) {
      const targetDirectory = mkdtempSync(join(tmpdir(), `fluo-scaffold-config-${shape}-${transport}-`));
      temporaryDirectories.push(targetDirectory);
      await scaffoldBootstrapApp({
        packageManager: 'pnpm',
        platform: shape === 'mixed' ? 'fastify' : 'none',
        projectName: `starter-${shape}-${transport}`,
        runtime: 'node',
        shape,
        skipInstall: true,
        targetDirectory,
        tooling: 'standard',
        topology: { deferred: true, mode: 'single-package' },
        transport,
      });

      expectGeneratedConfigRegistration(readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8'));
    }
  });

  it('generates a mixed single-package scaffold with an attached TCP microservice', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-mixed-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      packageManager: 'pnpm',
      platform: 'fastify',
      projectName: 'starter-mixed',
      runtime: 'node',
      shape: 'mixed',
      skipInstall: true,
      targetDirectory,
      tooling: 'standard',
      topology: {
        deferred: true,
        mode: 'single-package',
      },
      transport: 'tcp',
    });

    const packageJson = JSON.parse(readFileSync(join(targetDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      engines?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const readme = readFileSync(join(targetDirectory, 'README.md'), 'utf8');
    const envFile = readFileSync(join(targetDirectory, '.env'), 'utf8');
    const appFile = readFileSync(join(targetDirectory, 'src', 'app.ts'), 'utf8');
    const mainFile = readFileSync(join(targetDirectory, 'src', 'main.ts'), 'utf8');
    const appTestFile = readFileSync(join(targetDirectory, 'src', 'app.test.ts'), 'utf8');

    expect(packageJson.dependencies).toMatchObject({
      '@fluojs/http': expect.any(String),
      '@fluojs/microservices': expect.any(String),
      '@fluojs/platform-fastify': expect.any(String),
      '@fluojs/runtime': expect.any(String),
    });
    expect(packageJson.engines?.node).toBe('^24.11.0 || ^26.0.0');
    expect(packageJson.scripts?.build).toBe('fluo build');
    expect(packageJson.scripts?.dev).toBe('fluo dev');
    expect(packageJson.scripts?.start).toBe('fluo start');
    expect(packageJson.scripts).not.toHaveProperty('dev:microservice');
    expect(readme).toContain('Shape: `mixed`');
    expect(readme).toContain('attached TCP microservice');
    expect(envFile).toContain('PORT=3000');
    expect(envFile).toContain('MICROSERVICE_PORT=4000');
    expect(appFile).toContain('MicroservicesModule.forRoot');
    expect(appFile).toContain("import { HealthModule } from '@fluojs/runtime';");
    expect(appFile).toContain('HealthModule.forRoot()');
    expect(appFile).not.toContain('createHealthModule');
    expect(mainFile).toContain("import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';");
    expect(mainFile).toContain('const app = await FluoFactory.create(AppModule, {');
    expect(mainFile).toContain('logger: createConsoleApplicationLogger(),');
    expect(mainFile).not.toContain('logger,');
    expect(mainFile).toContain('await app.connectMicroservice();');
    expect(mainFile).toContain('await app.startAllMicroservices();');
    expect(appTestFile).toContain('InMemoryLoopbackTransport');
    expect(appTestFile).toContain('HealthModule.forRoot()');
    expect(appTestFile).not.toContain('createHealthModule');
    expect(readDirectorySnapshot(targetDirectory)).not.toHaveProperty('src/microservice.ts');
  });

  it('can initialize git while skipping dependency installation', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-scaffold-git-'));
    temporaryDirectories.push(targetDirectory);

    await scaffoldBootstrapApp({
      ...DEFAULT_BOOTSTRAP_SCHEMA,
      initializeGit: true,
      installDependencies: false,
      packageManager: 'pnpm',
      projectName: 'starter-app',
      targetDirectory,
    });

    expect(statSync(join(targetDirectory, '.git')).isDirectory()).toBe(true);
    expect(readFileSync(join(targetDirectory, 'package.json'), 'utf8')).toContain('"name": "starter-app"');
  });
});
