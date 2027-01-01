import { type ChildProcess, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  type FSWatcher,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';
import { parseStudioPayload } from '@fluojs/studio';

import { createContentChangeGate, runNodeRestartRunner } from './dev-runner/node-restart-runner.js';
import { generatorManifest } from './generators/manifest.js';
import { CliPromptCancelledError, runCli as runCliImplementation } from './index.js';

const createdDirectories: string[] = [];
const cliPackageDirectory = dirname(fileURLToPath(import.meta.url));

const inspectFixtureModulePath = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'inspect-app.module.mjs');
const inspectTypeScriptFixtureModulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'inspect-app.module.ts',
);
const inspectReactFixtureModulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'inspect-react-app.module.ts',
);

const updateCheckEnv: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
};

// Public vocabulary from the README; do not derive this oracle from the implementation manifest.
const expectedGenerators = [
  {
    kind: 'controller',
    aliases: ['co'],
    wiring: 'auto',
    file: 'src/users/user.controller.ts',
    symbol: 'UserController',
    array: 'controllers',
  },
  { kind: 'e2e', aliases: [], wiring: 'manual', file: 'test/user.e2e.test.ts', symbol: 'Test.createApp' },
  {
    kind: 'guard',
    aliases: ['gu'],
    wiring: 'auto',
    file: 'src/users/user.guard.ts',
    symbol: 'UserGuard',
    array: 'providers',
  },
  {
    kind: 'interceptor',
    aliases: ['in'],
    wiring: 'auto',
    file: 'src/users/user.interceptor.ts',
    symbol: 'UserInterceptor',
    array: 'providers',
  },
  {
    kind: 'middleware',
    aliases: ['mi'],
    wiring: 'auto',
    file: 'src/users/user.middleware.ts',
    symbol: 'UserMiddleware',
    array: 'middleware',
  },
  { kind: 'module', aliases: ['mo'], wiring: 'manual', file: 'src/users/user.module.ts', symbol: 'UserModule' },
  {
    kind: 'repository',
    aliases: ['repo'],
    wiring: 'auto',
    file: 'src/users/user.repo.ts',
    symbol: 'UserRepo',
    array: 'providers',
  },
  {
    kind: 'request-dto',
    aliases: ['req'],
    wiring: 'manual',
    file: 'src/users/user.request.dto.ts',
    symbol: 'UserRequestDto',
  },
  {
    kind: 'resource',
    aliases: ['resrc'],
    wiring: 'manual',
    file: 'src/users/user.controller.ts',
    symbol: 'UserController',
  },
  {
    kind: 'response-dto',
    aliases: ['res'],
    wiring: 'manual',
    file: 'src/users/user.response.dto.ts',
    symbol: 'UserResponseDto',
  },
  {
    kind: 'service',
    aliases: ['s'],
    wiring: 'auto',
    file: 'src/users/user.service.ts',
    symbol: 'UserService',
    array: 'providers',
  },
] as const;

function runCli(
  argv: Parameters<typeof runCliImplementation>[0],
  runtime?: Parameters<typeof runCliImplementation>[1],
) {
  if (argv?.[0] === 'inspect' && runtime?.cwd === process.cwd()) {
    return runCliImplementation(argv, { ...runtime, cwd: cliPackageDirectory });
  }

  return runCliImplementation(argv, runtime);
}

function loadRuntimeInspectionModule() {
  return import('@fluojs/runtime');
}

function createTtyBufferStream(buffer: string[]): { isTTY: true; write(message: string): void } {
  return {
    isTTY: true,
    write: (message: string) => {
      buffer.push(message);
    },
  };
}

function createUpdateCacheFile(): string {
  const cacheDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-update-'));
  createdDirectories.push(cacheDirectory);
  return join(cacheDirectory, 'cache.json');
}

function createMockChild(closeOnKillCode = 0): ChildProcess {
  const child = new EventEmitter() as ChildProcess;
  Object.defineProperty(child, 'exitCode', { configurable: true, value: null, writable: true });
  Object.defineProperty(child, 'killed', { configurable: true, value: false, writable: true });
  child.kill = () => {
    Object.defineProperty(child, 'killed', { configurable: true, value: true, writable: true });
    Object.defineProperty(child, 'exitCode', { configurable: true, value: closeOnKillCode, writable: true });
    queueMicrotask(() => child.emit('close', closeOnKillCode));
    return true;
  };

  return child;
}

function createManualRestartScheduler(): {
  clear(handle: ReturnType<typeof setTimeout> | number): void;
  clearCalls: Array<ReturnType<typeof setTimeout> | number>;
  flush(): void;
  set(callback: () => void, delayMs: number): ReturnType<typeof setTimeout> | number;
} {
  const callbacks = new Map<number, () => void>();
  const clearCalls: Array<ReturnType<typeof setTimeout> | number> = [];
  let nextHandle = -1;

  return {
    clear(handle) {
      clearCalls.push(handle);
      if (typeof handle === 'number') {
        callbacks.delete(handle);
      }
    },
    clearCalls,
    flush() {
      const pendingCallbacks = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pendingCallbacks) {
        callback();
      }
    },
    set(callback, _delayMs) {
      nextHandle += 1;
      callbacks.set(nextHandle, callback);
      return nextHandle;
    },
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

function createTransitionSignal(
  transition: string,
  timeoutMs = 2_000,
): {
  resolve(): void;
  wait(): Promise<void>;
} {
  let resolveSignal: (() => void) | undefined;
  const signal = new Promise<void>((resolve) => {
    resolveSignal = resolve;
  });

  return {
    resolve() {
      resolveSignal?.();
    },
    async wait() {
      let timeout: ReturnType<typeof setTimeout> | undefined;

      try {
        await Promise.race([
          signal,
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => {
              reject(new Error(`Timed out waiting for ${transition}.`));
            }, timeoutMs);
          }),
        ]);
      } finally {
        if (timeout !== undefined) {
          clearTimeout(timeout);
        }
      }
    },
  };
}

function createSignalTarget(): {
  offCalls: string[];
  onCalls: string[];
  target: {
    off(signal: 'SIGINT' | 'SIGTERM', listener: () => void): void;
    on(signal: 'SIGINT' | 'SIGTERM', listener: () => void): void;
  };
} {
  const onCalls: string[] = [];
  const offCalls: string[] = [];

  return {
    offCalls,
    onCalls,
    target: {
      off: (signal) => {
        offCalls.push(signal);
      },
      on: (signal) => {
        onCalls.push(signal);
      },
    },
  };
}

function expectCliCommandSuccess(exitCode: number, stdoutBuffer: string[], stderrBuffer: string[]): void {
  expect(
    exitCode,
    [
      'Expected CLI command to exit successfully before parsing inspect output.',
      `stdout: ${stdoutBuffer.join('')}`,
      `stderr: ${stderrBuffer.join('')}`,
    ].join('\n'),
  ).toBe(0);
}

afterEach(() => {
  for (const directory of createdDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('CLI command runner', () => {
  it.each(expectedGenerators.flatMap((entry) => [entry.kind, ...entry.aliases].map((token) => ({ ...entry, token }))))(
    'dispatches $token to its declared artifact and $wiring wiring',
    async (entry) => {
      const cwd = mkdtempSync(join(tmpdir(), 'fluo-cli-dispatch-consumer-'));
      createdDirectories.push(cwd);
      writeFileSync(join(cwd, 'package.json'), '{"name":"dispatch-consumer","private":true}\n');
      mkdirSync(join(cwd, 'src'));
      const stdout: string[] = [];
      const stderr: string[] = [];

      const exit = await runCli(['g', entry.token, 'User'], {
        cwd,
        updateCheck: false,
        stdout: { write: (message) => stdout.push(message) },
        stderr: { write: (message) => stderr.push(message) },
      });

      expect({ exit, stderr }).toEqual({ exit: 0, stderr: [] });
      expect(readFileSync(join(cwd, entry.file), 'utf8')).toContain(entry.symbol);
      expect(stdout.join('')).toContain(entry.file);
      if ('array' in entry) {
        const module = readFileSync(join(cwd, 'src/users/user.module.ts'), 'utf8');
        expect(module).toContain(`import { ${entry.symbol} }`);
        expect(module).toMatch(new RegExp(`${entry.array}:\\s*\\[[^\\]]*${entry.symbol}`, 'u'));
        expect(stdout.join('')).toContain('Wiring: auto-registered in');
      } else {
        expect(stdout.join('')).toContain('Wiring: files only');
        expect(stdout.join('')).toContain('Next steps:');
      }
    },
  );

  it('states the Node-only Studio live-mode scope and gives Bun projects complete inspect-artifact fallbacks', async () => {
    const projectDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(projectDirectory);
    writeFileSync(
      join(projectDirectory, 'package.json'),
      JSON.stringify({ name: 'bun-project', dependencies: { '@fluojs/platform-bun': 'workspace:*' } }, null, 2),
    );
    const helpOutput: string[] = [];
    const errorOutput: string[] = [];

    const helpExitCode = await runCli(['dev', '--help'], {
      stderr: { write: () => undefined },
      stdout: { write: (message) => helpOutput.push(message) },
    });
    const studioExitCode = await runCli(['dev', '--studio', '--dry-run'], {
      cwd: projectDirectory,
      stderr: { write: (message) => errorOutput.push(message) },
      stdout: { write: () => undefined },
    });
    const fluoRunnerExitCode = await runCli(['dev', '--studio', '--dry-run', '--runner', 'fluo'], {
      cwd: projectDirectory,
      stderr: { write: (message) => errorOutput.push(message) },
      stdout: { write: () => undefined },
    });

    expect(helpExitCode).toBe(0);
    expect(helpOutput.join('')).toContain('Start the local Fluo Studio sidecar for Node dev runner projects only.');
    expect(studioExitCode).toBe(1);
    expect(fluoRunnerExitCode).toBe(1);
    expect(errorOutput.join('')).toContain('fluo dev --studio supports Node dev runner projects only.');
    expect(errorOutput.join('')).toContain('fluo inspect <module-path> --json --output <path>');
    expect(errorOutput.join('')).toContain('fluo inspect <module-path> --report --output <path>');
  });

  it('accepts inspect --format json with one JSON stdout document and stderr diagnostics', async () => {
    // Given: a CLI caller capturing each process stream independently.
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    // When: inspect renders a runtime snapshot through the documented format option.
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--format', 'json'], {
      ci: true,
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      updateCheck: false,
    });

    // Then: stdout is one JSON artifact and runtime diagnostics remain on stderr.
    expectCliCommandSuccess(exitCode, stdoutBuffer, stderrBuffer);
    expect(() => JSON.parse(stdoutBuffer.join(''))).not.toThrow();
    expect(stderrBuffer.join('')).not.toBe('');
  });

  it('rejects unsupported inspect --format values before bootstrap', async () => {
    // Given: a caller requesting an unsupported inspect serialization format.
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    // When: inspect parses the format at its CLI boundary.
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--format', 'yaml'], {
      ci: true,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      updateCheck: false,
    });

    // Then: no payload is emitted and the invalid value is diagnosed.
    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).not.toBe('');
  });

  it('rejects inspect --format without a value before bootstrap', async () => {
    // Given: a CLI caller that omits the documented format value.
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    // When: inspect parses an incomplete format option at its CLI boundary.
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--format'], {
      ci: true,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      updateCheck: false,
    });

    // Then: no payload is emitted and the failure is observable on stderr.
    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).not.toBe('');
  });

  it('publishes fluo as the canonical bin', () => {
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
      exports: Record<string, { import: string; types: string }>;
      files: string[];
      main?: string;
      private?: boolean;
      publishConfig?: { access?: string };
    };

    expect(manifest.bin).toEqual({
      fluo: './bin/fluo.mjs',
    });
    expect(manifest.private).toBe(false);
    expect(manifest.publishConfig?.access).toBe('public');
    expect(manifest.main).toBe('./dist/index.js');
    expect(manifest.exports['.']).toEqual({
      import: './dist/index.js',
      types: './dist/index.d.ts',
    });
    expect(manifest.files).toEqual(['dist', 'bin']);
    expect(readFileSync(join(packageRoot, 'README.md'), 'utf8')).toContain('The canonical CLI for fluo');
    expect(readFileSync(join(packageRoot, 'docs/reference/releases.md'), 'utf8')).toContain(
      'dist-built CLI entrypoint',
    );
    expect(readFileSync(join(packageRoot, 'docs/reference/releases.ko.md'), 'utf8')).toContain(
      'dist 빌드 CLI 엔트리포인트',
    );
    expect(readFileSync(join(packageRoot, 'docs/guides/inspection.ko.md'), 'utf8')).toContain(
      '# @fluojs/studio용 snapshot 내보내기',
    );
  });

  it('keeps process ownership isolated to the binary entrypoint', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const embeddableSourceFiles = [
      join(sourceRoot, 'commands', 'inspect.ts'),
      join(sourceRoot, 'commands', 'new.ts'),
      join(sourceRoot, 'new', 'prompt.ts'),
    ];

    for (const sourceFile of embeddableSourceFiles) {
      expect(readFileSync(sourceFile, 'utf8')).not.toContain('process.exit(');
    }

    expect(readFileSync(join(sourceRoot, '..', 'bin', 'fluo.mjs'), 'utf8')).toContain(
      'process.exitCode = await runCli',
    );
  });

  it('asks before installing a newer CLI and continues when the update is declined', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let confirmMessage = '';
    let confirmDefault = true;

    const exitCode = await runCli(['upgrade'], {
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => '1.0.0-beta.2',
        prompt: {
          confirm: async (message, defaultValue) => {
            confirmMessage = message;
            confirmDefault = defaultValue;
            return false;
          },
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toContain('A newer @fluojs/cli version is available: 1.0.0-beta.1 -> 1.0.0-beta.2.');
    expect(stderrBuffer.join('')).toContain('Continuing with @fluojs/cli@1.0.0-beta.1.');
    expect(confirmMessage).toBe('Install @fluojs/cli@1.0.0-beta.2 now and restart this command?');
    expect(confirmDefault).toBe(false);
    expect(stdoutBuffer.join('')).toContain('fluo upgrade');
  });

  it('routes the default update-check prompt through injected TTY streams', async () => {
    const stdout = Object.assign(new PassThrough(), { isTTY: true as const });
    const stdin = Object.assign(new PassThrough(), { isTTY: true as const });
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    stdout.on('data', (chunk: Buffer) => stdoutBuffer.push(chunk.toString('utf8')));

    const runPromise = runCli(['upgrade'], {
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream(stderrBuffer),
      stdin,
      stdout,
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => '1.0.0-beta.2',
      },
    });
    stdin.write('n\n');

    const exitCode = await runPromise;

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Install @fluojs/cli@1.0.0-beta.2 now and restart this command? (y/N)');
    expect(stdoutBuffer.join('')).toContain('fluo upgrade');
    expect(stderrBuffer.join('')).toContain('Continuing with @fluojs/cli@1.0.0-beta.1.');
  });

  it('installs the accepted update and reruns the same CLI argv with update checks suppressed', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const installCommands: string[] = [];
    const rerunArgv: string[][] = [];
    const rerunEnvValues: Array<string | undefined> = [];

    const exitCode = await runCli(['upgrade'], {
      env: updateCheckEnv,
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => '1.0.0-beta.2',
        installPackage: async (installCommand) => {
          installCommands.push(installCommand.display);
          return 0;
        },
        prompt: {
          confirm: async () => true,
        },
        rerunCli: async (argv, runtime) => {
          rerunArgv.push([...argv]);
          rerunEnvValues.push(runtime.env.FLUO_UPDATE_CHECK_REEXEC);
          return 42;
        },
      },
    });

    expect(exitCode).toBe(42);
    expect(installCommands).toEqual(['npm install -g @fluojs/cli@1.0.0-beta.2']);
    expect(rerunArgv).toEqual([['upgrade']]);
    expect(rerunEnvValues).toEqual(['1']);
    expect(stderrBuffer.join('')).toContain('Updated @fluojs/cli to 1.0.0-beta.2. Restarting fluo...');
    expect(stdoutBuffer.join('')).toBe('');
  });

  it.each([
    ['bun', 'bun add -g @fluojs/cli@1.0.0-beta.2'],
    ['npm', 'npm install -g @fluojs/cli@1.0.0-beta.2'],
    ['pnpm', 'pnpm add -g @fluojs/cli@1.0.0-beta.2'],
    ['yarn', 'yarn global add @fluojs/cli@1.0.0-beta.2'],
  ] as const)(
    'uses %s for accepted CLI updates when that installer is detected',
    async (packageManager, expectedCommand) => {
      const stdoutBuffer: string[] = [];
      const stderrBuffer: string[] = [];
      const installCommands: string[] = [];

      const exitCode = await runCli(['upgrade'], {
        env: {
          ...updateCheckEnv,
          npm_config_user_agent: `${packageManager}/1.0.0 node/v20.0.0 darwin arm64`,
        },
        stderr: createTtyBufferStream(stderrBuffer),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile: createUpdateCacheFile(),
          currentVersion: '1.0.0-beta.1',
          fetchLatestVersion: async () => '1.0.0-beta.2',
          installPackage: async (installCommand) => {
            installCommands.push(installCommand.display);
            return 0;
          },
          prompt: {
            confirm: async () => true,
          },
          rerunCli: async () => 0,
        },
      });

      expect(exitCode).toBe(0);
      expect(installCommands).toEqual([expectedCommand]);
      expect(stderrBuffer.join('')).toContain(`Installing @fluojs/cli@1.0.0-beta.2 with \`${expectedCommand}\``);
    },
  );

  it.each([
    ['bun', '/Users/example/.bun/bin/bun', 'bun add -g @fluojs/cli@1.0.0-beta.2'],
    [
      'npm',
      '/Users/example/.nvm/versions/node/v20.0.0/lib/node_modules/npm/bin/npm-cli.js',
      'npm install -g @fluojs/cli@1.0.0-beta.2',
    ],
    ['pnpm', '/Users/example/Library/pnpm/pnpm.cjs', 'pnpm add -g @fluojs/cli@1.0.0-beta.2'],
    ['yarn', '/Users/example/.yarn/bin/yarn.js', 'yarn global add @fluojs/cli@1.0.0-beta.2'],
  ] as const)(
    'uses %s for accepted CLI updates when npm_execpath points at that installer',
    async (_packageManager, npmExecPath, expectedCommand) => {
      const stdoutBuffer: string[] = [];
      const stderrBuffer: string[] = [];
      const installCommands: string[] = [];

      const exitCode = await runCli(['upgrade'], {
        env: {
          ...updateCheckEnv,
          npm_execpath: npmExecPath,
        },
        stderr: createTtyBufferStream(stderrBuffer),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile: createUpdateCacheFile(),
          currentVersion: '1.0.0-beta.1',
          fetchLatestVersion: async () => '1.0.0-beta.2',
          installPackage: async (installCommand) => {
            installCommands.push(installCommand.display);
            return 0;
          },
          prompt: {
            confirm: async () => true,
          },
          rerunCli: async () => 0,
        },
      });

      expect(exitCode).toBe(0);
      expect(installCommands).toEqual([expectedCommand]);
    },
  );

  it.each([
    ['bun', '/Users/example/.bun/install/global/node_modules/@fluojs/cli', 'bun add -g @fluojs/cli@1.0.0-beta.2'],
    [
      'npm',
      '/Users/example/.nvm/versions/node/v20.0.0/lib/node_modules/@fluojs/cli',
      'npm install -g @fluojs/cli@1.0.0-beta.2',
    ],
    [
      'pnpm',
      '/Users/example/Library/pnpm/global/5/node_modules/.pnpm/@fluojs+cli@1.0.0-beta.1/node_modules/@fluojs/cli',
      'pnpm add -g @fluojs/cli@1.0.0-beta.2',
    ],
    ['pnpm', '/Users/example/Library/pnpm/global/5/node_modules/@fluojs/cli', 'pnpm add -g @fluojs/cli@1.0.0-beta.2'],
    ['yarn', '/Users/example/.config/yarn/global/node_modules/@fluojs/cli', 'yarn global add @fluojs/cli@1.0.0-beta.2'],
  ] as const)(
    'uses the package root as the install-owner signal for %s global installs',
    async (_packageManager, packageRoot, expectedCommand) => {
      const stdoutBuffer: string[] = [];
      const stderrBuffer: string[] = [];
      const installCommands: string[] = [];

      const exitCode = await runCli(['upgrade'], {
        env: updateCheckEnv,
        stderr: createTtyBufferStream(stderrBuffer),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile: createUpdateCacheFile(),
          currentVersion: '1.0.0-beta.1',
          env: undefined,
          fetchLatestVersion: async () => '1.0.0-beta.2',
          installPackage: async (installCommand) => {
            installCommands.push(installCommand.display);
            return 0;
          },
          packageRoot,
          prompt: {
            confirm: async () => true,
          },
          rerunCli: async () => 0,
        },
      });

      expect(exitCode).toBe(0);
      expect(installCommands).toEqual([expectedCommand]);
    },
  );

  it('prefers the package root install-owner signal over launcher package-manager hints', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const installCommands: string[] = [];

    const exitCode = await runCli(['upgrade'], {
      env: {
        ...updateCheckEnv,
        npm_config_user_agent: 'npm/10.0.0 node/v20.0.0 darwin arm64',
        npm_execpath: '/Users/example/.nvm/versions/node/v20.0.0/lib/node_modules/npm/bin/npm-cli.js',
      },
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => '1.0.0-beta.2',
        installPackage: async (installCommand) => {
          installCommands.push(installCommand.display);
          return 0;
        },
        packageRoot: '/Users/example/Library/pnpm/global/5/node_modules/@fluojs/cli',
        prompt: {
          confirm: async () => true,
        },
        rerunCli: async () => 0,
      },
    });

    expect(exitCode).toBe(0);
    expect(installCommands).toEqual(['pnpm add -g @fluojs/cli@1.0.0-beta.2']);
  });

  it('continues the original CLI command when the accepted update install fails', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let reran = false;

    const exitCode = await runCli(['upgrade'], {
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => '1.0.0-beta.2',
        installPackage: async () => 7,
        prompt: {
          confirm: async () => true,
        },
        rerunCli: async () => {
          reran = true;
          return 0;
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(reran).toBe(false);
    expect(stderrBuffer.join('')).toContain(
      'Update install failed with exit code 7; continuing with @fluojs/cli@1.0.0-beta.1.',
    );
    expect(stdoutBuffer.join('')).toContain('fluo upgrade');
  });

  it('skips the update prompt in CI and non-TTY contexts', async () => {
    let fetchCount = 0;
    const fetchLatestVersion = async (): Promise<string> => {
      fetchCount += 1;
      return '1.0.0-beta.2';
    };

    const ciStdoutBuffer: string[] = [];
    const ciExitCode = await runCli(['upgrade'], {
      ci: true,
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(ciStdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion,
      },
    });

    const nonTtyStdoutBuffer: string[] = [];
    const nonTtyExitCode = await runCli(['upgrade'], {
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: { write: () => undefined },
      stdin: { isTTY: false },
      stdout: { write: (message) => nonTtyStdoutBuffer.push(message) },
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion,
      },
    });

    expect(ciExitCode).toBe(0);
    expect(nonTtyExitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(ciStdoutBuffer.join('')).toContain('fluo upgrade');
    expect(nonTtyStdoutBuffer.join('')).toContain('fluo upgrade');
  });

  it('honors explicit update-check opt-out flags before command dispatch', async () => {
    let fetchCount = 0;
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['--no-update-check', 'upgrade'], {
      env: updateCheckEnv,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async (): Promise<string> => {
          fetchCount += 1;
          return '1.0.0-beta.2';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(stdoutBuffer.join('')).toContain('fluo upgrade');
  });

  it.each([
    ['FLUO_NO_UPDATE_CHECK env', ['upgrade'], { ...updateCheckEnv, FLUO_NO_UPDATE_CHECK: '1' }],
    ['npm lifecycle event env', ['upgrade'], { ...updateCheckEnv, npm_lifecycle_event: 'dev' }],
    ['npm lifecycle script env', ['upgrade'], { ...updateCheckEnv, npm_lifecycle_script: 'fluo dev' }],
    ['rerun-after-update env', ['upgrade'], { ...updateCheckEnv, FLUO_UPDATE_CHECK_REEXEC: '1' }],
  ] as const)('skips update checks for %s', async (_caseName, argv, env) => {
    let fetchCount = 0;
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli([...argv], {
      env,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.2' }),
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async (): Promise<string> => {
          fetchCount += 1;
          return '1.0.0-beta.2';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(stdoutBuffer.join('')).toContain('fluo upgrade');
  });

  it.each([['help'], ['help', 'info'], ['--help'], ['new', '--help'], ['create', '--help']])(
    'skips the update check for pure help invocation `%s`',
    async (...argv) => {
      let fetchCount = 0;
      const stdoutBuffer: string[] = [];

      const exitCode = await runCli([...argv], {
        env: updateCheckEnv,
        stderr: createTtyBufferStream([]),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile: createUpdateCacheFile(),
          currentVersion: '1.0.0-beta.1',
          fetchLatestVersion: async (): Promise<string> => {
            fetchCount += 1;
            return '1.0.0-beta.2';
          },
        },
      });

      expect(exitCode).toBe(0);
      expect(fetchCount).toBe(0);
      expect(stdoutBuffer.join('')).toContain('Usage: fluo');
    },
  );

  it('does not check for updates while summarizing diagnostics', async () => {
    const cacheFile = createUpdateCacheFile();
    let fetchCount = 0;

    const createRuntime = (stdoutBuffer: string[], stderrBuffer: string[]) => ({
      env: updateCheckEnv,
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile,
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async (): Promise<string> => {
          fetchCount += 1;
          return '1.0.0-beta.2';
        },
        now: () => new Date('2026-04-26T00:00:00.000Z'),
        prompt: {
          confirm: async () => false,
        },
      },
    });

    const firstStdoutBuffer: string[] = [];
    const firstStderrBuffer: string[] = [];
    const secondStdoutBuffer: string[] = [];
    const secondStderrBuffer: string[] = [];

    await runCli(['analyze'], createRuntime(firstStdoutBuffer, firstStderrBuffer));
    await runCli(['analyze'], createRuntime(secondStdoutBuffer, secondStderrBuffer));

    expect(fetchCount).toBe(0);
    expect(firstStderrBuffer.join('')).toBe('');
    expect(secondStderrBuffer.join('')).toBe('');
  });

  it.each(['new', 'create'] as const)('keeps fluo %s dry-run previews free of update checks', async (command) => {
    const cacheFile = createUpdateCacheFile();
    writeFileSync(
      cacheFile,
      `${JSON.stringify({ checkedAt: Date.parse('2026-04-26T00:00:00.000Z'), latestVersion: '1.0.0-beta.2' })}\n`,
      'utf8',
    );

    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let fetchCount = 0;

    const exitCode = await runCli(
      [
        command,
        'starter-app',
        '--shape',
        'application',
        '--runtime',
        'node',
        '--platform',
        'fastify',
        '--transport',
        'http',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        '--package-manager',
        'pnpm',
        '--no-install',
        '--no-git',
        '--dry-run',
      ],
      {
        env: updateCheckEnv,
        stderr: createTtyBufferStream(stderrBuffer),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile,
          currentVersion: '1.0.0-beta.1',
          fetchLatestVersion: async (): Promise<string> => {
            fetchCount += 1;
            return '1.0.0-beta.3';
          },
          now: () => new Date('2026-04-26T00:00:00.000Z'),
          prompt: {
            confirm: async () => false,
          },
        },
      },
    );

    const cache = JSON.parse(readFileSync(cacheFile, 'utf8')) as { latestVersion: string };
    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(cache.latestVersion).toBe('1.0.0-beta.2');
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toContain('fluo new scaffold plan');
  });

  it('keeps diagnostic summaries free of update-check cache behavior', async () => {
    const cacheFile = createUpdateCacheFile();
    writeFileSync(
      cacheFile,
      `${JSON.stringify({ checkedAt: Date.parse('2026-04-26T00:00:00.000Z'), latestVersion: '1.0.0-beta.2' })}\n`,
      'utf8',
    );

    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let fetchCount = 0;

    const exitCode = await runCli(['analyze'], {
      env: updateCheckEnv,
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile,
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async (): Promise<string> => {
          fetchCount += 1;
          return '1.0.0-beta.3';
        },
        now: () => new Date('2026-04-26T00:00:00.000Z'),
        prompt: {
          confirm: async () => false,
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toContain('fluo analyze');
  });

  it('keeps fluo new dry-run previews independent of registry availability', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let fetchCount = 0;

    const exitCode = await runCli(
      [
        'new',
        'starter-app',
        '--shape',
        'application',
        '--runtime',
        'node',
        '--platform',
        'fastify',
        '--transport',
        'http',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        '--package-manager',
        'pnpm',
        '--no-install',
        '--no-git',
        '--dry-run',
      ],
      {
        env: updateCheckEnv,
        stderr: createTtyBufferStream(stderrBuffer),
        stdin: { isTTY: true },
        stdout: createTtyBufferStream(stdoutBuffer),
        updateCheck: {
          cacheFile: createUpdateCacheFile(),
          currentVersion: '1.0.0-beta.1',
          fetchLatestVersion: async () => {
            fetchCount += 1;
            throw new Error('registry unavailable');
          },
        },
      },
    );

    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toContain('fluo new scaffold plan');
  });

  it('does not prompt when the public CLI version is already current', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    let prompted = false;

    const exitCode = await runCli(['analyze'], {
      env: updateCheckEnv,
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.2',
        fetchLatestVersion: async () => '1.0.0-beta.2',
        prompt: {
          confirm: async () => {
            prompted = true;
            return true;
          },
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(prompted).toBe(false);
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toContain('fluo analyze');
  });

  it('ignores registry failures so the original CLI command still runs', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['analyze'], {
      env: updateCheckEnv,
      stderr: createTtyBufferStream(stderrBuffer),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => {
          throw new Error('registry unavailable');
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toContain('fluo analyze');
  });

  it('passes migrate --json through the top-level dispatcher', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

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

    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['migrate', './src', '--json'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const report = JSON.parse(stdoutBuffer.join('')) as { command: string; mode: string };
    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(report).toMatchObject({ command: 'migrate', mode: 'dry-run' });
  });

  it('keeps migrate parser failures on stderr when dispatched with --json', async () => {
    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['migrate', './src', '--json', '--unknown'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Unknown option for migrate command: --unknown');
  });

  it('uses the default target directory from a single-app workspace root', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'workspace-root', private: true, workspaces: ['apps/*'] }, null, 2),
    );
    mkdirSync(join(workspaceDirectory, 'apps', 'starter-app', 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'apps', 'starter-app', 'package.json'),
      JSON.stringify({ name: 'starter-app', private: true }, null, 2),
    );
    writeFileSync(join(workspaceDirectory, 'apps', 'starter-app', 'src', '.gitkeep'), '');

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'repo', 'User'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(
      readFileSync(join(workspaceDirectory, 'apps', 'starter-app', 'src', 'users', 'user.repo.ts'), 'utf8'),
    ).toContain('return [];');
    expect(stdoutBuffer.join('')).toContain('Generated 4 file(s):');
  });

  it('fails fast from a multi-app workspace root unless --target-directory is explicit', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'workspace-root', private: true, workspaces: ['apps/*'] }, null, 2),
    );

    for (const appName of ['starter-app', 'admin-app']) {
      mkdirSync(join(workspaceDirectory, 'apps', appName, 'src'), { recursive: true });
      writeFileSync(
        join(workspaceDirectory, 'apps', appName, 'package.json'),
        JSON.stringify({ name: appName, private: true }, null, 2),
      );
    }

    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'repo', 'User'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Use --target-directory to choose the app src directory explicitly.');
    expect(stdoutBuffer.join('')).toBe('');
    expect(existsSync(join(workspaceDirectory, 'users', 'user.repo.ts'))).toBe(false);
  });

  it('auto-detects the package manager from the calling context when no flag is provided', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app'], {
      cwd: workspaceDirectory,
      userAgent: 'npm/10.0.0 node/v22.0.0 darwin x64',
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('npm run dev');
  });

  it('falls back to pnpm when package manager detection has no signal', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('pnpm dev');
  });

  it('runs the interactive new wizard through injected answers without terminal emulation', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new'], {
      cwd: workspaceDirectory,
      interactive: true,
      prompt: {
        confirm: async (message) => message === 'Initialize a git repository',
        select: async <T extends string>(
          message: string,
          _choices: readonly { label: string; value: T }[],
          _defaultValue?: T,
        ) => {
          switch (message) {
            case 'Starter':
              return 'standard' as T;
            case 'Starter shape':
              return 'microservice' as T;
            case 'Microservice transport':
              return 'tcp' as T;
            case 'Tooling preset':
              return 'standard' as T;
            case 'Package manager':
              return 'pnpm' as T;
            default:
              throw new Error(`Unexpected prompt: ${message}`);
          }
        },
        text: async () => 'wizard-app',
      },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'wizard-app', '.git'))).toBe(true);
    expect(readFileSync(join(workspaceDirectory, 'wizard-app', 'README.md'), 'utf8')).toContain(
      'Shape: `microservice`',
    );
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
  });

  it('keeps non-interactive programmatic new flows as a first-class path', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app'], {
      cwd: workspaceDirectory,
      interactive: false,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'starter-app', '.git'))).toBe(false);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
  });

  it('honors explicit install and git flags without changing the scaffold model', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--no-install', '--git'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'starter-app', '.git'))).toBe(true);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
  });

  it('honors explicit yarn selection without changing the stable scaffold shape', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--package-manager', 'yarn'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('yarn dev');
  });

  it('accepts explicit HTTP shape flags while preserving the default starter result', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'node',
        '--platform',
        'fastify',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-app',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-app');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('cd ./starter-app');
    expect(packageJson).toContain('@fluojs/platform-fastify');
    expect(packageJson).toContain('@fluojs/runtime');
    expect(mainFile).toContain('FluoFactory.create(AppModule, {');
    expect(mainFile).toContain('adapter: FastifyHttpApplicationAdapter.create({ port })');
    expect(mainFile).toContain('shutdownRegistration: createNodeShutdownSignalRegistration()');
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).not.toContain('runFastifyApplication');
  });

  it('scaffolds the Express HTTP starter when the Express platform is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'node',
        '--platform',
        'express',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-express',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-express');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(packageJson).toContain('@fluojs/platform-express');
    expect(mainFile).toContain('FluoFactory.create(AppModule, {');
    expect(mainFile).toContain('adapter: ExpressHttpApplicationAdapter.create({ port })');
    expect(mainFile).toContain('shutdownRegistration: createNodeShutdownSignalRegistration()');
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).not.toContain('runExpressApplication');
  });

  it('scaffolds the raw Node.js HTTP starter when the nodejs platform is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'node',
        '--platform',
        'nodejs',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-nodejs',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-nodejs');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(packageJson).toContain('@fluojs/platform-nodejs');
    expect(mainFile).toContain('FluoFactory.create(AppModule, {');
    expect(mainFile).toContain('adapter: NodeHttpApplicationAdapter.create({ port })');
    expect(mainFile).toContain('shutdownRegistration: createNodeShutdownSignalRegistration()');
    expect(mainFile).toContain(
      `import {
  NodeHttpApplicationAdapter,
  createConsoleApplicationLogger,
  createNodeShutdownSignalRegistration,
} from '@fluojs/platform-nodejs';`,
    );
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).not.toContain('runNodejsApplication');
  });

  it('scaffolds the Bun HTTP starter when the bun runtime is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'bun',
        '--platform',
        'bun',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-bun',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-bun');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(packageJson).toContain('@fluojs/platform-bun');
    expect(mainFile).toContain('adapter: BunHttpApplicationAdapter.create({ port, shutdownTimeoutMs: 30_000 })');
    expect(mainFile).toContain('shutdownRegistration: createBunShutdownSignalRegistration()');
    expect(mainFile).toContain('await app.listen();');
    expect(mainFile).not.toContain('runBunApplication');
  });

  it('rejects explicit Deno generation flags with the support-ended migration direction', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'deno',
        '--platform',
        'deno',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-deno',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: () => undefined },
      },
    );

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('--runtime deno');
    expect(stderrBuffer.join('')).toContain(
      'https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-from-deno.md',
    );
    expect(existsSync(join(workspaceDirectory, 'starter-deno'))).toBe(false);
  });

  it('scaffolds the Cloudflare Workers HTTP starter when the cloudflare-workers runtime is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'application',
        '--transport',
        'http',
        '--runtime',
        'cloudflare-workers',
        '--platform',
        'cloudflare-workers',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-workers',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-workers');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const workerFile = readFileSync(join(projectDirectory, 'src', 'worker.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(packageJson).toContain('@fluojs/platform-cloudflare-workers');
    expect(workerFile).toContain('CloudflareWorkerApplicationHost.create(AppModule)');
  });

  it('scaffolds the TCP microservice starter when shape and transport are selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'microservice',
        '--transport',
        'tcp',
        '--runtime',
        'node',
        '--platform',
        'none',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-microservice',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-microservice');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('cd ./starter-microservice');
    expect(packageJson).toContain('@fluojs/microservices');
    expect(packageJson).not.toContain('@fluojs/platform-fastify');
    expect(mainFile).toContain('FluoFactory.createMicroservice(AppModule)');
  });

  it('scaffolds the Redis Streams microservice starter when the transport is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'microservice',
        '--transport',
        'redis-streams',
        '--runtime',
        'node',
        '--platform',
        'none',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-microservice-redis-streams',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-microservice-redis-streams');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const appFile = readFileSync(join(projectDirectory, 'src', 'app.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('cd ./starter-microservice-redis-streams');
    expect(packageJson).toContain('"ioredis": "^5.0.0"');
    expect(appFile).toContain('RedisStreamsMicroserviceTransport.create({');
  });

  it('scaffolds the MQTT microservice starter when the transport is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'microservice',
        '--transport',
        'mqtt',
        '--runtime',
        'node',
        '--platform',
        'none',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-microservice-mqtt',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-microservice-mqtt');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const appFile = readFileSync(join(projectDirectory, 'src', 'app.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('cd ./starter-microservice-mqtt');
    expect(packageJson).toContain('"mqtt": "^5.0.0"');
    expect(appFile).toContain('MqttMicroserviceTransport.create({');
  });

  it('scaffolds the gRPC microservice starter when the transport is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'microservice',
        '--transport',
        'grpc',
        '--runtime',
        'node',
        '--platform',
        'none',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-microservice-grpc',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-microservice-grpc');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const appFile = readFileSync(join(projectDirectory, 'src', 'app.ts'), 'utf8');
    const protoFile = readFileSync(join(projectDirectory, 'proto', 'math.proto'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('cd ./starter-microservice-grpc');
    expect(packageJson).toContain('"@grpc/grpc-js": "^1.14.5"');
    expect(packageJson).toContain('"@grpc/proto-loader": "^0.8.0"');
    expect(appFile).toContain('GrpcMicroserviceTransport.create({');
    expect(protoFile).toContain('service MathService');
  });

  it('scaffolds the mixed starter when the mixed shape is selected explicitly', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        '--shape',
        'mixed',
        '--transport',
        'tcp',
        '--runtime',
        'node',
        '--platform',
        'fastify',
        '--tooling',
        'standard',
        '--topology',
        'single-package',
        'starter-mixed',
      ],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const projectDirectory = join(workspaceDirectory, 'starter-mixed');
    const packageJson = readFileSync(join(projectDirectory, 'package.json'), 'utf8');
    const mainFile = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');
    const appTestFile = readFileSync(join(projectDirectory, 'src', 'app.test.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(stdoutBuffer.join('')).toContain('cd ./starter-mixed');
    expect(packageJson).toContain('@fluojs/http');
    expect(packageJson).toContain('@fluojs/microservices');
    expect(mainFile).toContain('await app.connectMicroservice();');
    expect(mainFile).toContain('await app.startAllMicroservices();');
    expect(appTestFile).toContain('InMemoryLoopbackTransport');
  });

  it('refuses to scaffold into a non-empty target without --force', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const targetDirectory = join(workspaceDirectory, 'existing-app');
    const existingFile = join(targetDirectory, 'keep.txt');
    const stderrBuffer: string[] = [];
    mkdirSync(targetDirectory, { recursive: true });
    writeFileSync(existingFile, 'keep me\n');

    const exitCode = await runCli(
      ['new', 'starter-app', '--target-directory', targetDirectory, '--no-install', '--no-git'],
      {
        cwd: workspaceDirectory,
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: () => undefined },
      },
    );

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain(`Target directory "${targetDirectory}" is not empty.`);
    expect(stderrBuffer.join('')).toContain('use --force to overwrite');
    expect(readFileSync(existingFile, 'utf8')).toBe('keep me\n');
    expect(existsSync(join(targetDirectory, 'package.json'))).toBe(false);
  });

  it('overwrites generated scaffold files in a non-empty target with --force', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const targetDirectory = join(workspaceDirectory, 'existing-app');
    const existingFile = join(targetDirectory, 'keep.txt');
    mkdirSync(targetDirectory, { recursive: true });
    writeFileSync(existingFile, 'keep me\n');
    writeFileSync(join(targetDirectory, 'package.json'), '{"name":"stale-app"}\n');

    const exitCode = await runCli(
      ['new', 'starter-app', '--target-directory', targetDirectory, '--force', '--no-install', '--no-git'],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: () => undefined },
      },
    );

    expect(exitCode).toBe(0);
    expect(readFileSync(join(targetDirectory, 'package.json'), 'utf8')).toContain('"name": "starter-app"');
    expect(readFileSync(join(targetDirectory, 'package.json'), 'utf8')).not.toContain('stale-app');
    expect(readFileSync(existingFile, 'utf8')).toBe('keep me\n');
  });

  it('prints an application scaffold plan without writing files, installing dependencies, or initializing git', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        'starter-app',
        '--shape',
        'application',
        '--runtime',
        'node',
        '--platform',
        'fastify',
        '--transport',
        'http',
        '--install',
        '--git',
        '--dry-run',
      ],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('fluo new scaffold plan');
    expect(output).toContain('Shape: application');
    expect(output).toContain('Runtime: node');
    expect(output).toContain('Platform: fastify');
    expect(output).toContain('Transport: http');
    expect(output).toContain('Starter recipe: application-node-fastify-http');
    expect(output).toContain('Package manager: pnpm');
    expect(output).toContain('Install dependencies: yes');
    expect(output).toContain('Initialize git: yes');
    expect(output).toContain('@fluojs/platform-fastify');
    expect(output).toContain('Side effects: none.');
    expect(output).not.toContain('Skipping dependency installation.');
    expect(output).not.toContain('Done.');
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it('prints the selected React SSR + Vite starter and recipe in the scaffold plan', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      ['new', 'react-app', '--starter', 'react-vite-ssr', '--no-install', '--no-git', '--dry-run'],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );
    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Starter: react-vite-ssr');
    expect(output).toContain('Starter recipe: application-node-fastify-react-vite-ssr');
    expect(output).toContain('@fluojs/react');
    expect(output).toContain('react-dom');
    expect(existsSync(join(workspaceDirectory, 'react-app'))).toBe(false);
  });

  it('keeps --dry-run side-effect free for a non-empty target even with --force', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const targetDirectory = join(workspaceDirectory, 'existing-app');
    const packageJsonPath = join(targetDirectory, 'package.json');
    const stdoutBuffer: string[] = [];
    mkdirSync(targetDirectory, { recursive: true });
    writeFileSync(packageJsonPath, '{"name":"existing-app"}\n');

    const exitCode = await runCli(
      ['new', 'starter-app', '--target-directory', targetDirectory, '--force', '--dry-run', '--no-install', '--no-git'],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Side effects: none.');
    expect(readFileSync(packageJsonPath, 'utf8')).toBe('{"name":"existing-app"}\n');
    expect(existsSync(join(targetDirectory, 'src'))).toBe(false);
  });

  it('prints a microservice scaffold plan with resolved defaults and no scaffold side effects', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      [
        'new',
        'starter-microservice',
        '--shape',
        'microservice',
        '--transport',
        'tcp',
        '--no-install',
        '--no-git',
        '--dry-run',
      ],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Project name: starter-microservice');
    expect(output).toContain('Shape: microservice');
    expect(output).toContain('Runtime: node');
    expect(output).toContain('Platform: none');
    expect(output).toContain('Transport: tcp');
    expect(output).toContain('Starter recipe: microservice-node-none-tcp');
    expect(output).toContain('Install dependencies: no');
    expect(output).toContain('Initialize git: no');
    expect(output).toContain('@fluojs/microservices');
    expect(existsSync(join(workspaceDirectory, 'starter-microservice'))).toBe(false);
  });

  it('prints an interactive mixed scaffold plan without creating the selected project', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', '--dry-run'], {
      cwd: workspaceDirectory,
      interactive: true,
      prompt: {
        confirm: async (message) => message === 'Install dependencies now',
        select: async <T extends string>(
          message: string,
          _choices: readonly { label: string; value: T }[],
          defaultValue?: T,
        ) => {
          if (message === 'Starter shape') {
            return 'mixed' as T;
          }

          return (defaultValue ?? 'pnpm') as T;
        },
        text: async () => 'starter-mixed-preview',
      },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Project name: starter-mixed-preview');
    expect(output).toContain('Shape: mixed');
    expect(output).toContain('Runtime: node');
    expect(output).toContain('Platform: fastify');
    expect(output).toContain('Transport: tcp');
    expect(output).toContain('Starter recipe: mixed-node-fastify-tcp');
    expect(output).toContain('Install dependencies: yes');
    expect(output).toContain('Initialize git: no');
    expect(output).toContain('@fluojs/microservices');
    expect(output).toContain('@fluojs/platform-fastify');
    expect(existsSync(join(workspaceDirectory, 'starter-mixed-preview'))).toBe(false);
  });

  it('rejects transport values that are outside the shipped microservice starter contract', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(
      ['new', 'starter-app', '--shape', 'microservice', '--transport', 'redis', '--platform', 'none'],
      {
        cwd: workspaceDirectory,
        skipInstall: true,
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: () => undefined },
      },
    );

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Invalid --transport value "redis".');
  });

  it('scaffolds a local .env file while ignoring it from git by default', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const exitCode = await runCli(['new', 'starter-app'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    const projectDirectory = join(workspaceDirectory, 'starter-app');

    expect(exitCode).toBe(0);
    expect(readFileSync(join(projectDirectory, '.gitignore'), 'utf8')).toContain('.env');
    expect(readFileSync(join(projectDirectory, '.env'), 'utf8')).toContain('PORT=3000');
  });

  it('keeps generated test decorators enabled without shell-quoted build args', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const exitCode = await runCli(['new', 'starter-app'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    const projectDirectory = join(workspaceDirectory, 'starter-app');
    const packageJson = JSON.parse(readFileSync(join(projectDirectory, 'package.json'), 'utf8')) as {
      scripts: { build: string };
    };
    const babelConfig = readFileSync(join(projectDirectory, 'babel.config.cjs'), 'utf8');

    expect(exitCode).toBe(0);
    expect(packageJson.scripts.build).not.toContain('--ignore');
    expect(packageJson.scripts.build).toBe('fluo build');
    expect(babelConfig).not.toContain('ignore:');
    expect(babelConfig).toContain("['@babel/plugin-proposal-decorators', { version: '2023-11' }]");
  });

  it('keeps explicit --target-directory when it appears before positional project name', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', '--target-directory', 'custom-app', 'starter-app'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'custom-app', 'package.json'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'starter-app', 'package.json'))).toBe(false);
    expect(stdoutBuffer.join('')).toContain('cd custom-app');
  });

  it('keeps explicit --target-directory when it appears after positional project name', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--target-directory', 'custom-app'], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'custom-app', 'package.json'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'starter-app', 'package.json'))).toBe(false);
    expect(stdoutBuffer.join('')).toContain('cd custom-app');
  });

  it('prints top-level usage for `help`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo <command> [options]');
    expect(stdoutBuffer.join('')).toContain('| Command  | Aliases');
    expect(stdoutBuffer.join('')).toContain('| new      | create');
    expect(stdoutBuffer.join('')).toContain('| generate | g');
    expect(stdoutBuffer.join('')).toContain('| doctor   | info');
    expect(stdoutBuffer.join('')).toContain('| dev      | -');
    expect(stdoutBuffer.join('')).toContain('| add      | -');
    expect(stdoutBuffer.join('')).toContain('| version  | --version, -v');
    expect(stdoutBuffer.join('')).toContain("Run 'fluo help <command>'");
    expect(stdoutBuffer.join('')).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/quick-start.md',
    );
  });

  it('prints the installed CLI version without running the update check', async () => {
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string };
    const stdoutBuffer: string[] = [];
    let fetchCount = 0;

    const exitCode = await runCli(['--version'], {
      env: updateCheckEnv,
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream(stdoutBuffer),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '0.0.0',
        fetchLatestVersion: async (): Promise<string> => {
          fetchCount += 1;
          return '999.0.0';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(fetchCount).toBe(0);
    expect(stdoutBuffer.join('')).toBe(`${manifest.version}\n`);
  });

  it('supports the version command and short version flag', async () => {
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string };

    for (const argv of [['version'], ['-v']]) {
      const stdoutBuffer: string[] = [];

      const exitCode = await runCli(argv, {
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      });

      expect(exitCode).toBe(0);
      expect(stdoutBuffer.join('')).toBe(`${manifest.version}\n`);
    }
  });

  it('prints doctor diagnostics with registry and update cache context', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'tsx src/main.ts' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['doctor'], {
      cwd: workspaceDirectory,
      fetchDistTags: async () => ({ beta: '1.0.0-beta.4', latest: '1.0.0-beta.5' }),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('fluo doctor');
    expect(output).toContain('npm latest: 1.0.0-beta.5');
    expect(output).toContain('Project scripts: dev');
  });

  it('prints info diagnostics through the direct info command', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { start: 'node dist/main.js' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['info'], {
      cwd: workspaceDirectory,
      fetchDistTags: async () => ({ latest: '1.0.0-beta.5' }),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('fluo doctor');
    expect(output).toContain('npm latest: 1.0.0-beta.5');
    expect(output).toContain('Project scripts: start');
  });

  it.each([
    ['help', 'info'],
    ['info', '--help'],
  ])('prints info-branded usage for `%s`', async (...argv) => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(argv, {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('Usage: fluo info [options]');
    expect(output).toContain('Show help for the info command.');
    expect(output).not.toContain('Usage: fluo doctor [options]');
  });

  it('prints analyze guidance without mutating the project', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'tsc' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['analyze'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('fluo analyze');
    expect(output).toContain('fluo inspect <module-path> --report');
  });

  it('prints Studio sidecar env in dev dry-runs without starting a server', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--studio', '--', '--port', '4000'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('cli.js __dev-runner --runtime node -- --port 4000');
    expect(output).toContain('Studio: enabled (sidecar binds 127.0.0.1 at runtime)');
    expect(output).toContain('FLUO_STUDIO: 1');
    expect(output).toContain('FLUO_STUDIO_URL: http://127.0.0.1:<auto>');
  });

  it('prints explicit Studio sidecar ports in dev dry-runs without starting a server', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--studio', '--studio-port', '51234'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('Studio: enabled (sidecar binds 127.0.0.1 at runtime)');
    expect(output).toContain('FLUO_STUDIO_URL: http://127.0.0.1:51234');
  });

  it('starts a token-protected Studio sidecar and injects env into dev child processes', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const spawned: Array<{ env: NodeJS.ProcessEnv }> = [];

    const exitCode = await runCli(['dev', '--studio'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({ env: options.env });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('[fluo] Studio listening at http://127.0.0.1:');
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.env.FLUO_STUDIO).toBe('1');
    expect(spawned[0]?.env.FLUO_STUDIO_APP_ID).toBe('test-app');
    expect(spawned[0]?.env.FLUO_STUDIO_RUNTIME).toBe('node');
    expect(spawned[0]?.env.FLUO_STUDIO_TOKEN).toBeTruthy();
    expect(spawned[0]?.env.FLUO_STUDIO_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('rejects Studio dev when the Node restart runner is bypassed', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stderrBuffer: string[] = [];
    const spawnedCommands: string[] = [];

    const rawWatchExitCode = await runCli(['dev', '--dry-run', '--studio', '--raw-watch'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command) => {
        spawnedCommands.push(command);
        return 0;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });
    const nativeRunnerExitCode = await runCli(['dev', '--dry-run', '--studio', '--runner', 'native'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command) => {
        spawnedCommands.push(command);
        return 0;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });
    const nativeEnvExitCode = await runCli(['dev', '--dry-run', '--studio'], {
      cwd: workspaceDirectory,
      env: { FLUO_DEV_RUNNER: 'native' },
      spawnCommand: async (command) => {
        spawnedCommands.push(command);
        return 0;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(rawWatchExitCode).toBe(1);
    expect(nativeRunnerExitCode).toBe(1);
    expect(nativeEnvExitCode).toBe(1);
    expect(spawnedCommands).toEqual([]);
    expect(stderrBuffer.join('')).toContain('fluo dev --studio requires the fluo-owned Node restart runner.');
  });

  it('prints development lifecycle dry-runs with Next.js-like env defaults', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--', '--port', '4000'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: node --import tsx');
    expect(stdoutBuffer.join('')).toContain('cli.js __dev-runner --runtime node -- --port 4000');
    expect(stdoutBuffer.join('')).toContain('NODE_ENV: development');
    expect(stdoutBuffer.join('')).toContain('Reporter: app');
    expect(stdoutBuffer.join('')).toContain('Watch mode: fluo-restart');
  });

  it('selects the React development transformer for an installed React starter', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-react-dev-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({
        dependencies: { '@fluojs/react': '^0.1.0' },
        scripts: { dev: 'fluo dev' },
      }),
    );
    writeFileSync(join(workspaceDirectory, 'vite.client.config.ts'), '');
    writeFileSync(join(workspaceDirectory, 'vite.server.config.ts'), '');
    const output: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => output.push(message) },
      updateCheck: false,
    });

    expect(exitCode).toBe(0);
    expect(output.join('')).toContain('__dev-runner --runtime node --react-vite --');
    expect(output.join('')).toContain('Watch mode: fluo-restart');
  });

  it('keeps React native watch scoped away from generated dist output', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-react-native-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({
        dependencies: { '@fluojs/react': '^0.1.0' },
        scripts: { dev: 'fluo dev' },
      }),
    );
    writeFileSync(join(workspaceDirectory, 'vite.client.config.ts'), '');
    writeFileSync(join(workspaceDirectory, 'vite.server.config.ts'), '');
    const output: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--runner', 'native'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => output.push(message) },
      updateCheck: false,
    });

    expect(exitCode).toBe(0);
    if (process.platform === 'linux') {
      expect(output.join('')).toContain('Watch mode: fluo-restart');
    } else {
      expect(output.join('')).toContain('--watch-path=src');
      expect(output.join('')).toContain('--watch-path=vite.client.config.ts');
      expect(output.join('')).toContain('Watch mode: native-watch');
    }
  });

  it('forwards removed global option tokens after the dev pass-through separator without side effects', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    let installCalls = 0;
    let updateCheckCalls = 0;

    const exitCode = await runCli(['dev', '--dry-run', '--', '--no-update-notifier'], {
      cwd: workspaceDirectory,
      env: {},
      updateCheck: {
        fetchLatestVersion: async () => {
          updateCheckCalls += 1;
          return '999.0.0';
        },
        installPackage: async () => {
          installCalls += 1;
          return 0;
        },
      },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('cli.js __dev-runner --runtime node -- --no-update-notifier');
    expect(updateCheckCalls).toBe(0);
    expect(installCalls).toBe(0);
  });

  it('runs the update check when dev forwards --dry-run after the pass-through separator', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    let updateCheckCalls = 0;

    const exitCode = await runCli(['dev', '--', '--dry-run'], {
      cwd: workspaceDirectory,
      env: updateCheckEnv,
      spawnCommand: async () => 0,
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream([]),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => {
          updateCheckCalls += 1;
          return '1.0.0-beta.1';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(updateCheckCalls).toBe(1);
  });

  it('skips the update check when dev receives --dry-run before the pass-through separator', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    let updateCheckCalls = 0;

    const exitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: updateCheckEnv,
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream([]),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => {
          updateCheckCalls += 1;
          return '1.0.0-beta.1';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(updateCheckCalls).toBe(0);
  });

  it('forwards removed global option tokens to the spawned dev child', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const spawnedArgs: string[] = [];

    const exitCode = await runCli(['dev', '--', '--no-update-notifier'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, args) => {
        spawnedArgs.push(...args);
        return 23;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
      updateCheck: false,
    });
    const separatorIndex = spawnedArgs.indexOf('--');

    expect(exitCode).toBe(23);
    expect(separatorIndex).toBeGreaterThanOrEqual(0);
    expect(spawnedArgs.slice(separatorIndex + 1)).toEqual(['--no-update-notifier']);
  });

  it('forwards --no-update-check after the dev pass-through separator without suppressing the update check', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const spawnedArgs: string[] = [];
    let updateCheckCalls = 0;

    const exitCode = await runCli(['dev', '--', '--no-update-check'], {
      cwd: workspaceDirectory,
      env: updateCheckEnv,
      spawnCommand: async (_command, args) => {
        spawnedArgs.push(...args);
        return 0;
      },
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream([]),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => {
          updateCheckCalls += 1;
          return '1.0.0-beta.1';
        },
      },
    });
    const separatorIndex = spawnedArgs.indexOf('--');

    expect(exitCode).toBe(0);
    expect(updateCheckCalls).toBe(1);
    expect(separatorIndex).toBeGreaterThanOrEqual(0);
    expect(spawnedArgs.slice(separatorIndex + 1)).toEqual(['--no-update-check']);
  });

  it('suppresses the update check when dev receives --no-update-check before the pass-through separator', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    let updateCheckCalls = 0;

    const exitCode = await runCli(['dev', '--no-update-check'], {
      cwd: workspaceDirectory,
      env: updateCheckEnv,
      spawnCommand: async () => 0,
      stderr: createTtyBufferStream([]),
      stdin: { isTTY: true },
      stdout: createTtyBufferStream([]),
      updateCheck: {
        cacheFile: createUpdateCacheFile(),
        currentVersion: '1.0.0-beta.1',
        fetchLatestVersion: async () => {
          updateCheckCalls += 1;
          return '1.0.0-beta.1';
        },
      },
    });

    expect(exitCode).toBe(0);
    expect(updateCheckCalls).toBe(0);
  });

  it.each([
    ['--no-update-notifier', 'analyze'],
    ['analyze', '--no-update-notifier'],
  ])('rejects removed global options before the pass-through separator: %s %s', async (...argv) => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(argv, {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
      updateCheck: false,
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Unknown global option: --no-update-notifier');
  });

  it('keeps the runtime-native Node watcher behind raw watch escape hatches', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const flagOutput: string[] = [];
    const envOutput: string[] = [];
    const runnerOutput: string[] = [];

    await runCli(['dev', '--dry-run', '--raw-watch'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => flagOutput.push(message) },
    });

    await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: { FLUO_DEV_RAW_WATCH: '1' },
      stderr: { write: () => undefined },
      stdout: { write: (message) => envOutput.push(message) },
    });

    await runCli(['dev', '--dry-run', '--runner', 'native'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => runnerOutput.push(message) },
    });

    expect(flagOutput.join('')).toContain(
      'Would run: node --env-file=.env --watch --watch-preserve-output --import tsx src/main.ts',
    );
    expect(flagOutput.join('')).toContain('Watch mode: native-watch');
    expect(envOutput.join('')).toContain(
      'Would run: node --env-file=.env --watch --watch-preserve-output --import tsx src/main.ts',
    );
    expect(envOutput.join('')).toContain('Watch mode: native-watch');
    expect(runnerOutput.join('')).toContain(
      'Would run: node --env-file=.env --watch --watch-preserve-output --import tsx src/main.ts',
    );
    expect(runnerOutput.join('')).toContain('Watch mode: native-watch');
  });

  it('runs Bun dev through the runtime-native watch loop by default in dry-runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: bun --watch src/main.ts');
    expect(stdoutBuffer.join('')).toContain('Watch mode: runtime-native-watch');
  });

  it('rejects Deno dev for legacy platform-deno manifests with the support-ended migration direction', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-deno': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('@fluojs/platform-deno');
    expect(stderrBuffer.join('')).toContain(
      'https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-from-deno.md',
    );
    expect(stdoutBuffer.join('')).not.toContain('Would run:');
  });

  it('runs Workers dev through the runtime-native watch loop by default in dry-runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        {
          dependencies: { '@fluojs/platform-cloudflare-workers': '^1.0.0' },
          name: 'test-app',
          scripts: { dev: 'fluo dev' },
        },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: wrangler dev --show-interactive-dev-session=false');
    expect(stdoutBuffer.join('')).toContain('Watch mode: runtime-native-watch');
  });

  it('preserves opt-in fluo restart supervision for Bun dev dry-runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--runner', 'fluo', '--', '--port', '4000'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('cli.js __dev-runner --runtime bun -- --port 4000');
    expect(stdoutBuffer.join('')).toContain('Watch mode: fluo-restart');
  });

  it.each([
    {
      argv: ['dev', '--dry-run', '--runner', 'native'],
      env: { FLUO_DEV_RUNNER: 'fluo' },
      expectedMode: 'runtime-native-watch',
    },
    { argv: ['dev', '--dry-run'], env: { FLUO_DEV_RUNNER: 'fluo' }, expectedMode: 'fluo-restart' },
    { argv: ['dev', '--dry-run'], env: {}, expectedMode: 'runtime-native-watch' },
  ] as const)(
    'resolves the dev runner with flag then environment then runtime default',
    async ({ argv, env, expectedMode }) => {
      const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
      createdDirectories.push(workspaceDirectory);
      writeFileSync(
        join(workspaceDirectory, 'package.json'),
        JSON.stringify(
          { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
          null,
          2,
        ),
      );
      const stdoutBuffer: string[] = [];

      const exitCode = await runCli([...argv], {
        cwd: workspaceDirectory,
        env,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      });

      expect(exitCode).toBe(0);
      expect(stdoutBuffer.join('')).toContain(`Watch mode: ${expectedMode}`);
    },
  );

  it('supports explicit runtime-native Bun dev dry-runs with pass-through args', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--runner', 'native', '--', '--port', '4000'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: bun --watch src/main.ts --port 4000');
    expect(stdoutBuffer.join('')).toContain('Watch mode: runtime-native-watch');
  });

  it('returns non-zero exit codes for invalid dev runner preferences', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stderrBuffer: string[] = [];

    const flagExitCode = await runCli(['dev', '--dry-run', '--runner', 'bogus'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    const envExitCode = await runCli(['dev', '--dry-run'], {
      cwd: workspaceDirectory,
      env: { FLUO_DEV_RUNNER: 'bogus' },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(flagExitCode).toBe(1);
    expect(envExitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Invalid --runner value "bogus". Use one of: fluo, native.');
    expect(stderrBuffer.join('')).toContain('Invalid FLUO_DEV_RUNNER value "bogus". Use one of: fluo, native.');
  });

  it('ignores dev runner environment preferences outside the dev lifecycle', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'fluo build' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['build', '--dry-run'], {
      cwd: workspaceDirectory,
      env: { FLUO_DEV_RUNNER: 'bogus' },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: vite build');
  });

  it('returns non-zero for dev runner flags outside the dev lifecycle while preserving child pass-through args', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'fluo build', start: 'fluo start' } }, null, 2),
    );
    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];

    const buildExitCode = await runCli(['build', '--dry-run', '--runner', 'native'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    const startExitCode = await runCli(['start', '--dry-run', '--runner', 'fluo'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(buildExitCode).toBe(1);
    expect(startExitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain(
      '--runner is only supported for fluo dev. Use -- to forward --runner to the child command.',
    );

    const exitCode = await runCli(['build', '--dry-run', '--', '--runner', 'native'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: vite build --runner native');
  });

  it('rejects invalid internal dev runner runtimes before starting a watcher', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['__dev-runner', '--runtime', 'unknown', '--', '--port', '4000'], {
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Invalid dev runner runtime "unknown".');
  });

  it('baselines watched source directories before the fluo Node restart boundary', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    const ignoredFile = join(workspaceDirectory, 'dist', 'main.js');
    mkdirSync(dirname(ignoredFile), { recursive: true });
    writeFileSync(sourceFile, 'console.log("hello");\n');
    writeFileSync(ignoredFile, 'console.log("ignored");\n');
    const gate = createContentChangeGate(workspaceDirectory);

    gate.commitBaseline([sourceDirectory]);

    writeFileSync(sourceFile, 'console.log("hello");\n');
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(false);
    writeFileSync(sourceFile, 'console.log("hello changed");\n');
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(true);
    gate.commitBaseline([sourceFile]);
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(false);
    expect(gate.hasMeaningfulChange([ignoredFile])).toBe(false);
  });

  it('ignores default dev-runner output, cache, VCS, dependency, coverage, and editor paths', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceFile = join(workspaceDirectory, 'src', 'main.ts');
    const ignoredFiles = [
      join(workspaceDirectory, 'node_modules', '@fluojs', 'cli', 'index.js'),
      join(workspaceDirectory, 'dist', 'main.js'),
      join(workspaceDirectory, '.git', 'index'),
      join(workspaceDirectory, '.fluo', 'state.json'),
      join(workspaceDirectory, '.cache', 'vite', 'chunk.js'),
      join(workspaceDirectory, '.turbo', 'cache.json'),
      join(workspaceDirectory, 'coverage', 'coverage-final.json'),
      join(workspaceDirectory, 'src', '.#main.ts'),
      join(workspaceDirectory, 'src', 'main.ts~'),
      join(workspaceDirectory, 'src', 'main.ts.swp'),
      join(workspaceDirectory, 'src', 'main.ts.swo'),
    ];

    mkdirSync(dirname(sourceFile), { recursive: true });
    writeFileSync(sourceFile, 'console.log("hello");\n');
    for (const ignoredFilePath of ignoredFiles) {
      mkdirSync(dirname(ignoredFilePath), { recursive: true });
      writeFileSync(ignoredFilePath, 'ignored\n');
    }

    const gate = createContentChangeGate(workspaceDirectory);
    gate.commitBaseline([workspaceDirectory]);

    for (const ignoredFilePath of ignoredFiles) {
      writeFileSync(ignoredFilePath, 'ignored changed\n');
      expect(gate.hasMeaningfulChange([ignoredFilePath])).toBe(false);
    }

    writeFileSync(sourceFile, 'console.log("hello changed");\n');
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(true);
  });

  it('honors FLUO_DEV_WATCH_IGNORE before restarting the fluo Node child', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    const ignoredDirectory = join(sourceDirectory, 'generated');
    mkdirSync(ignoredDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    const ignoredFile = join(ignoredDirectory, 'schema.ts');
    writeFileSync(sourceFile, 'console.log("hello");\n');
    writeFileSync(ignoredFile, 'console.log("ignored");\n');
    const children: ChildProcess[] = [];
    const restartScheduler = createManualRestartScheduler();
    const watchedTargets: Array<{
      listener: (event: string, filename: string | Buffer | null) => void;
      target: string;
    }> = [];

    const runPromise = runNodeRestartRunner({
      debounceMs: 5,
      env: { FLUO_DEV_WATCH_IGNORE: 'generated' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        return child;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
      watchTarget: (target, optionsOrListener, maybeListener) => {
        const listener = typeof optionsOrListener === 'function' ? optionsOrListener : maybeListener;
        if (!listener) {
          throw new Error('Expected watch listener to be registered.');
        }
        watchedTargets.push({ listener, target });
        const watcher = new EventEmitter() as FSWatcher;
        watcher.close = () => undefined;
        return watcher;
      },
    });

    expect(children).toHaveLength(1);
    expect(watchedTargets.length).toBeGreaterThan(0);
    const sourceWatcher = watchedTargets.find((entry) => entry.target === sourceDirectory);
    expect(sourceWatcher).toBeDefined();

    writeFileSync(ignoredFile, 'console.log("ignored changed");\n');
    sourceWatcher?.listener('change', join('generated', 'schema.ts'));
    restartScheduler.flush();
    expect(children).toHaveLength(1);

    writeFileSync(sourceFile, 'console.log("hello changed");\n');
    sourceWatcher?.listener('change', 'main.ts');
    restartScheduler.flush();
    await flushMicrotasks();
    expect(children).toHaveLength(2);

    children.at(-1)?.kill();
    await expect(runPromise).resolves.toBe(0);
  });

  it('clears zero-valued restart scheduler handles before rescheduling', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const children: ChildProcess[] = [];
    const restartScheduler = createManualRestartScheduler();
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: {},
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        return child;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
      listener('change', 'main.ts');
    }

    expect(restartScheduler.clearCalls).toContain(0);

    children[0]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('dedupes change-then-revert bursts until the debounce baseline is committed', () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("hello");\n');
    const gate = createContentChangeGate(workspaceDirectory);

    gate.commitBaseline([sourceDirectory]);

    writeFileSync(sourceFile, 'console.log("hello changed");\n');
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(true);

    writeFileSync(sourceFile, 'console.log("hello");\n');
    expect(gate.hasMeaningfulChange([sourceFile])).toBe(false);
  });

  it('injects Studio config into Node app children before runtime imports', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'console.log("hello");\n');
    const signalTarget = createSignalTarget();
    const children: ChildProcess[] = [];
    const spawnedArgs: string[][] = [];

    const runPromise = runNodeRestartRunner({
      env: {
        FLUO_STUDIO: '1',
        FLUO_STUDIO_APP_ID: 'test-app',
        FLUO_STUDIO_EPOCH: 'epoch-1',
        FLUO_STUDIO_RUNTIME: 'node',
        FLUO_STUDIO_TOKEN: 'studio-token',
        FLUO_STUDIO_URL: 'http://127.0.0.1:49152',
      },
      projectDirectory: workspaceDirectory,
      signalTarget: signalTarget.target,
      spawnChild: (_command, args) => {
        spawnedArgs.push(args);
        const child = createMockChild();
        children.push(child);
        return child;
      },
      watchTarget: () => ({ close: () => undefined }) as never,
    });

    expect(spawnedArgs[0]?.slice(0, 4)).toEqual([
      '--env-file=.env',
      '--import',
      expect.stringMatching(/^data:text\/javascript,/),
      '--import',
    ]);
    const injectedSource = decodeURIComponent(String(spawnedArgs[0]?.[2]).replace('data:text/javascript,', ''));
    expect(injectedSource).toContain('__FLUO_STUDIO_DEVTOOLS_CONFIG__');
    expect(injectedSource).toContain('studio-token');
    expect(injectedSource).toContain('http://127.0.0.1:49152/api/runtime/events');
    expect(spawnedArgs[0]?.slice(3)).toEqual(['--import', 'tsx', 'src/main.ts']);

    children[0]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('reinjects the current Studio epoch into restarted app children', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    const sourceFile = join(sourceDirectory, 'main.ts');
    mkdirSync(sourceDirectory, { recursive: true });
    writeFileSync(sourceFile, 'console.log("one");\n');
    const signalTarget = createSignalTarget();
    const children: ChildProcess[] = [];
    const injectedEpochs: Array<string | undefined> = [];
    const lifecycleEpochs: Array<string | undefined> = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    let watcherCloseCalls = 0;
    let runPromise: Promise<number> | undefined;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_input, init) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { payload?: { epoch?: string } }) : {};
      lifecycleEpochs.push(body.payload?.epoch);

      return new Response(
        JSON.stringify({
          accepted: true,
          epoch: body.payload?.epoch ?? 'missing-epoch',
          sequence: lifecycleEpochs.length,
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 202,
        },
      );
    };

    try {
      runPromise = runNodeRestartRunner({
        env: {
          FLUO_STUDIO: '1',
          FLUO_STUDIO_APP_ID: 'test-app',
          FLUO_STUDIO_EPOCH: 'epoch-1',
          FLUO_STUDIO_RUNTIME: 'node',
          FLUO_STUDIO_TOKEN: 'studio-token',
          FLUO_STUDIO_URL: 'http://127.0.0.1:49152',
        },
        projectDirectory: workspaceDirectory,
        restartScheduler,
        signalTarget: signalTarget.target,
        spawnChild: (_command, args) => {
          const injectedSource = decodeURIComponent(String(args[2]).replace('data:text/javascript,', ''));
          const match = /"FLUO_STUDIO_EPOCH":"([^"]+)"/.exec(injectedSource);
          injectedEpochs.push(match?.[1]);
          const child = createMockChild();
          children.push(child);
          return child;
        },
        watchTarget: (_target, optionsOrListener, listener) => {
          watchListeners.push(
            typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
          );
          return {
            close: () => {
              watcherCloseCalls += 1;
            },
          } as never;
        },
      });

      expect(injectedEpochs).toEqual(['epoch-1']);

      writeFileSync(sourceFile, 'console.log("two");\n');
      for (const listener of watchListeners) {
        listener('change', 'main.ts');
      }

      restartScheduler.flush();
      expect(children[0]?.killed).toBe(true);
      await flushMicrotasks();
      expect(children).toHaveLength(2);

      expect(injectedEpochs[1]).toBeDefined();
      expect(injectedEpochs[1]).not.toBe('epoch-1');
      expect(lifecycleEpochs).toContain(injectedEpochs[1]);

      children[1]?.emit('close', 0);
      await expect(runPromise).resolves.toBe(0);
      expect(watcherCloseCalls).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = originalFetch;
      const childBeforeCleanup = children.at(-1);
      childBeforeCleanup?.emit('close', 0);
      await flushMicrotasks();
      const childAfterCleanup = children.at(-1);
      if (childAfterCleanup !== childBeforeCleanup) {
        childAfterCleanup?.emit('close', 0);
      }
      await runPromise;
    }
  });

  it('loads .env for each restarted app child instead of only for the supervisor', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    writeFileSync(join(sourceDirectory, 'main.ts'), 'console.log(process.env.APP_VALUE);\n');
    writeFileSync(join(workspaceDirectory, '.env'), 'APP_VALUE=one\n');
    const signalTarget = createSignalTarget();
    const children: ChildProcess[] = [];
    const spawnedArgs: string[][] = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const restartedChild = createTransitionSignal('restarted child to load the updated .env file');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_SHOW_RESTART_NOTICE: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: signalTarget.target,
      spawnChild: (_command, args) => {
        spawnedArgs.push(args);
        const child = createMockChild();
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    expect(spawnedArgs[0]).toEqual(['--env-file=.env', '--import', 'tsx', 'src/main.ts']);

    writeFileSync(join(workspaceDirectory, '.env'), 'APP_VALUE=two\n');
    for (const listener of watchListeners) {
      listener('change', '.env');
    }

    restartScheduler.flush();
    await restartedChild.wait();
    expect(spawnedArgs[1]).toEqual(['--env-file=.env', '--import', 'tsx', 'src/main.ts']);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('cleans up and resolves with failure when spawning the app child fails', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'console.log("hello");\n');
    const signalTarget = createSignalTarget();
    const stderrBuffer: string[] = [];
    let watcherClosed = false;

    const runPromise = runNodeRestartRunner({
      env: {},
      projectDirectory: workspaceDirectory,
      signalTarget: signalTarget.target,
      spawnChild: () => {
        const child = createMockChild();
        queueMicrotask(() => {
          child.emit('error', new Error('spawn ENOENT'));
          child.emit('close', 0);
        });
        return child;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      watchTarget: () =>
        ({
          close: () => {
            watcherClosed = true;
          },
        }) as never,
    });

    await expect(runPromise).resolves.toBe(1);
    expect(stderrBuffer.join('')).toContain('[fluo] failed to start app child: spawn ENOENT');
    expect(watcherClosed).toBe(true);
    expect(signalTarget.offCalls).toEqual(['SIGINT', 'SIGTERM']);
  });

  it('does not advance the restart content baseline while the previous child is still closing', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const signalTarget = createSignalTarget();
    const children: ChildProcess[] = [];
    const restartScheduler = createManualRestartScheduler();
    const stdoutBuffer: string[] = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_SHOW_RESTART_NOTICE: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: signalTarget.target,
      spawnChild: () => {
        const child = createMockChild();
        if (children.length === 0) {
          child.kill = () => {
            Object.defineProperty(child, 'killed', { configurable: true, value: true, writable: true });
            return true;
          };
        }
        children.push(child);
        return child;
      },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }
    restartScheduler.flush();

    expect(children[0]?.killed).toBe(true);
    expect(stdoutBuffer).toHaveLength(1);
    expect(children).toHaveLength(1);

    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }
    restartScheduler.flush();

    expect(stdoutBuffer).toHaveLength(2);
    expect(children).toHaveLength(1);

    children[0]?.emit('close', 0);
    expect(children).toHaveLength(2);

    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }
    restartScheduler.flush();

    expect(
      stdoutBuffer.filter((message) => message.startsWith('[fluo] restarting after content change:')),
    ).toHaveLength(2);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('force-kills non-cooperative app children so restart supervision cannot hang indefinitely', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const children: ChildProcess[] = [];
    const signals: Array<NodeJS.Signals | undefined> = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const forcedRestart = createTransitionSignal('forced shutdown to start the replacement app child');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_CHILD_SHUTDOWN_TIMEOUT_MS: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        if (children.length === 0) {
          child.kill = (signal?: NodeJS.Signals) => {
            signals.push(signal);
            if (signal === 'SIGKILL') {
              Object.defineProperty(child, 'killed', { configurable: true, value: true, writable: true });
              Object.defineProperty(child, 'exitCode', { configurable: true, value: 137, writable: true });
              queueMicrotask(() => child.emit('close', 137));
            }
            return true;
          };
        }
        children.push(child);
        if (children.length === 2) {
          forcedRestart.resolve();
        }
        return child;
      },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }

    restartScheduler.flush();
    await forcedRestart.wait();
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('watches nested source directories when recursive source watching falls back', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    const nestedDirectory = join(sourceDirectory, 'features', 'users');
    mkdirSync(nestedDirectory, { recursive: true });
    const sourceFile = join(nestedDirectory, 'users.service.ts');
    writeFileSync(sourceFile, 'export const users = "one";\n');
    const children: ChildProcess[] = [];
    const watchListeners = new Map<string, (event: string, filename: string | Buffer | null) => void>();
    const restartScheduler = createManualRestartScheduler();
    const restartedChild = createTransitionSignal('fallback watcher restart for nested source changes');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: {},
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      watchTarget: (target, optionsOrListener, listener) => {
        if (typeof optionsOrListener !== 'function') {
          throw new Error('recursive watch unavailable');
        }
        watchListeners.set(target, listener ?? optionsOrListener);

        return { close: () => undefined } as never;
      },
    });

    expect([...watchListeners.keys()]).toEqual(
      expect.arrayContaining([sourceDirectory, join(sourceDirectory, 'features'), nestedDirectory]),
    );

    writeFileSync(sourceFile, 'export const users = "two";\n');
    watchListeners.get(nestedDirectory)?.('change', 'users.service.ts');

    restartScheduler.flush();
    await restartedChild.wait();

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('adds fallback watchers for source directories created after startup', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    writeFileSync(join(sourceDirectory, 'main.ts'), 'export const app = "one";\n');
    const children: ChildProcess[] = [];
    const watchListeners = new Map<string, (event: string, filename: string | Buffer | null) => void>();
    const restartScheduler = createManualRestartScheduler();
    const fallbackWatcherRegistered = createTransitionSignal(
      'fallback watcher registration for the created source directory',
    );
    const restartedChild = createTransitionSignal('restart after the created fallback source directory changes');
    const createdDirectory = join(sourceDirectory, 'generated', 'admin');
    const createdFile = join(createdDirectory, 'admin.module.ts');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: {},
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      watchTarget: (target, optionsOrListener, listener) => {
        if (typeof optionsOrListener !== 'function') {
          throw new Error('recursive watch unavailable');
        }
        watchListeners.set(target, listener ?? optionsOrListener);
        if (target === createdDirectory) {
          fallbackWatcherRegistered.resolve();
        }

        return { close: () => undefined } as never;
      },
    });

    mkdirSync(createdDirectory, { recursive: true });
    writeFileSync(createdFile, 'export const admin = "one";\n');
    watchListeners.get(sourceDirectory)?.('rename', 'generated');

    await fallbackWatcherRegistered.wait();

    writeFileSync(createdFile, 'export const admin = "two";\n');
    watchListeners.get(createdDirectory)?.('change', 'admin.module.ts');

    restartScheduler.flush();
    await restartedChild.wait();

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('resolves terminal shutdown while a planned restart is waiting for the previous child to close', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const signalHandlers = new Map<'SIGINT' | 'SIGTERM', () => void>();
    const children: ChildProcess[] = [];
    const signals: Array<NodeJS.Signals | undefined> = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const terminalShutdown = createTransitionSignal('terminal shutdown after forced child termination');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_CHILD_SHUTDOWN_TIMEOUT_MS: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: {
        off: () => undefined,
        on: (signal, listener) => {
          signalHandlers.set(signal, listener);
        },
      },
      spawnChild: () => {
        const child = createMockChild();
        if (children.length === 0) {
          child.kill = (signal?: NodeJS.Signals) => {
            signals.push(signal);
            if (signal === 'SIGTERM') {
              Object.defineProperty(child, 'killed', { configurable: true, value: true, writable: true });
              signalHandlers.get('SIGINT')?.();
            }
            if (signal === 'SIGKILL') {
              Object.defineProperty(child, 'killed', { configurable: true, value: true, writable: true });
              Object.defineProperty(child, 'exitCode', { configurable: true, value: 137, writable: true });
              queueMicrotask(() => {
                child.emit('close', 137);
                terminalShutdown.resolve();
              });
            }
            return true;
          };
        }
        children.push(child);
        return child;
      },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }

    restartScheduler.flush();
    await terminalShutdown.wait();
    await expect(runPromise).resolves.toBe(137);
    expect(children).toHaveLength(1);
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('closes watchers and unregisters signals when the app child exits terminally', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    writeFileSync(join(sourceDirectory, 'main.ts'), 'throw new Error("boom");\n');
    const signalTarget = createSignalTarget();
    const closedWatchers: string[] = [];
    let child: ChildProcess | undefined;

    const runPromise = runNodeRestartRunner({
      env: {},
      projectDirectory: workspaceDirectory,
      signalTarget: signalTarget.target,
      spawnChild: () => {
        child = createMockChild();
        return child;
      },
      watchTarget: (target) =>
        ({
          close: () => {
            closedWatchers.push(target);
          },
        }) as never,
    });

    expect(signalTarget.onCalls).toEqual(['SIGINT', 'SIGTERM']);

    child?.emit('close', 7);

    await expect(runPromise).resolves.toBe(7);
    expect(closedWatchers).toContain(sourceDirectory);
    expect(signalTarget.offCalls).toEqual(['SIGINT', 'SIGTERM']);
  });

  it('suppresses fluo restart notices by default in the Node restart runner', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const children: ChildProcess[] = [];
    const stdoutBuffer: string[] = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const killedChild = createTransitionSignal('initial child kill before default runner source restart');
    const restartedChild = createTransitionSignal('restart after the default runner source change');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: {},
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        if (children.length === 0) {
          const killChild = child.kill.bind(child);
          child.kill = (signal?: NodeJS.Signals) => {
            const killed = killChild(signal);
            killedChild.resolve();
            return killed;
          };
        }
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }
    restartScheduler.flush();
    await killedChild.wait();
    await restartedChild.wait();
    expect(stdoutBuffer.join('')).toBe('');
    expect(children[0]?.killed).toBe(true);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('keeps color preservation from enabling restart header output in default app-only mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const children: ChildProcess[] = [];
    const stdoutBuffer: string[] = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const restartedChild = createTransitionSignal('restart with color preservation after a source change');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_PRETTY_TTY_COLOR: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }

    restartScheduler.flush();
    await restartedChild.wait();
    expect(stdoutBuffer).toEqual([]);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('clears and redraws the dev script header before restarted app logs in explicit restart UI mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'starter-app', scripts: { dev: 'fluo dev' }, version: '0.1.0' }, null, 2),
    );
    const sourceDirectory = join(workspaceDirectory, 'src');
    mkdirSync(sourceDirectory, { recursive: true });
    const sourceFile = join(sourceDirectory, 'main.ts');
    writeFileSync(sourceFile, 'console.log("one");\n');
    const children: ChildProcess[] = [];
    const stdoutBuffer: string[] = [];
    const watchListeners: Array<(event: string, filename: string | Buffer | null) => void> = [];
    const restartScheduler = createManualRestartScheduler();
    const restartedChild = createTransitionSignal('restart header redraw after a source change');

    const runPromise = runNodeRestartRunner({
      debounceMs: 1,
      env: { FLUO_DEV_PRETTY_TTY_COLOR: '1', FLUO_DEV_SHOW_RESTART_NOTICE: '1' },
      projectDirectory: workspaceDirectory,
      restartScheduler,
      signalTarget: createSignalTarget().target,
      spawnChild: () => {
        const child = createMockChild();
        children.push(child);
        if (children.length === 2) {
          restartedChild.resolve();
        }
        return child;
      },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      watchTarget: (_target, optionsOrListener, listener) => {
        watchListeners.push(
          typeof optionsOrListener === 'function' ? optionsOrListener : (listener ?? (() => undefined)),
        );
        return { close: () => undefined } as never;
      },
    });

    writeFileSync(sourceFile, 'console.log("two");\n');
    for (const listener of watchListeners) {
      listener('change', 'main.ts');
    }

    restartScheduler.flush();
    await restartedChild.wait();
    expect(stdoutBuffer).toEqual([
      '[fluo] restarting after content change: package.json\n',
      '\u001B[2J\u001B[3J\u001B[H',
      `> starter-app@0.1.0 dev ${workspaceDirectory}\n> fluo dev\n\n`,
    ]);

    children[1]?.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('uses the same restart runner boundary for Bun and Workers app children', async () => {
    const cases: Array<{ args: string[]; command: string; runtime: 'bun' | 'cloudflare-workers' }> = [
      { args: ['src/main.ts', '--port', '4000'], command: 'bun', runtime: 'bun' },
      {
        args: ['dev', '--show-interactive-dev-session=false', '--port', '4000'],
        command: 'wrangler',
        runtime: 'cloudflare-workers',
      },
    ];

    for (const entry of cases) {
      const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
      createdDirectories.push(workspaceDirectory);
      const sourceDirectory = join(workspaceDirectory, 'src');
      mkdirSync(sourceDirectory, { recursive: true });
      writeFileSync(join(sourceDirectory, 'main.ts'), 'console.log("hello");\n');
      const spawned: Array<{ args: string[]; command: string; stdio: string }> = [];
      let child: ChildProcess | undefined;

      const runPromise = runNodeRestartRunner({
        appArgs: ['--port', '4000'],
        env: {},
        projectDirectory: workspaceDirectory,
        runtime: entry.runtime,
        signalTarget: createSignalTarget().target,
        spawnChild: (command, args, options) => {
          child = createMockChild();
          spawned.push({ args, command, stdio: options.stdio });
          return child;
        },
        watchTarget: () => ({ close() {} }) as never,
      });

      expect(spawned).toEqual([{ args: entry.args, command: entry.command, stdio: 'inherit' }]);
      child?.emit('close', 0);
      await expect(runPromise).resolves.toBe(0);
    }
  });

  it('shows app-only child output by default so fluo dev and fluo start match', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const spawned: Array<{ forceColor?: string; prettyTtyColor?: string; stdio: string }> = [];

    const exitCode = await runCli(['dev'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        options.stdout?.write('child stdout\n');
        options.stderr?.write('child stderr\n');
        return 1;
      },
      stderr: { isTTY: true, write: (message) => stderrBuffer.push(message) },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(spawned).toEqual([{ forceColor: '1', prettyTtyColor: '1', stdio: 'pipe' }]);
    expect(stdoutBuffer.join('')).toBe('child stdout\n');
    expect(stderrBuffer.join('')).toBe('child stderr\n');
  });

  it('forwards help after the lifecycle argument separator without rendering Fluo help', async () => {
    // Given: a generated project and a child-only help argument.
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const spawned: Array<{ args: string[]; command: string }> = [];

    // When: the lifecycle command receives --help after its conventional separator.
    const exitCode = await runCli(['dev', '--', '--help'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command, args) => {
        spawned.push({ args, command });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then: Fluo starts its child and forwards the help argument without emitting Fluo help.
    expect(exitCode).toBe(0);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe('node');
    expect(spawned[0]?.args.slice(-2)).toEqual(['--', '--help']);
    expect(stdoutBuffer.join('')).toBe('');
  });

  it('does not force child color output when NO_COLOR is set in app-only mode', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const spawned: Array<{ forceColor?: string; prettyTtyColor?: string; stdio: string }> = [];

    const exitCode = await runCli(['dev'], {
      cwd: workspaceDirectory,
      env: { NO_COLOR: '1' },
      spawnCommand: async (_command, _args, options) => {
        spawned.push({
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([{ forceColor: undefined, prettyTtyColor: undefined, stdio: 'pipe' }]);
  });

  it('supports an explicit TTY-aware pretty reporter for fluo dev without hiding child output', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const spawned: Array<{ stdio: string }> = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({ stdio: options.stdio });
        options.stdout?.write('child stdout\n');
        options.stderr?.write('child stderr\n');
        return 1;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(spawned).toEqual([{ stdio: 'pipe' }]);
    expect(stdoutBuffer.join('')).toContain('[fluo] dev node lifecycle starting');
    expect(stdoutBuffer.join('')).toContain('app │ child stdout');
    expect(stderrBuffer.join('')).toContain('app │ child stderr');
    expect(stderrBuffer.join('')).toContain('[fluo] dev lifecycle failed with exit code 1');
  });

  it('keeps colorized child output enabled for TTY pretty dev runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const spawned: Array<{ forceColor?: string; prettyTtyColor?: string; stdio: string }> = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        options.stdout?.write('\u001B[32mchild stdout\u001B[0m\n');
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([{ forceColor: '1', prettyTtyColor: '1', stdio: 'pipe' }]);
    expect(stdoutBuffer.join('')).toContain('app │ \u001B[32mchild stdout\u001B[0m');
    expect(stdoutBuffer.join('')).toContain('[fluo] dev lifecycle completed');
  });

  it('does not force app child color detection when stderr is not a TTY', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const spawned: Array<{ forceColor?: string; prettyTtyColor?: string; stdio: string }> = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([{ forceColor: undefined, prettyTtyColor: undefined, stdio: 'pipe' }]);
  });

  it('preserves app child TTY color detection in the Node dev runner when pretty mode requests it', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'main.ts'), '');
    const children: Array<{ args: string[]; child: ChildProcess }> = [];

    const runPromise = runNodeRestartRunner({
      env: { FLUO_DEV_PRETTY_TTY_COLOR: '1' },
      projectDirectory: workspaceDirectory,
      signalTarget: createSignalTarget().target,
      spawnChild: (_command, args) => {
        const child = createMockChild();
        children.push({ args, child });
        return child;
      },
      watchTarget: () => ({ close() {} }) as never,
    });

    expect(children[0]?.args).toEqual(expect.arrayContaining(['--import', 'tsx', 'src/main.ts']));
    expect(children[0]?.args.some((arg) => arg.endsWith('preserve-color-tty.js'))).toBe(true);

    children[0]?.child.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('preserves app child TTY color detection in the Bun dev runner when pretty mode requests it', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(join(workspaceDirectory, 'src', 'main.ts'), '');
    const children: Array<{ args: string[]; child: ChildProcess; command: string }> = [];

    const runPromise = runNodeRestartRunner({
      env: { FLUO_DEV_PRETTY_TTY_COLOR: '1' },
      projectDirectory: workspaceDirectory,
      runtime: 'bun',
      signalTarget: createSignalTarget().target,
      spawnChild: (command, args) => {
        const child = createMockChild();
        children.push({ args, child, command });
        return child;
      },
      watchTarget: () => ({ close() {} }) as never,
    });

    expect(children[0]?.command).toBe('bun');
    expect(children[0]?.args[0]).toBe('--preload');
    expect(children[0]?.args[1]?.endsWith('preserve-color-tty.js')).toBe(true);
    expect(children[0]?.args.slice(2)).toEqual(['src/main.ts']);

    children[0]?.child.emit('close', 0);
    await expect(runPromise).resolves.toBe(0);
  });

  it('preserves app child TTY color detection in runtime-native Bun dev runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { dev: 'fluo dev' } },
        null,
        2,
      ),
    );
    const spawned: Array<{
      args: string[];
      command: string;
      forceColor?: string;
      prettyTtyColor?: string;
      stdio: string;
    }> = [];

    const exitCode = await runCli(['dev'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command, args, options) => {
        spawned.push({
          args,
          command,
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe('bun');
    expect(spawned[0]?.stdio).toBe('pipe');
    expect(spawned[0]?.forceColor).toBe('1');
    expect(spawned[0]?.prettyTtyColor).toBe('1');
    expect(spawned[0]?.args[0]).toBe('--preload');
    expect(spawned[0]?.args[1]?.endsWith('preserve-color-tty.js')).toBe(true);
    expect(spawned[0]?.args.slice(2)).toEqual(['--watch', 'src/main.ts']);
  });

  it('passes forced color environment through runtime-native Workers dev runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        {
          dependencies: { '@fluojs/platform-cloudflare-workers': '^1.0.0' },
          name: 'test-app',
          scripts: { dev: 'fluo dev' },
        },
        null,
        2,
      ),
    );
    const spawned: Array<{
      args: string[];
      command: string;
      forceColor?: string;
      prettyTtyColor?: string;
      stdio: string;
    }> = [];

    const exitCode = await runCli(['dev'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command, args, options) => {
        spawned.push({
          args,
          command,
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([
      {
        args: ['dev', '--show-interactive-dev-session=false'],
        command: 'wrangler',
        forceColor: '1',
        prettyTtyColor: '1',
        stdio: 'pipe',
      },
    ]);
  });

  it('prefixes multiline child output in explicit non-verbose pretty reporter runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        options.stdout?.write('first line\nsecond');
        options.stdout?.write(' line\n');
        options.stderr?.write('error line\n');
        return 9;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    const stdoutOutput = stdoutBuffer.join('');
    const stderrOutput = stderrBuffer.join('');

    expect(exitCode).toBe(9);
    expect(stdoutOutput).toContain('app │ first line\napp │ second line\n');
    expect(stderrOutput).toContain('app │ error line\n');
    expect(stderrOutput).not.toContain('[fluo] child stdout before failure:');
    expect(stderrOutput).toContain('[fluo] dev lifecycle failed with exit code 9');
  });

  it('separates lifecycle status from app output that has no trailing newline', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        options.stdout?.write('ready');
        options.stderr?.write('warning');
        return 1;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    const stdoutOutput = stdoutBuffer.join('');
    const stderrOutput = stderrBuffer.join('');

    expect(exitCode).toBe(1);
    expect(stdoutOutput).toContain('app │ ready\n');
    expect(stderrOutput).toContain('app │ warning\n[fluo] dev lifecycle failed with exit code 1');
    expect(stdoutOutput).not.toContain('ready[fluo]');
    expect(stderrOutput).not.toContain('warning[fluo]');
  });

  it('drains default spawned child stdout before flushing pretty reporter failures', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const binDirectory = join(workspaceDirectory, 'node_modules', '.bin');
    mkdirSync(binDirectory, { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );

    const nodeBin = join(binDirectory, 'node');
    writeFileSync(
      nodeBin,
      `#!/bin/sh
printf 'default spawn stdout before failure\n'
printf 'default spawn stderr before failure\n' >&2
exit 7
`,
    );
    chmodSync(nodeBin, 0o755);

    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--reporter', 'pretty'], {
      cwd: workspaceDirectory,
      env: { PATH: process.env.PATH },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { isTTY: true, write: (message) => stdoutBuffer.push(message) },
    });

    const stderrOutput = stderrBuffer.join('');

    expect(exitCode).toBe(7);
    expect(stdoutBuffer.join('')).toContain('[fluo] dev node lifecycle starting');
    expect(stdoutBuffer.join('')).toContain('app │ default spawn stdout before failure');
    expect(stderrOutput).toContain('app │ default spawn stderr before failure');
    expect(stderrOutput.indexOf('app │ default spawn stderr before failure')).toBeLessThan(
      stderrOutput.indexOf('[fluo] dev lifecycle failed with exit code 7'),
    );
  });

  it('keeps app-only output by default and raw stream output for explicit verbose dev runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const modes: string[] = [];

    await runCli(['dev'], {
      ci: true,
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        modes.push(options.stdio);
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    await runCli(['dev', '--verbose'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        modes.push(options.stdio);
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(modes).toEqual(['pipe', 'inherit']);
  });

  it('supports a silent lifecycle reporter that preserves child stderr and failures', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'fluo build' } }, null, 2),
    );
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['build', '--reporter', 'silent'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        options.stdout?.write('child stdout\n');
        options.stderr?.write('child stderr\n');
        return 2;
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(2);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('[fluo] child stdout before failure:');
    expect(stderrBuffer.join('')).toContain('child stdout');
    expect(stderrBuffer.join('')).toContain('child stderr');
    expect(stderrBuffer.join('')).toContain('[fluo] build lifecycle failed with exit code 2');
  });

  it('returns a numeric exit code when lifecycle command spawning fails', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'fluo build' } }, null, 2),
    );
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['build'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async () => {
        throw new Error('spawn unavailable');
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('spawn unavailable');
  });

  it('runs the production lifecycle directly while preserving explicit NODE_ENV', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', packageManager: 'yarn@4.5.0', scripts: { start: 'fluo start' } }, null, 2),
    );
    const spawned: Array<{ args: string[]; command: string; cwd: string; nodeEnv?: string }> = [];

    const exitCode = await runCli(['start', '--', '--host', '0.0.0.0'], {
      cwd: workspaceDirectory,
      env: { NODE_ENV: 'staging' },
      spawnCommand: async (command, args, options) => {
        spawned.push({ args, command, cwd: options.cwd, nodeEnv: options.env.NODE_ENV });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([
      { args: ['dist/main.js', '--host', '0.0.0.0'], command: 'node', cwd: workspaceDirectory, nodeEnv: 'staging' },
    ]);
  });

  it('defaults production lifecycle NODE_ENV to production when unset', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { start: 'fluo start' } }, null, 2),
    );
    const spawned: Array<{ nodeEnv?: string }> = [];

    const exitCode = await runCli(['start'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, _args, options) => {
        spawned.push({ nodeEnv: options.env.NODE_ENV });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([{ nodeEnv: 'production' }]);
  });

  it('preserves TTY color detection for direct Node app lifecycle runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { start: 'fluo start' } }, null, 2),
    );
    const spawned: Array<{ args: string[]; forceColor?: string; prettyTtyColor?: string; stdio: string }> = [];

    const exitCode = await runCli(['start'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (_command, args, options) => {
        spawned.push({
          args,
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.stdio).toBe('pipe');
    expect(spawned[0]?.forceColor).toBe('1');
    expect(spawned[0]?.prettyTtyColor).toBe('1');
    expect(spawned[0]?.args[0]).toBe('--import');
    expect(spawned[0]?.args[1]?.endsWith('preserve-color-tty.js')).toBe(true);
    expect(spawned[0]?.args.slice(2)).toEqual(['dist/main.js']);
  });

  it('preserves TTY color detection for direct Bun app lifecycle runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { start: 'fluo start' } },
        null,
        2,
      ),
    );
    const spawned: Array<{
      args: string[];
      command: string;
      forceColor?: string;
      prettyTtyColor?: string;
      stdio: string;
    }> = [];

    const exitCode = await runCli(['start'], {
      cwd: workspaceDirectory,
      env: {},
      spawnCommand: async (command, args, options) => {
        spawned.push({
          args,
          command,
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
          stdio: options.stdio,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe('bun');
    expect(spawned[0]?.stdio).toBe('pipe');
    expect(spawned[0]?.forceColor).toBe('1');
    expect(spawned[0]?.prettyTtyColor).toBe('1');
    expect(spawned[0]?.args[0]).toBe('--preload');
    expect(spawned[0]?.args[1]?.endsWith('preserve-color-tty.js')).toBe(true);
    expect(spawned[0]?.args.slice(2)).toEqual(['dist/main.js']);
  });

  it('does not force direct Node lifecycle colors when NO_COLOR is set', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { start: 'fluo start' } }, null, 2),
    );
    const spawned: Array<{ args: string[]; forceColor?: string; prettyTtyColor?: string }> = [];

    const exitCode = await runCli(['start'], {
      cwd: workspaceDirectory,
      env: { NO_COLOR: '1' },
      spawnCommand: async (_command, args, options) => {
        spawned.push({
          args,
          forceColor: options.env.FORCE_COLOR,
          prettyTtyColor: options.env.FLUO_DEV_PRETTY_TTY_COLOR,
        });
        return 0;
      },
      stderr: { isTTY: true, write: () => undefined },
      stdout: { isTTY: true, write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([{ args: ['dist/main.js'], forceColor: undefined, prettyTtyColor: undefined }]);
  });

  it('rejects package-manager overrides for direct lifecycle runners', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { dev: 'fluo dev' } }, null, 2),
    );
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['dev', '--dry-run', '--package-manager', 'npm'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('--package-manager does not affect fluo dev');
  });

  it('runs the Node build lifecycle directly with production env defaults', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', scripts: { build: 'fluo build' } }, null, 2),
    );
    const spawned: Array<{ args: string[]; command: string; cwd: string; nodeEnv?: string; path?: string }> = [];

    const exitCode = await runCli(['build'], {
      cwd: workspaceDirectory,
      env: { PATH: '/usr/bin' },
      spawnCommand: async (command, args, options) => {
        spawned.push({ args, command, cwd: options.cwd, nodeEnv: options.env.NODE_ENV, path: options.env.PATH });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([
      {
        args: ['build'],
        command: 'vite',
        cwd: workspaceDirectory,
        nodeEnv: 'production',
        path: `${join(workspaceDirectory, 'node_modules', '.bin')}${delimiter}/usr/bin`,
      },
      {
        args: ['-p', 'tsconfig.build.json'],
        command: 'tsc',
        cwd: workspaceDirectory,
        nodeEnv: 'production',
        path: `${join(workspaceDirectory, 'node_modules', '.bin')}${delimiter}/usr/bin`,
      },
    ]);
  });

  it('runs Cloudflare Workers start as a remote preview without deploying', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        {
          dependencies: { '@fluojs/platform-cloudflare-workers': '^1.0.0' },
          name: 'test-app',
          scripts: { start: 'fluo start' },
        },
        null,
        2,
      ),
    );
    const spawned: Array<{ args: string[]; command: string; nodeEnv?: string; path?: string }> = [];

    const exitCode = await runCli(['start', '--', '--port', '8787'], {
      cwd: workspaceDirectory,
      env: { PATH: '/usr/bin' },
      spawnCommand: async (command, args, options) => {
        spawned.push({ args, command, nodeEnv: options.env.NODE_ENV, path: options.env.PATH });
        return 0;
      },
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(spawned).toEqual([
      {
        args: ['dev', '--remote', '--show-interactive-dev-session=false', '--port', '8787'],
        command: 'wrangler',
        nodeEnv: 'production',
        path: `${join(workspaceDirectory, 'node_modules', '.bin')}${delimiter}/usr/bin`,
      },
    ]);
  });

  it('prints runtime-specific build lifecycle dry-runs', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify(
        { dependencies: { '@fluojs/platform-bun': '^1.0.0' }, name: 'test-app', scripts: { build: 'fluo build' } },
        null,
        2,
      ),
    );
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['build', '--dry-run', '--', '--minify'], {
      cwd: workspaceDirectory,
      env: {},
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: bun build ./src/main.ts --outdir ./dist --target bun --minify');
    expect(stdoutBuffer.join('')).toContain('NODE_ENV: production');
  });

  it('prints add dry-runs with normalized fluo package names', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(
      ['add', 'studio', '@fluojs/testing', '--dev', '--dry-run', '--package-manager', 'pnpm'],
      {
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: pnpm add -D @fluojs/studio @fluojs/testing');
  });

  it('detects the add package manager from project lockfiles before user-agent fallback', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );
    writeFileSync(join(workspaceDirectory, 'yarn.lock'), '');
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['add', 'testing', '--dry-run'], {
      cwd: workspaceDirectory,
      env: { npm_config_user_agent: 'npm/10.8.0 node/v20.0.0 darwin arm64' },
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Would run: yarn add @fluojs/testing');
  });

  it('prints upgrade guidance with the latest CLI dist-tag', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['upgrade'], {
      fetchDistTags: async () => ({ latest: '1.0.0-beta.9' }),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Latest CLI: 1.0.0-beta.9');
    expect(stdoutBuffer.join('')).toContain('fluo migrate <path> --json');
  });

  it('prints `new` usage for `new --help`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo new|create [project-name] [options]');
    expect(stdoutBuffer.join('')).toMatch(/\| Option\s+\| Aliases \| Description\s+\|/);
    expect(stdoutBuffer.join('')).toContain('--shape <application|microservice|mixed>');
    expect(stdoutBuffer.join('')).toContain('--starter <standard|react-vite-ssr>');
    expect(stdoutBuffer.join('')).toContain('--transport <http|tcp|redis-streams|nats|kafka|rabbitmq|mqtt|grpc>');
    expect(stdoutBuffer.join('')).toContain('--runtime <node|bun|cloudflare-workers>');
    expect(stdoutBuffer.join('')).toContain('--platform <fastify|express|nodejs|bun|cloudflare-workers|none>');
    expect(stdoutBuffer.join('')).toContain('--tooling <standard>');
    expect(stdoutBuffer.join('')).toContain('--topology <single-package>');
    expect(stdoutBuffer.join('')).toContain('--package-manager <pnpm|npm|yarn|bun>');
    expect(stdoutBuffer.join('')).toContain('--install');
    expect(stdoutBuffer.join('')).toContain('--no-install');
    expect(stdoutBuffer.join('')).toContain('--git');
    expect(stdoutBuffer.join('')).toContain('--no-git');
    expect(stdoutBuffer.join('')).not.toContain('Schematics');
    expect(stdoutBuffer.join('')).toContain('Next steps:');
    expect(stdoutBuffer.join('')).toContain('cd <app-name>');
    expect(stdoutBuffer.join('')).toContain('pnpm dev');
    expect(stdoutBuffer.join('')).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/quick-start.md',
    );
  });

  it('prints `new` usage for `create --help`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['create', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo new|create [project-name] [options]');
  });

  it('prints generate usage for `help g`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['help', 'g'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo generate|g <kind> <name> [options]');
    expect(stdoutBuffer.join('')).toMatch(/\| Schematic\s+\| Aliases\s+\| Wiring\s+\| Description\s+\|/);
    const rows = stdoutBuffer
      .join('')
      .split('\n')
      .filter((line) => /^\|\s*[a-z][a-z0-9-]*\s*\|/u.test(line))
      .map((line) =>
        line
          .split('|')
          .slice(1, 4)
          .map((cell) => cell.trim()),
      );
    expect(rows).toEqual(
      expectedGenerators.map((entry) => [entry.kind, entry.aliases.join(', ') || '-', entry.wiring]),
    );

    for (const entry of generatorManifest) {
      expect(stdoutBuffer.join('')).toContain(entry.schematic);
      expect(stdoutBuffer.join('')).toContain(entry.aliases.join(', '));
      expect(stdoutBuffer.join('')).toContain(entry.description);
    }

    expect(stdoutBuffer.join('')).toContain('| Option                    | Aliases | Description');
    expect(stdoutBuffer.join('')).toContain('--dry-run');
    expect(stdoutBuffer.join('')).toContain('Collections');
    expect(stdoutBuffer.join('')).toContain('@fluojs/cli/builtin (built-in)');
    expect(stdoutBuffer.join('')).toContain('External or app-local generator collections are intentionally deferred');
    expect(stdoutBuffer.join('')).not.toContain('Usage: fluo new|create');
    expect(stdoutBuffer.join('')).toContain('Next steps:');
    expect(stdoutBuffer.join('')).toContain("Run 'pnpm typecheck'");
    expect(stdoutBuffer.join('')).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/generator-workflow.md',
    );
  });

  it('prints inspect usage for `help inspect`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['help', 'inspect'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo inspect <module-path> [options]');
    expect(stdoutBuffer.join('')).toContain('--mermaid');
    expect(stdoutBuffer.join('')).toContain('@fluojs/studio');
    expect(stdoutBuffer.join('')).toContain('--timing');
    expect(stdoutBuffer.join('')).toContain('--report');
    expect(stdoutBuffer.join('')).toContain('--output <path>');
    expect(stdoutBuffer.join('')).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/quick-start.md',
    );
  });

  it('prints typegen usage for `help typegen`', async () => {
    // Given
    const stdoutBuffer: string[] = [];

    // When
    const exitCode = await runCli(['help', 'typegen'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    // Then
    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo typegen <module-path> --output <path> [options]');
    expect(stdoutBuffer.join('')).toContain('--export <name>');
  });

  it('dispatches incomplete typegen invocations to the typegen command', async () => {
    // Given
    const stderrBuffer: string[] = [];

    // When
    const exitCode = await runCli(['typegen'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
      updateCheck: false,
    });

    // Then
    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Usage: fluo typegen');
  });

  it('emits platform snapshot JSON and closes the inspect context exactly once on success', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-inspect-lifecycle-'));
    createdDirectories.push(workspaceDirectory);
    const lifecycleLogPath = join(workspaceDirectory, 'close.log');
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const lifecycleFixture = (await import(pathToFileURL(inspectFixtureModulePath).href)) as {
      configureInspectLifecycleLogPath(logPath: string): void;
      resetInspectLifecycleLogPath(): void;
    };
    lifecycleFixture.configureInspectLifecycleLogPath(lifecycleLogPath);
    let exitCode: number;

    try {
      exitCode = await runCli(['inspect', inspectFixtureModulePath], {
        cwd: process.cwd(),
        loadRuntimeInspectionModule,
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: (message) => stdoutBuffer.push(message) },
        updateCheck: false,
      });
    } finally {
      lifecycleFixture.resetInspectLifecycleLogPath();
    }

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      components: unknown[];
      diagnostics: unknown[];
      generatedAt: string;
      health: {
        status: string;
      };
      readiness: {
        status: string;
      };
    };

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).not.toBe('');
    expect(payload.generatedAt).toEqual(expect.any(String));
    expect(payload.components).toEqual([]);
    expect(payload.diagnostics).toEqual([]);
    expect(payload.readiness.status).toBe('ready');
    expect(payload.health.status).toBe('healthy');
    expect(readFileSync(lifecycleLogPath, 'utf8')).toBe('close\n');
  });

  it('resolves inspect runtime only from the inspected project dependency tree', async () => {
    const projectDirectory = mkdtempSync(join(tmpdir(), 'fluo-inspect-project-runtime-'));
    createdDirectories.push(projectDirectory);
    const runtimeDirectory = join(projectDirectory, 'node_modules', '@fluojs', 'runtime');
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    mkdirSync(runtimeDirectory, { recursive: true });
    writeFileSync(
      join(projectDirectory, 'package.json'),
      JSON.stringify({ name: 'inspected-project', type: 'module' }),
    );
    writeFileSync(
      join(runtimeDirectory, 'package.json'),
      JSON.stringify({
        exports: { '.': { default: './index.mjs', import: './index.mjs' } },
        name: '@fluojs/runtime',
        type: 'module',
      }),
    );
    writeFileSync(
      join(runtimeDirectory, 'index.mjs'),
      [
        "export const PLATFORM_SHELL = Symbol.for('project-runtime-platform-shell');",
        'export const FluoFactory = {',
        '  async create() {',
        '    return {',
        '      async close() {},',
        '      dispatcher: { describeRoutes: () => [] },',
        '      async get() {',
        "        return { snapshot: async () => ({ components: [], diagnostics: [], generatedAt: 'project-runtime', health: { status: 'healthy' }, readiness: { status: 'ready' }, runtimeSource: 'project-local' }) };",
        '      },',
        '    };',
        '  },',
        '};',
        'export const createRuntimeInspectionSnapshot = (snapshot) => snapshot;',
        '',
      ].join('\n'),
    );

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--json'], {
      cwd: projectDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      updateCheck: false,
    });

    expect(exitCode, stderrBuffer.join('')).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(JSON.parse(stdoutBuffer.join(''))).toMatchObject({ runtimeSource: 'project-local' });
  });

  it('loads TypeScript source modules for inspect without narrowing native JavaScript module support', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const exitCode = await runCli(
      ['inspect', inspectTypeScriptFixtureModulePath, '--export', 'AdminModule', '--json'],
      {
        cwd: process.cwd(),
        loadRuntimeInspectionModule,
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    expectCliCommandSuccess(exitCode, stdoutBuffer, stderrBuffer);

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      components: unknown[];
      diagnostics: unknown[];
      health: { status: string };
      readiness: { status: string };
    };

    expect(stderrBuffer.join('')).not.toBe('');
    expect(payload.components).toEqual([]);
    expect(payload.diagnostics).toEqual([]);
    expect(payload.readiness.status).toBe('ready');
    expect(payload.health.status).toBe('healthy');
  });

  it('emits bootstrap-resolved React page markers in inspect JSON route output', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectReactFixtureModulePath, '--json'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expectCliCommandSuccess(exitCode, stdoutBuffer, stderrBuffer);
    expect(stderrBuffer.join('')).not.toBe('');

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      routes: Array<{
        controller: string;
        handler: string;
        kind: string;
        method: string;
        params: string[];
        path: string;
      }>;
    };

    expect(payload.routes).toEqual([
      expect.objectContaining({
        controller: 'ProductRouter',
        handler: 'show',
        kind: 'react-page',
        method: 'GET',
        params: ['productId'],
        path: '/products/:productId',
      }),
    ]);
  });

  it('executes the JSON artifact fallback with a module fixture without stdout payloads', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const outputPath = join(workspaceDirectory, 'artifacts', 'snapshot.json');

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--json', '--output', outputPath], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const payload = JSON.parse(readFileSync(outputPath, 'utf8')) as {
      components: unknown[];
      diagnostics: unknown[];
      generatedAt: string;
      health: { status: string };
      readiness: { status: string };
      routes: unknown[];
    };

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('[fluo] LOG [FluoFactory] Starting fluo application...');
    expect(payload.generatedAt).toEqual(expect.any(String));
    expect(payload.components).toEqual([]);
    expect(payload.diagnostics).toEqual([]);
    expect(payload.readiness.status).toBe('ready');
    expect(payload.health.status).toBe('healthy');
    expect(payload.routes).toEqual([]);
  });

  it('emits snapshot JSON with timing diagnostics when --json and --timing are combined', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--json', '--timing'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      snapshot: {
        diagnostics: unknown[];
        health: { status: string };
        readiness: { status: string };
      };
      timing: {
        phases: Array<{ name: string }>;
        totalMs: number;
        version: number;
      };
    };

    expect(exitCode).toBe(0);
    expect(payload.snapshot.diagnostics).toEqual([]);
    expect(payload.snapshot.readiness.status).toBe('ready');
    expect(payload.snapshot.health.status).toBe('healthy');
    expect(payload.timing.version).toBe(1);
    expect(payload.timing.totalMs).toBeGreaterThanOrEqual(0);
    expect(payload.timing.phases.some((phase) => phase.name === 'bootstrap_module')).toBe(true);
  });

  it('emits a CI-friendly inspect report with summary, snapshot, and timing', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--report'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const report = JSON.parse(stdoutBuffer.join('')) as {
      snapshot: { diagnostics: unknown[] };
      summary: {
        componentCount: number;
        diagnosticCount: number;
        errorCount: number;
        healthStatus: string;
        readinessStatus: string;
        timingTotalMs: number;
        warningCount: number;
      };
      timing: { totalMs: number; version: number };
      version: number;
    };

    expect(exitCode).toBe(0);
    expect(report.version).toBe(1);
    expect(report.summary).toEqual({
      componentCount: 0,
      diagnosticCount: 0,
      errorCount: 0,
      healthStatus: 'healthy',
      readinessStatus: 'ready',
      timingTotalMs: report.timing.totalMs,
      warningCount: 0,
    });
    expect(report.snapshot.diagnostics).toEqual([]);
    expect(report.timing.version).toBe(1);
    expect(report.timing.totalMs).toBeGreaterThanOrEqual(0);
    expect(parseStudioPayload(stdoutBuffer.join('')).payload.report).toEqual(report);
  });

  it('writes TypeScript inspect report artifacts to an explicit output path', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const outputPath = join(workspaceDirectory, 'artifacts', 'inspect-report.json');

    const exitCode = await runCli(['inspect', inspectTypeScriptFixtureModulePath, '--report', '--output', outputPath], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expectCliCommandSuccess(exitCode, stdoutBuffer, stderrBuffer);

    const report = JSON.parse(readFileSync(outputPath, 'utf8')) as {
      snapshot: { diagnostics: unknown[] };
      summary: { healthStatus: string; readinessStatus: string };
      version: number;
    };

    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).not.toBe('');
    expect(report.version).toBe(1);
    expect(report.snapshot.diagnostics).toEqual([]);
    expect(report.summary.readinessStatus).toBe('ready');
    expect(report.summary.healthStatus).toBe('healthy');
  });

  it.each(['direct path', 'symlink'] as const)(
    'rejects a %s output alias to the inspected application module',
    async (aliasKind) => {
      // Given
      const fixtureDirectory = mkdtempSync(join(dirname(inspectFixtureModulePath), 'inspect-output-alias-'));
      createdDirectories.push(fixtureDirectory);
      const modulePath = join(fixtureDirectory, 'app.module.mjs');
      const source = readFileSync(inspectFixtureModulePath, 'utf8');
      writeFileSync(modulePath, source, 'utf8');
      const outputPath = aliasKind === 'direct path' ? modulePath : join(fixtureDirectory, 'inspect-output.json');
      if (aliasKind === 'symlink') {
        symlinkSync(modulePath, outputPath);
      }
      const stdoutBuffer: string[] = [];
      const stderrBuffer: string[] = [];

      // When
      const exitCode = await runCli(['inspect', modulePath, '--output', outputPath], {
        cwd: process.cwd(),
        stderr: { write: (message) => stderrBuffer.push(message) },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      });

      // Then
      expect(exitCode).toBe(1);
      expect(stdoutBuffer).toEqual([]);
      expect(stderrBuffer).toHaveLength(1);
      expect(readFileSync(modulePath, 'utf8')).toBe(source);
      // The lazy `runCli` facade transforms the full CLI module graph on first use,
      // which exceeds the default per-test budget on a cold Vitest cache.
    },
    90000,
  );

  it('delegates inspect --mermaid output to Studio when resolvable', async () => {
    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => (snapshot) =>
        `graph TD\n  STUDIO["components: ${snapshot.components.length}"]`,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toBe('graph TD\n  STUDIO["components: 0"]\n');
  });

  it('writes inspect --mermaid output to explicit artifact paths', async () => {
    const outputDirectory = mkdtempSync(join(tmpdir(), 'fluo-inspect-'));
    createdDirectories.push(outputDirectory);
    const outputPath = join(outputDirectory, 'artifacts', 'graph.mmd');
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid', '--output', outputPath], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => (snapshot) =>
        `graph TD\n  STUDIO["components: ${snapshot.components.length}"]`,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expectCliCommandSuccess(exitCode, stdoutBuffer, stderrBuffer);
    expect(stdoutBuffer.join('')).toBe('');
    expect(readFileSync(outputPath, 'utf8')).toBe('graph TD\n  STUDIO["components: 0"]\n');
  });

  it('fails inspect --mermaid without prompting when Studio is missing in non-interactive mode', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid'], {
      ci: true,
      cwd: process.cwd(),
      interactive: false,
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => undefined,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdin: { isTTY: false },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Mermaid graph rendering is owned by @fluojs/studio');
    expect(stderrBuffer.join('')).toContain('not resolvable from this project');
    expect(stderrBuffer.join('')).toContain('pnpm add -D @fluojs/studio');
  });

  it('fails inspect --mermaid without installing when Studio installation is declined', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const promptMessages: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid'], {
      ci: true,
      cwd: process.cwd(),
      interactive: true,
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => undefined,
      prompt: {
        confirm: async (message) => {
          promptMessages.push(message);
          return false;
        },
        select: async () => {
          throw new Error('inspect should not request select prompts');
        },
        text: async () => {
          throw new Error('inspect should not request text prompts');
        },
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdin: { isTTY: true },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(promptMessages).toEqual(['Install @fluojs/studio before rendering Mermaid output?']);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Installation declined; no package-manager command was run.');
  });

  it('fails inspect --mermaid without installing when Studio installation is approved', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const promptMessages: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid'], {
      ci: true,
      cwd: process.cwd(),
      interactive: true,
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => undefined,
      prompt: {
        confirm: async (message) => {
          promptMessages.push(message);
          return true;
        },
        select: async () => {
          throw new Error('inspect should not request select prompts');
        },
        text: async () => {
          throw new Error('inspect should not request text prompts');
        },
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdin: { isTTY: true },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(promptMessages).toEqual(['Install @fluojs/studio before rendering Mermaid output?']);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).toContain('Automatic installation is not run by fluo inspect.');
    expect(stderrBuffer.join('')).toContain('Install @fluojs/studio explicitly, then rerun the command.');
  });

  it('returns success for cancelled inspect prompts without terminating the host process', async () => {
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid'], {
      cwd: process.cwd(),
      interactive: true,
      loadRuntimeInspectionModule,
      loadStudioMermaidRenderer: async () => undefined,
      prompt: {
        confirm: async () => {
          throw new CliPromptCancelledError();
        },
        select: async () => {
          throw new Error('inspect should not request select prompts');
        },
        text: async () => {
          throw new Error('inspect should not request text prompts');
        },
      },
      stderr: { write: () => undefined },
      stdin: { isTTY: true },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
  });

  it('returns success for cancelled new prompts through the public embedding sentinel', async () => {
    const stderrBuffer: string[] = [];
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['new'], {
      interactive: true,
      prompt: {
        confirm: async () => {
          throw new Error('fluo new should stop at the cancelled project name prompt');
        },
        select: async () => {
          throw new Error('fluo new should stop at the cancelled project name prompt');
        },
        text: async () => {
          throw new CliPromptCancelledError();
        },
      },
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdin: { isTTY: true },
      stdout: { write: (message) => stdoutBuffer.push(message) },
      updateCheck: false,
    });

    expect(exitCode).toBe(0);
    expect(stderrBuffer.join('')).toBe('');
    expect(stdoutBuffer.join('')).toBe('');
  });

  it('defaults inspect --timing to JSON snapshot output with timing diagnostics', async () => {
    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--timing'], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const payload = JSON.parse(stdoutBuffer.join('')) as {
      snapshot: {
        diagnostics: unknown[];
        health: { status: string };
        readiness: { status: string };
      };
      timing: {
        phases: Array<{ durationMs: number; name: string }>;
        totalMs: number;
        version: number;
      };
    };

    expect(exitCode).toBe(0);
    expect(payload.snapshot.diagnostics).toEqual([]);
    expect(payload.snapshot.readiness.status).toBe('ready');
    expect(payload.snapshot.health.status).toBe('healthy');
    expect(payload.timing.version).toBe(1);
    expect(payload.timing.totalMs).toBeGreaterThanOrEqual(0);
    expect(payload.timing.phases.some((phase) => phase.name === 'bootstrap_module')).toBe(true);
  });

  it('writes inspect --timing JSON envelope artifacts to an explicit output path', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];
    const outputPath = join(workspaceDirectory, 'artifacts', 'inspect-with-timing.json');

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--timing', '--output', outputPath], {
      cwd: process.cwd(),
      loadRuntimeInspectionModule,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const payload = JSON.parse(readFileSync(outputPath, 'utf8')) as {
      snapshot: { diagnostics: unknown[]; health: { status: string }; readiness: { status: string } };
      timing: { phases: Array<{ name: string }>; totalMs: number; version: number };
    };

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).not.toBe('');
    expect(payload.snapshot.diagnostics).toEqual([]);
    expect(payload.snapshot.readiness.status).toBe('ready');
    expect(payload.snapshot.health.status).toBe('healthy');
    expect(payload.timing.version).toBe(1);
    expect(payload.timing.totalMs).toBeGreaterThanOrEqual(0);
    expect(payload.timing.phases.some((phase) => phase.name === 'bootstrap_module')).toBe(true);
  });

  it('rejects --format json when another primary inspect mode is selected', async () => {
    const stdoutBuffer: string[] = [];
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--format', 'json', '--mermaid'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(1);
    expect(stdoutBuffer.join('')).toBe('');
    expect(stderrBuffer.join('')).not.toBe('');
  });

  it('rejects Mermaid timing because graph rendering stays Studio-owned', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['inspect', inspectFixtureModulePath, '--mermaid', '--timing'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Mermaid rendering remains delegated to @fluojs/studio');
  });

  it('prints generate usage for `generate --help`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['generate', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo generate|g <kind> <name> [options]');

    for (const entry of generatorManifest) {
      expect(stdoutBuffer.join('')).toContain(entry.schematic);
    }
  });

  it('places generated files under a domain subdirectory and auto-creates the module', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'service', 'Post'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('posts/post.service.ts');
    expect(stdoutBuffer.join('')).toContain('posts/post.module.ts');

    const moduleContent = readFileSync(join(workspaceDirectory, 'src', 'posts', 'post.module.ts'), 'utf8');
    expect(moduleContent).toContain('PostService');
    expect(moduleContent).toContain('post.service');
  });

  it('accepts `repo` as the repository generator kind', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'repo', 'User'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.repo.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.module.ts'))).toBe(true);
  });

  it('accepts `repository` as the repository schematic name', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'repository', 'User'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.repo.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.module.ts'))).toBe(true);
  });

  it('generates a complete resource slice', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'resource', 'User'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.module.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.controller.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.service.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.repo.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.response.dto.ts'))).toBe(true);
    expect(readFileSync(join(workspaceDirectory, 'src', 'users', 'user.module.ts'), 'utf8')).toContain(
      'providers: [UserRepo, UserService]',
    );
    expect(stdoutBuffer.join('')).toContain('Wiring: files only');
  });

  it('generates module slice, resource slice, and app e2e tests when requested', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const moduleExitCode = await runCli(['g', 'module', 'Billing', '--with-slice-test'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });
    const resourceExitCode = await runCli(['g', 'resource', 'User', '--with-slice-test'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });
    const e2eExitCode = await runCli(['g', 'e2e', 'Users'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(moduleExitCode).toBe(0);
    expect(resourceExitCode).toBe(0);
    expect(e2eExitCode).toBe(0);
    expect(readFileSync(join(workspaceDirectory, 'src', 'billings', 'billing.slice.test.ts'), 'utf8')).toContain(
      'Test.createTestingModule({ rootModule: BillingModule })',
    );
    expect(readFileSync(join(workspaceDirectory, 'src', 'users', 'user.slice.test.ts'), 'utf8')).toContain(
      'overrideProvider(UserRepo)',
    );
    expect(readFileSync(join(workspaceDirectory, 'src', 'users', 'user.slice.test.ts'), 'utf8')).toContain(
      '.useValue({',
    );
    expect(readFileSync(join(workspaceDirectory, 'test', 'users.e2e.test.ts'), 'utf8')).toContain(
      "import { AppModule } from '../src/app';",
    );
  });

  it('prints a resource dry-run plan without writing files', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['generate', 'resource', 'User', '--dry-run'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');
    expect(exitCode).toBe(0);
    expect(output).toContain('Dry run: no files were written.');
    expect(output).toContain('src/users/user.module.ts');
    expect(output).toContain('src/users/user.controller.ts');
    expect(output).toContain('src/users/user.service.ts');
    expect(output).toContain('src/users/user.repo.ts');
    expect(output).toContain('src/users/create-user.request.dto.ts');
    expect(output).toContain('src/users/user.response.dto.ts');
    expect(output).toContain('Wiring: files only');
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.module.ts'))).toBe(false);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.controller.ts'))).toBe(false);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.service.ts'))).toBe(false);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.repo.ts'))).toBe(false);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(false);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'user.response.dto.ts'))).toBe(false);
  });

  it('accepts `request-dto` as a request DTO schematic with an explicit feature target', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'request-dto', 'users', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'create-users', 'create-user.request.dto.ts'))).toBe(false);
  });

  it('supports the canonical generate request-dto command with an explicit feature target', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['generate', 'request-dto', 'users', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(true);
  });

  it('normalizes PascalCase request DTO feature targets to plural slice directories', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'req', 'User', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'user', 'create-user.request.dto.ts'))).toBe(false);
  });

  it('keeps the legacy one-name request DTO form as a compatibility path', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'request-dto', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'create-users', 'create-user.request.dto.ts'))).toBe(true);
  });

  it('accepts `response-dto` as a response DTO schematic', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'response-dto', 'UserProfile'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'user-profiles', 'user-profile.response.dto.ts'))).toBe(true);
  });

  it('accepts `co` as a controller alias', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'co', 'Order'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'orders', 'order.controller.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'orders', 'order.module.ts'))).toBe(true);
  });

  it('accepts `mo` as a module alias', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'mo', 'Health'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'healths', 'health.module.ts'))).toBe(true);
  });

  it('accepts `s` as a service alias', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 's', 'Post'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'posts', 'post.service.ts'))).toBe(true);
    expect(existsSync(join(workspaceDirectory, 'src', 'posts', 'post.module.ts'))).toBe(true);
  });

  it('registers controller into existing module when present', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const domainDir = join(workspaceDirectory, 'src', 'orders');
    mkdirSync(domainDir, { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );
    writeFileSync(
      join(domainDir, 'order.module.ts'),
      `import { Module } from '@fluojs/core';\n\n@Module({\n  controllers: [],\n  providers: [],\n})\nclass OrderModule {}\n\nexport { OrderModule };\n`,
    );

    const exitCode = await runCli(['g', 'controller', 'Order'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    const moduleContent = readFileSync(join(domainDir, 'order.module.ts'), 'utf8');
    expect(moduleContent).toContain('OrderController');
    expect(moduleContent).toContain('order.controller');
  });

  it('creates a new starter project scaffold through the CLI while keeping scaffold contract assertions', async () => {
    const targetDirectory = mkdtempSync(join(tmpdir(), 'fluo-new-'));
    createdDirectories.push(targetDirectory);
    const stdoutBuffer: string[] = [];

    const projectDirectory = join(targetDirectory, 'starter-app');

    const exitCode = await runCli(['new', 'starter-app', '--package-manager', 'pnpm'], {
      cwd: targetDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const packageJson = JSON.parse(readFileSync(join(projectDirectory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const readmeContent = readFileSync(join(projectDirectory, 'README.md'), 'utf8');
    const mainContent = readFileSync(join(projectDirectory, 'src', 'main.ts'), 'utf8');
    const appTestContent = readFileSync(join(projectDirectory, 'src', 'app.test.ts'), 'utf8');
    const appE2eTestContent = readFileSync(join(projectDirectory, 'test', 'app.e2e.test.ts'), 'utf8');

    expect(exitCode).toBe(0);
    expect(readFileSync(join(projectDirectory, 'package.json'), 'utf8')).toContain('@fluojs/runtime');
    expect(readFileSync(join(projectDirectory, 'package.json'), 'utf8')).toContain('@fluojs/platform-fastify');
    expect(readFileSync(join(projectDirectory, 'package.json'), 'utf8')).not.toContain('@fluojs/prisma');
    expect(readFileSync(join(projectDirectory, 'package.json'), 'utf8')).not.toContain('@fluojs/drizzle');
    expect(packageJson.scripts?.typecheck).toBeDefined();
    expect(packageJson.scripts?.build).toBeDefined();
    expect(packageJson.scripts?.test).toBeDefined();
    expect(packageJson.scripts?.['test:cov']).toBe('fluo test --coverage');
    expect(packageJson.scripts?.['test:e2e']).toBe('vitest run test/**/*.e2e.test.ts');
    expect(packageJson.scripts?.['test:watch']).toBe('fluo test --watch');
    expect(readFileSync(join(projectDirectory, '.gitignore'), 'utf8')).toContain('.env');
    expect(readFileSync(join(projectDirectory, '.env'), 'utf8')).toContain('PORT=3000');
    expect(stdoutBuffer.join('')).toContain('Skipping dependency installation.');
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.repo.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.repo.test.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.service.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.service.test.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.response.dto.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.controller.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.controller.test.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'greeting', 'greeting.slice.test.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'src', 'app.test.ts'))).toBe(true);
    expect(existsSync(join(projectDirectory, 'test', 'app.e2e.test.ts'))).toBe(true);
    expect(readmeContent).toContain('FluoFactory.create');
    expect(readmeContent).toContain(
      'Default baseline: when you omit `--platform`, `fluo new` still generates the Node.js + Fastify HTTP starter by default',
    );
    expect(readmeContent).toContain(
      'Broader runtime/adapter package coverage is documented in the fluo docs and package READMEs; this generated starter intentionally describes only the wired starter path above',
    );
    expect(packageJson.dependencies).toHaveProperty('@fluojs/platform-nodejs');
    expect(mainContent).toContain("from '@fluojs/platform-nodejs'");
    expect(readmeContent).not.toContain('runFastifyApplication');
    expect(readmeContent).toContain('runtime module entrypoints use governed canonical names');
    expect(mainContent).toContain("from '@fluojs/platform-fastify'");
    expect(mainContent).toContain('FluoFactory.create(AppModule, {');
    expect(mainContent).toContain('adapter: FastifyHttpApplicationAdapter.create({ port })');
    expect(mainContent).toContain('shutdownRegistration: createNodeShutdownSignalRegistration()');
    expect(mainContent).toContain('await app.listen();');
    expect(appTestContent).toContain("createRequest('/health')");
    expect(appTestContent).toContain("createRequest('/ready')");
    expect(appTestContent).toContain("createRequest('/greeting/')");
    expect(appE2eTestContent).toContain("app.request('GET', '/health').send()");
    expect(appE2eTestContent).toContain("app.request('GET', '/ready').send()");
    expect(appE2eTestContent).toContain("app.request('GET', '/greeting/').send()");
  }, 90000);

  it('keeps the local sandbox outside the repo workspace', () => {
    const repoRoot = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
    const scriptPath = join(repoRoot, 'packages', 'cli', 'scripts', 'local-test-env.mjs');
    const fallbackTmpRoot = mkdtempSync(join(tmpdir(), 'fluo-cli-sandbox-test-'));
    createdDirectories.push(fallbackTmpRoot);
    const fallbackRoot = join(fallbackTmpRoot, 'fluo-cli-sandbox');
    const internalOverrideRoot = join(repoRoot, '.sandbox-internal-test');
    const externalOverrideRoot = join(tmpdir(), `fluo-cli-external-${process.pid}`);
    const fallbackProjectName = `workspace-fallback-${process.pid}`;
    const externalProjectName = `workspace-external-${process.pid}`;

    const fallbackResult = spawnSync('node', [scriptPath, 'clean', fallbackProjectName], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        FLUO_CLI_SANDBOX_ROOT: internalOverrideRoot,
        TMPDIR: fallbackTmpRoot,
      },
      stdio: 'pipe',
    });

    expect(fallbackResult.status).toBe(0);
    expect(fallbackResult.stdout).toContain(`Ignoring FLUO_CLI_SANDBOX_ROOT=${internalOverrideRoot}`);
    expect(fallbackResult.stdout).toContain(`Using sandbox root ${fallbackRoot}`);
    expect(fallbackResult.stdout).toContain(`Removed ${fallbackRoot}`);

    const preservedResult = spawnSync('node', [scriptPath, 'clean', externalProjectName], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        FLUO_CLI_SANDBOX_ROOT: externalOverrideRoot,
      },
      stdio: 'pipe',
    });

    expect(preservedResult.status).toBe(0);
    expect(preservedResult.stdout).not.toContain('Ignoring FLUO_CLI_SANDBOX_ROOT=');
    expect(preservedResult.stdout).toContain(`Using sandbox root ${externalOverrideRoot}`);
    expect(preservedResult.stdout).toContain(`Removed ${externalOverrideRoot}`);
  });

  it('top-level help descriptions use canonical vocabulary', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Scaffold a new fluo application');
    expect(output).toContain('Generate a schematic');
    expect(output).toContain('Inspect runtime platform snapshot/diagnostics');
    expect(output).toContain('dry-run by default');
    expect(output).toContain('Print the installed fluo CLI version');
    expect(output).toContain('Show top-level or command-specific help');
  });

  it('top-level --help flag produces the same output as `help`', async () => {
    const helpBuffer: string[] = [];
    const flagBuffer: string[] = [];

    await runCli(['help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => helpBuffer.push(message) },
    });

    await runCli(['--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => flagBuffer.push(message) },
    });

    expect(flagBuffer.join('')).toBe(helpBuffer.join(''));
  });

  it('inspect usage describes platform snapshot and timing diagnostics consistently', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['inspect', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('platform snapshot');
    expect(output).toContain('diagnostics');
    expect(output).toContain('timing');
    expect(output).toContain('--format <json>');
  });

  it('generate schematics help uses canonical provider/module registration vocabulary', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['generate', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('provider in the module');
    expect(output).toContain('persistence-agnostic');
    expect(output).toContain('route-level data binding');
    expect(output).toContain('Next steps:');
    expect(output).toContain("Run 'pnpm typecheck'");
  });

  it('returns a non-zero exit code for invalid commands', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['resource', 'repo', 'User'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Usage: fluo <command> [options]');
  });

  it('rejects unknown options for `new` before scaffolding side effects', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--unknown-flag'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Unknown option for new command: --unknown-flag');
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it('rejects `new --package-manager` when the value is missing', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--package-manager'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Expected --package-manager to have a value.');
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it('rejects unsupported package-manager values for `new`', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['new', 'starter-app', '--package-manager', 'berry'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain(
      'Invalid --package-manager value "berry". Use one of: pnpm, npm, yarn, bun.',
    );
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it.each([
    ['pnpm', 'pnpm/10.8.2 npm/? node/v24.11.0', 'pnpm@10.8.2'],
    ['bun', 'bun/1.3.8', 'bun@1.3.8'],
    ['yarn', 'yarn/4.5.0 npm/?', 'yarn@4.5.0'],
    ['npm', 'npm/11.0.0', undefined],
    ['pnpm', undefined, undefined],
    ['yarn', 'pnpm/10.8.2 yarn/4.5.0', undefined],
    ['bun', 'bun/1.2', undefined],
    ['pnpm', 'pnpm/10.04.1', undefined],
    ['pnpm', 'pnpm/10.4.1-rc.0', undefined],
    ['pnpm', 'pnpm/10.4.1\nother', undefined],
    ['yarn', 'yarn/4.5.0+sha512.fake', undefined],
  ] as const)('records only a matching manager version for %s with %s', async (manager, agent, expected) => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(cwd);
    const exitCode = await runCli(['new', 'starter-app', '--package-manager', manager, '--no-install', '--no-git'], {
      cwd,
      env: agent ? { npm_config_user_agent: agent } : {},
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    const manifest = JSON.parse(readFileSync(join(cwd, 'starter-app', 'package.json'), 'utf8'));
    expect(manifest.engines).toEqual({ node: '^24.11.0 || ^26.0.0' });
    if (expected) {
      expect(manifest.packageManager).toBe(expected);
    } else {
      expect(manifest).not.toHaveProperty('packageManager');
    }
  });

  it('uses the explicit user agent for a React starter even when the environment differs', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(cwd);
    const exitCode = await runCli(
      ['create', 'react-app', '--starter', 'react-vite-ssr', '--package-manager', 'pnpm', '--no-git'],
      {
        cwd,
        env: { npm_config_user_agent: 'pnpm/10.4.1' },
        userAgent: 'pnpm/10.9.0',
        skipInstall: true,
        stderr: { write: () => undefined },
        stdout: { write: () => undefined },
      },
    );
    expect(exitCode).toBe(0);
    expect(JSON.parse(readFileSync(join(cwd, 'react-app', 'package.json'), 'utf8')).packageManager).toBe('pnpm@10.9.0');
  });

  it('accepts bun as a supported package manager for `new`', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const exitCode = await runCli(['new', 'starter-app', '--package-manager', 'bun'], {
      cwd: workspaceDirectory,
      env: { npm_config_user_agent: 'bun/1.2.5' },
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(readFileSync(join(workspaceDirectory, 'starter-app', 'package.json'), 'utf8')).toContain(
      '"packageManager": "bun@1.2.5"',
    );
  });

  it('rejects traversal-style project names for `new` before scaffolding side effects', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['new', '../starter-app'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('must not contain path separators or traversal sequences');
    expect(existsSync(join(workspaceDirectory, 'starter-app'))).toBe(false);
  });

  it('rejects traversal-style project names provided through `--name`', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['new', '--name', 'bad\\app'], {
      cwd: workspaceDirectory,
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('must not contain path separators or traversal sequences');
    expect(existsSync(join(workspaceDirectory, 'bad\\app'))).toBe(false);
  });

  it('escapes generated TypeScript string literals for special project names', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const exitCode = await runCli(['new', "starter'app"], {
      cwd: workspaceDirectory,
      skipInstall: true,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(
      readFileSync(join(workspaceDirectory, "starter'app", 'src', 'greeting', 'greeting.repo.ts'), 'utf8'),
    ).toContain('project: "starter\'app"');
  });

  it('prints generate usage for an unknown schematic', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'unknown', 'User'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Usage: fluo generate|g <kind> <name> [options]');
    expect(stderrBuffer.join('')).toMatch(/\|\s*repository\s*\|\s*repo\s*\|/);
  });

  it('prints generate usage when the schematic name is missing', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'repository'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Usage: fluo generate|g <kind> <name> [options]');
    expect(stderrBuffer.join('')).toMatch(/\|\s*service\s*\|\s*s\s*\|/);
  });

  it('rejects malformed generate names that start with a hyphen', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', '-bad-name'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('names cannot start with "-"');
  });

  it('rejects duplicate --force flags', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', 'User', '--force', '--force'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Duplicate --force option.');
  });

  it('rejects duplicate --target-directory flags', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', 'User', '--target-directory', 'src', '--target-directory', 'lib'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Duplicate --target-directory option.');
  });

  it('rejects duplicate --dry-run flags', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', 'User', '--dry-run', '--dry-run'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Duplicate --dry-run option.');
  });

  it('rejects --target-directory values that look like options', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', 'User', '--target-directory', '--force'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Expected --target-directory to have a path value.');
  });

  it('rejects the removed --with-test flag', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'resource', 'User', '--with-test'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Unknown option: --with-test');
  });

  it('rejects --with-slice-test for generators without slice tests', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'service', 'User', '--with-slice-test'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('--with-slice-test is only supported for module and resource generation.');
  });

  it('rejects duplicate generated-test flags', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'module', 'User', '--with-slice-test', '--with-slice-test'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Duplicate --with-slice-test option.');
  });

  it('resolves mi alias to middleware', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'mi', 'MyMiddleware'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
  });

  it('resolves gu alias to guard', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'gu', 'MyGuard'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
  });

  it('resolves `in` alias to interceptor', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'in', 'MyInterceptor'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
  });

  it('resolves `req` alias to request-dto', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'req', 'users', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
    expect(existsSync(join(workspaceDirectory, 'src', 'users', 'create-user.request.dto.ts'))).toBe(true);
  });

  it('resolves `res` alias to response-dto', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const exitCode = await runCli(['g', 'res', 'UserProfile'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(0);
  });

  it('rejects the removed `dto` schematic name', async () => {
    const stderrBuffer: string[] = [];

    const exitCode = await runCli(['g', 'dto', 'User'], {
      cwd: process.cwd(),
      stderr: { write: (message) => stderrBuffer.push(message) },
      stdout: { write: () => undefined },
    });

    expect(exitCode).toBe(1);
    expect(stderrBuffer.join('')).toContain('Usage: fluo generate|g <kind> <name> [options]');
    expect(stderrBuffer.join('')).toMatch(/\|\s*request-dto\s*\|\s*req\s*\|/);
  });

  it('generate output includes CREATE prefix, wiring status, and next-step hint for auto-registered kinds', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'service', 'Post'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('CREATE');
    expect(output).toContain('Wiring: auto-registered in');
    expect(output).toContain('Next steps:');
    expect(output).toContain('pnpm typecheck');
  });

  it('prints a dry-run plan without writing files for auto-registered generate commands', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'service', 'Post', '--dry-run'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Dry run: no files were written.');
    expect(output).toContain('CREATE');
    expect(output).toContain('MODULE-CREATE');
    expect(output).toContain('Wiring: auto-registered in');
    expect(existsSync(join(workspaceDirectory, 'src', 'posts'))).toBe(false);
  });

  it('prints request DTO feature-target dry-run plans without creating feature directories', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'req', 'users', 'CreateUser', '--dry-run'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('Dry run: no files were written.');
    expect(output).toContain('users/create-user.request.dto.ts');
    expect(output).toContain('Wiring: files only');
    expect(existsSync(join(workspaceDirectory, 'src', 'users'))).toBe(false);
  });

  it('combines --dry-run with --force and --target-directory while leaving existing files untouched', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    const customSourceDirectory = join(workspaceDirectory, 'custom-src');
    const userDirectory = join(customSourceDirectory, 'users');
    const servicePath = join(userDirectory, 'user.service.ts');
    mkdirSync(userDirectory, { recursive: true });
    writeFileSync(servicePath, 'export class CustomUserService {}\n', 'utf8');

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(
      ['g', 'service', 'User', '--dry-run', '--force', '--target-directory', 'custom-src'],
      {
        cwd: workspaceDirectory,
        stderr: { write: () => undefined },
        stdout: { write: (message) => stdoutBuffer.push(message) },
      },
    );

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('OVERWRITE');
    expect(output).toContain('custom-src/users/user.service.ts');
    expect(output).toContain('MODULE-CREATE');
    expect(readFileSync(servicePath, 'utf8')).toBe('export class CustomUserService {}\n');
    expect(existsSync(join(userDirectory, 'user.module.ts'))).toBe(false);
  });

  it('generate output shows files-only wiring and manual hint for non-registered kinds', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

    mkdirSync(join(workspaceDirectory, 'src'), { recursive: true });
    writeFileSync(
      join(workspaceDirectory, 'package.json'),
      JSON.stringify({ name: 'test-app', private: true }, null, 2),
    );

    const stdoutBuffer: string[] = [];
    const exitCode = await runCli(['g', 'request-dto', 'users', 'CreateUser'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('CREATE');
    expect(output).toContain('users/create-user.request.dto.ts');
    expect(output).toContain('Wiring: files only');
    expect(output).toContain('manual registration required');
    expect(output).toContain('Next steps:');
  });

  it('generate help includes Wiring column with auto and manual labels', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['generate', '--help'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    const output = stdoutBuffer.join('');

    expect(exitCode).toBe(0);
    expect(output).toContain('| Wiring');
    expect(output).toContain('auto');
    expect(output).toContain('manual');
    expect(output).toContain('auto   = class is auto-registered in the domain module');
    expect(output).toContain('manual = files only');
  });

  it('prints migrate usage for `help migrate`', async () => {
    const stdoutBuffer: string[] = [];

    const exitCode = await runCli(['help', 'migrate'], {
      cwd: process.cwd(),
      stderr: { write: () => undefined },
      stdout: { write: (message) => stdoutBuffer.push(message) },
    });

    expect(exitCode).toBe(0);
    expect(stdoutBuffer.join('')).toContain('Usage: fluo migrate <path> [options]');
    expect(stdoutBuffer.join('')).toContain('--apply');
    expect(stdoutBuffer.join('')).toContain('--only <comma-list>');
    expect(stdoutBuffer.join('')).toContain('Next steps:');
    expect(stdoutBuffer.join('')).toContain('--apply');
    expect(stdoutBuffer.join('')).toContain(
      'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/migrate-from-nestjs.md',
    );
  });

  it('runs migrate in dry-run by default and only writes with --apply', async () => {
    const workspaceDirectory = mkdtempSync(join(tmpdir(), 'fluo-cli-'));
    createdDirectories.push(workspaceDirectory);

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

    const dryRunStdout: string[] = [];
    const dryRunExitCode = await runCli(['migrate', './src'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: (message) => dryRunStdout.push(message) },
    });

    expect(dryRunExitCode).toBe(0);
    expect(dryRunStdout.join('')).toContain('Mode: dry-run');
    expect(readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8')).toContain('NestFactory.create');

    const applyExitCode = await runCli(['migrate', './src', '--platform', 'express', '--apply'], {
      cwd: workspaceDirectory,
      stderr: { write: () => undefined },
      stdout: { write: () => undefined },
    });

    expect(applyExitCode).toBe(0);
    expect(readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8')).toContain('FluoFactory.create');
    expect(readFileSync(join(workspaceDirectory, 'src', 'main.ts'), 'utf8')).toContain('await app.listen();');
  });
});
