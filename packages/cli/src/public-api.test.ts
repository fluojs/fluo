import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  type CliRuntimeOptions,
  type GeneratePlanAction,
  type GeneratePlanEntry,
  type GenerateResult,
  type InspectCommandRuntimeOptions,
  inspectUsage,
  type ModuleRegistration,
  type NewCommandRuntimeOptions,
  newUsage,
  runCli,
  runGenerateCommand,
  runInspectCommand as runInspectCommandImplementation,
  runNewCommand,
  runTypegenCommand,
  TYPEGEN_EXIT_CODES,
  type TypegenCommandRuntimeOptions,
  typegenUsage,
} from './index.js';

const tempDirectories: string[] = [];
const cliPackageDirectory = dirname(fileURLToPath(import.meta.url));
const inspectFixtureModulePath = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'inspect-app.module.mjs');
const inspectBootstrapFailureFixtureModulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'inspect-bootstrap-failure.module.mjs',
);
const inspectApplicationImportFailureFixtureModulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'inspect-application-import-failure.module.mjs',
);

function runInspectCommand(
  argv: Parameters<typeof runInspectCommandImplementation>[0],
  runtime?: Parameters<typeof runInspectCommandImplementation>[1],
) {
  if (runtime?.cwd === process.cwd()) {
    return runInspectCommandImplementation(argv, { ...runtime, cwd: cliPackageDirectory });
  }

  return runInspectCommandImplementation(argv, runtime);
}

function loadRuntimeInspectionModule() {
  return import('@fluojs/runtime');
}

function expectNoEagerCommandLink(source: string, commandName: 'generate' | 'inspect' | 'new' | 'typegen'): void {
  const eagerCommandLink = new RegExp(
    String.raw`(?:^|\n)\s*(?:import\s+(?!type\b)[^;]+from|export\s+\{[^}]*\}\s+from)\s+['"]\./commands/${commandName}\.js['"]`,
  );

  expect(source).not.toMatch(eagerCommandLink);
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('public CLI package API', () => {
  it('declares the patched tsx dependency floor', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const packageManifest = readFileSync(join(sourceRoot, '../package.json'), 'utf8');

    expect(packageManifest).toContain('"tsx": "^4.23.1"');
  });

  it('keeps the root runCli export behind a lazy facade', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const rootEntrypoint = readFileSync(join(sourceRoot, 'index.ts'), 'utf8');
    const runCliFacade = readFileSync(join(sourceRoot, 'run-cli.ts'), 'utf8');
    const runtimeOptions: CliRuntimeOptions = {
      ci: true,
    };

    expect(typeof runCli).toBe('function');
    expect(runtimeOptions.ci).toBe(true);
    expect(rootEntrypoint).not.toContain("from './cli.js'");
    expect(rootEntrypoint).not.toContain("from './commands/generate.js'");
    expect(rootEntrypoint).not.toContain("from './commands/inspect.js'");
    expect(rootEntrypoint).not.toContain("from './commands/new.js'");
    expect(runCliFacade).toContain("await import('./cli.js')");
  });

  it('keeps root public command facades from eagerly linking command implementations', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const rootEntrypoint = readFileSync(join(sourceRoot, 'index.ts'), 'utf8');
    const publicFacades = [
      ['generate', readFileSync(join(sourceRoot, 'public-generate.ts'), 'utf8')],
      ['inspect', readFileSync(join(sourceRoot, 'public-inspect.ts'), 'utf8')],
      ['new', readFileSync(join(sourceRoot, 'public-new.ts'), 'utf8')],
      ['typegen', readFileSync(join(sourceRoot, 'public-typegen.ts'), 'utf8')],
    ] as const;

    for (const [commandName, facadeSource] of publicFacades) {
      expect(rootEntrypoint).toContain(`from './public-${commandName}.js'`);
      expectNoEagerCommandLink(facadeSource, commandName);
    }
  });

  it('exports the documented generator and inspect programmatic surface from the root entrypoint', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-public-api-'));
    tempDirectories.push(workspaceDirectory);

    const sourceDirectory = join(workspaceDirectory, 'src');
    const result: GenerateResult = runGenerateCommand('middleware', 'Auth', sourceDirectory, { dryRun: true });
    const moduleRegistration: ModuleRegistration = {
      className: 'AuthMiddleware',
      kind: 'middleware',
    };
    const action: GeneratePlanAction = 'module-create';
    const planEntry: GeneratePlanEntry = {
      action,
      path: join(sourceDirectory, 'auths', 'auth.module.ts'),
    };
    const inspectRuntimeOptions: InspectCommandRuntimeOptions = {
      ci: true,
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    };
    const typegenRuntimeOptions: TypegenCommandRuntimeOptions = {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    };
    const runCliTypegenRuntimeOptions: NonNullable<Parameters<typeof runCli>[1]> = {
      loadReactTypegenModules: async () => ({ react: {}, runtime: {}, typegen: {} }),
    };

    expect(typeof runGenerateCommand).toBe('function');
    expect(typeof runInspectCommand).toBe('function');
    expect(typeof runTypegenCommand).toBe('function');
    expect(TYPEGEN_EXIT_CODES).toEqual({
      ERROR: 1,
      MALFORMED: 4,
      MISSING: 2,
      STALE: 3,
      SUCCESS: 0,
      UNSUPPORTED_VERSION: 5,
    });
    expect(inspectUsage()).toContain('Usage: fluo inspect');
    expect(typegenUsage()).toContain('Usage: fluo typegen');
    expect(result.wiringBehavior).toBe('auto-registered');
    expect(result.moduleRegistered).toBe(true);
    expect(result.plannedFiles.map((entry) => entry.action)).toContain('module-create');
    expect(moduleRegistration.kind).toBe('middleware');
    expect(planEntry.action).toBe('module-create');
    expect(inspectRuntimeOptions.ci).toBe(true);
    expect(typegenRuntimeOptions.cwd).toBe(workspaceDirectory);
    expect(typeof runCliTypegenRuntimeOptions.loadReactTypegenModules).toBe('function');
  });

  it('exports the documented new command programmatic surface from the root entrypoint', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-public-api-'));
    tempDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const runtimeOptions: NewCommandRuntimeOptions = {
      cwd: workspaceDirectory,
      interactive: false,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    };

    const exitCode = await runNewCommand(['starter-app', '--dry-run', '--no-install', '--no-git'], runtimeOptions);

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(newUsage()).toContain('Usage: fluo new|create');
    expect(stdoutBuffer.join('')).toContain('fluo new scaffold plan');
    expect(stdoutBuffer.join('')).toContain('Project name: starter-app');
    expect(stdoutBuffer.join('')).toContain('Side effects: none.');
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it('keeps monorepo-local scaffold overrides out of the documented new runtime type', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const newTypesSource = readFileSync(join(sourceRoot, 'new', 'types.ts'), 'utf8');
    const publicNewSource = readFileSync(join(sourceRoot, 'public-new.ts'), 'utf8');
    const newCommandOptionsBlock = newTypesSource.match(/export interface NewCommandOptions \{[\s\S]*?\n\}/)?.[0] ?? '';

    expect(newCommandOptionsBlock).not.toContain('dependencySource');
    expect(newCommandOptionsBlock).not.toContain('repoRoot');
    expect(publicNewSource).not.toContain('dependencySource');
    expect(publicNewSource).not.toContain('repoRoot');
  });

  it('routes inspect JSON diagnostics to stderr through the public facade', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runInspectCommand([inspectFixtureModulePath, '--json'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      diagnostics: unknown[];
      health: { status: string };
      readiness: { status: string };
    };

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).not.toBe('');
    expect(payload.diagnostics).toEqual([]);
    expect(payload.readiness.status).toBe('ready');
    expect(payload.health.status).toBe('healthy');
  });

  it.each(['file', 'stdout'])(
    'keeps injected inspect payload stdout empty and closes once when bootstrap fails (%s)',
    async (destination) => {
      const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-public-api-'));
      tempDirectories.push(workspaceDirectory);
      const lifecycleLogPath = join(workspaceDirectory, 'close.log');
      const reportPath = join(workspaceDirectory, 'bootstrap-report.json');
      const injectedPayloadStdoutBuffer: string[] = [];
      const stderrBuffer: string[] = [];
      const lifecycleFixture = (await import(pathToFileURL(inspectBootstrapFailureFixtureModulePath).href)) as {
        configureInspectLifecycleLogPath(logPath: string): void;
        resetInspectLifecycleLogPath(): void;
      };
      lifecycleFixture.configureInspectLifecycleLogPath(lifecycleLogPath);
      let exitCode: number;

      try {
        const args = [inspectBootstrapFailureFixtureModulePath, '--report'];
        if (destination === 'file') args.push('--output', reportPath);
        exitCode = await runInspectCommand(args, {
          cwd: process.cwd(),
          loadRuntimeInspectionModule,
          stderr: { write: (message) => stderrBuffer.push(message) },
          stdout: { write: (message) => injectedPayloadStdoutBuffer.push(message) },
        });
      } finally {
        lifecycleFixture.resetInspectLifecycleLogPath();
      }

      expect(exitCode).toBe(1);
      expect(injectedPayloadStdoutBuffer.join('')).toBe('');
      expect(stderrBuffer.join('')).toContain('inspect bootstrap fixture failed');
      expect(existsSync(reportPath)).toBe(false);
      expect(readFileSync(lifecycleLogPath, 'utf8')).toBe('close\n');
    },
  );

  it('reports the command-scoped runtime dependency when inspection requires it', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runInspectCommand([inspectFixtureModulePath, '--json'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule: async () => undefined,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Runtime inspection requires @fluojs/runtime');
    expect(stderrBuffer.join('')).toContain('pnpm add -D @fluojs/runtime');
  });

  it('preflights runtime availability before importing the application module', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runInspectCommand([inspectApplicationImportFailureFixtureModulePath, '--json'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule: async () => undefined,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Runtime inspection requires @fluojs/runtime');
    expect(stderrBuffer.join('')).not.toContain('non-Fluo inspect application import failed');
  });

  it('preserves application import failures after runtime availability preflight', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runInspectCommand([inspectApplicationImportFailureFixtureModulePath, '--json'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('non-Fluo inspect application import failed');
  });
});
