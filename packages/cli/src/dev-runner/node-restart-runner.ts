import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, type FSWatcher, readdirSync, readFileSync, statSync, watch } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioDevtoolsNodeImport } from '../studio/runtime-config.js';

type RestartRunnerStream = {
  isTTY?: boolean;
  write(message: string): unknown;
};

type RestartChildSpawner = (
  command: string,
  args: string[],
  options: { cwd: string; detached: boolean; env: NodeJS.ProcessEnv; stdio: 'inherit' },
) => ChildProcess;
/** Runtime target handled by the fluo-owned development restart runner. */
export type DevRunnerRuntime = 'bun' | 'cloudflare-workers' | 'node';

type RestartSignal = 'SIGINT' | 'SIGTERM';

type RestartSignalTarget = {
  off(signal: RestartSignal, listener: () => void): unknown;
  on(signal: RestartSignal, listener: () => void): unknown;
};

type RestartWatcherFactory = (
  target: string,
  optionsOrListener: { recursive: boolean } | ((event: string, filename: string | Buffer | null) => void),
  listener?: (event: string, filename: string | Buffer | null) => void,
) => FSWatcher;

type RestartSchedulerHandle = ReturnType<typeof setTimeout> | number;

type RestartScheduler = {
  clear(handle: RestartSchedulerHandle): void;
  set(callback: () => void, delayMs: number): RestartSchedulerHandle;
};

type ContentChangeGate = {
  commitBaseline(paths: Iterable<string>): void;
  hasMeaningfulChange(paths: Iterable<string>): boolean;
};

/** Options used to configure the fluo-owned Node restart-on-watch process boundary. */
export type NodeRestartRunnerOptions = {
  appArgs?: string[];
  debounceMs?: number;
  env: NodeJS.ProcessEnv;
  projectDirectory?: string;
  reactVite?: boolean;
  runtime?: DevRunnerRuntime;
  signalTarget?: RestartSignalTarget;
  spawnChild?: RestartChildSpawner;
  stderr?: RestartRunnerStream;
  restartScheduler?: RestartScheduler;
  stdout?: RestartRunnerStream;
  watchTarget?: RestartWatcherFactory;
};

const DEFAULT_DEBOUNCE_MS = 50;
const DEFAULT_CHILD_SHUTDOWN_TIMEOUT_MS = 5_000;
const PRETTY_TTY_COLOR_ENV = 'FLUO_DEV_PRETTY_TTY_COLOR';
const DEFAULT_IGNORES = [
  '.cache',
  '.fluo',
  '.git',
  '.turbo',
  'coverage',
  'dist',
  'node_modules',
  '*.swp',
  '*.swo',
  '*~',
  '.#*',
];
const WATCH_FILES = [
  '.env',
  'package.json',
  'tsconfig.json',
  'tsconfig.build.json',
  'vite.client.config.ts',
  'vite.server.config.ts',
];
const SHOW_NODE_RESTART_NOTICE_ENV = 'FLUO_DEV_SHOW_RESTART_NOTICE';
const CLEAR_SCREEN = '\u001B[2J\u001B[3J\u001B[H';
const STUDIO_EPOCH_ENV = 'FLUO_STUDIO_EPOCH';

type StudioRuntimeName = 'bun' | 'node' | 'unknown' | 'worker';

function isEnabledEnvironmentFlag(value: string | undefined): boolean {
  return value === '1' || value === 'true' || value === 'yes';
}

function studioRuntimeName(runtime: DevRunnerRuntime): StudioRuntimeName {
  if (runtime === 'cloudflare-workers') {
    return 'worker';
  }

  return runtime;
}

function resolveStudioIngestEndpoint(env: NodeJS.ProcessEnv): string | undefined {
  if (!isEnabledEnvironmentFlag(env.FLUO_STUDIO) || !env.FLUO_STUDIO_TOKEN) {
    return undefined;
  }

  if (env.FLUO_STUDIO_ENDPOINT) {
    return env.FLUO_STUDIO_ENDPOINT;
  }

  if (!env.FLUO_STUDIO_URL) {
    return undefined;
  }

  try {
    return new URL('/api/runtime/events', env.FLUO_STUDIO_URL).toString();
  } catch {
    return undefined;
  }
}

function hasStudioDevtoolsConfig(env: NodeJS.ProcessEnv): boolean {
  return isEnabledEnvironmentFlag(env.FLUO_STUDIO) && Boolean(env.FLUO_STUDIO_TOKEN);
}

function createStudioEpoch(): string {
  return randomUUID();
}

function ensureStudioEpoch(env: NodeJS.ProcessEnv): string | undefined {
  if (!hasStudioDevtoolsConfig(env)) {
    return undefined;
  }

  env[STUDIO_EPOCH_ENV] ??= createStudioEpoch();
  return env[STUDIO_EPOCH_ENV];
}

function advanceStudioEpoch(env: NodeJS.ProcessEnv): string | undefined {
  if (!hasStudioDevtoolsConfig(env)) {
    return undefined;
  }

  const epoch = createStudioEpoch();
  env[STUDIO_EPOCH_ENV] = epoch;
  return epoch;
}

function withStudioEpoch(env: NodeJS.ProcessEnv, payload: Record<string, string>): Record<string, string> {
  const epoch = ensureStudioEpoch(env);

  return epoch ? { ...payload, epoch } : payload;
}

function publishStudioLifecycleEvent(
  env: NodeJS.ProcessEnv,
  runtime: DevRunnerRuntime,
  type: 'disconnect' | 'restart',
  payload: Record<string, string>,
): void {
  const endpoint = resolveStudioIngestEndpoint(env);
  if (!endpoint || typeof globalThis.fetch !== 'function') {
    return;
  }

  void globalThis
    .fetch(endpoint, {
      body: JSON.stringify({
        payload: withStudioEpoch(env, payload),
        source: {
          appId: env.FLUO_STUDIO_APP_ID ?? basename(process.cwd()),
          runtime: studioRuntimeName(runtime),
        },
        type,
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${env.FLUO_STUDIO_TOKEN}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    })
    .catch(() => undefined);
}

function normalizeIgnorePatterns(patterns: string[]): string[] {
  return patterns.map((pattern) => pattern.trim()).filter((pattern) => pattern.length > 0);
}

function parseIgnorePatterns(env: NodeJS.ProcessEnv): string[] {
  const configured = env.FLUO_DEV_WATCH_IGNORE?.split(',') ?? [];
  return normalizeIgnorePatterns([...DEFAULT_IGNORES, ...configured]);
}

function matchesSegmentPattern(segment: string, pattern: string): boolean {
  if (pattern.startsWith('*')) {
    return segment.endsWith(pattern.slice(1));
  }

  if (pattern.endsWith('*')) {
    return segment.startsWith(pattern.slice(0, -1));
  }

  return segment === pattern;
}

function shouldIgnorePath(filePath: string, projectDirectory: string, ignorePatterns: string[]): boolean {
  const relativePath = relative(projectDirectory, filePath);
  if (relativePath.startsWith('..')) {
    return true;
  }

  const segments = relativePath.split(sep).filter(Boolean);
  return segments.some((segment) => ignorePatterns.some((pattern) => matchesSegmentPattern(segment, pattern)));
}

function hashFileContent(filePath: string): string | undefined {
  try {
    const stats = statSync(filePath);
    if (!stats.isFile()) {
      return undefined;
    }

    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
  } catch (_error: unknown) {
    return undefined;
  }
}

function collectContentPaths(
  filePath: string,
  projectDirectory: string,
  ignorePatterns: string[],
  paths: Set<string>,
): void {
  if (shouldIgnorePath(filePath, projectDirectory, ignorePatterns)) {
    return;
  }

  try {
    const stats = statSync(filePath);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(filePath)) {
        collectContentPaths(join(filePath, entry), projectDirectory, ignorePatterns, paths);
      }
      return;
    }

    if (stats.isFile()) {
      paths.add(filePath);
    }
  } catch (_error: unknown) {
    paths.add(filePath);
  }
}

function collectWatchedContentPaths(
  paths: Iterable<string>,
  projectDirectory: string,
  ignorePatterns: string[],
): Set<string> {
  const collected = new Set<string>();
  for (const filePath of paths) {
    collectContentPaths(filePath, projectDirectory, ignorePatterns, collected);
  }

  return collected;
}

function collectWatchDirectories(
  directoryPath: string,
  projectDirectory: string,
  ignorePatterns: string[],
  directories: Set<string>,
): void {
  if (shouldIgnorePath(directoryPath, projectDirectory, ignorePatterns)) {
    return;
  }

  try {
    const stats = statSync(directoryPath);
    if (!stats.isDirectory()) {
      return;
    }

    directories.add(directoryPath);
    for (const entry of readdirSync(directoryPath)) {
      collectWatchDirectories(join(directoryPath, entry), projectDirectory, ignorePatterns, directories);
    }
  } catch (_error: unknown) {
    return;
  }
}

function getFallbackWatchDirectories(
  directoryPath: string,
  projectDirectory: string,
  ignorePatterns: string[],
): string[] {
  const directories = new Set<string>();
  collectWatchDirectories(directoryPath, projectDirectory, ignorePatterns, directories);

  return [...directories];
}

/**
 * Creates a content-diff gate for fluo-owned dev restarts.
 *
 * @param projectDirectory Project root used for ignore matching.
 * @param ignorePatterns Additional or default ignore patterns to apply before hashing.
 * @returns A gate that reports whether watched paths changed by content rather than by filesystem event alone.
 */
export function createContentChangeGate(
  projectDirectory: string,
  ignorePatterns: string[] = DEFAULT_IGNORES,
): ContentChangeGate {
  const normalizedIgnores = normalizeIgnorePatterns(ignorePatterns);
  const hashes = new Map<string, string | undefined>();

  return {
    commitBaseline(paths) {
      const changedPaths = [...paths];
      const collected = collectWatchedContentPaths(changedPaths, projectDirectory, normalizedIgnores);
      for (const filePath of [...hashes.keys()]) {
        if (
          changedPaths.some((path) => filePath === path || filePath.startsWith(`${path}${sep}`)) &&
          !collected.has(filePath)
        ) {
          hashes.delete(filePath);
        }
      }
      for (const filePath of collected) {
        hashes.set(filePath, hashFileContent(filePath));
      }
    },
    hasMeaningfulChange(paths) {
      const changedPaths = [...paths];
      const collected = collectWatchedContentPaths(changedPaths, projectDirectory, normalizedIgnores);
      if (
        [...hashes.keys()].some(
          (filePath) =>
            changedPaths.some((path) => filePath === path || filePath.startsWith(`${path}${sep}`)) &&
            !collected.has(filePath),
        )
      ) {
        return true;
      }
      for (const filePath of collected) {
        const nextHash = hashFileContent(filePath);
        const previousHash = hashes.get(filePath);

        if (previousHash !== nextHash) {
          return true;
        }
      }

      return false;
    },
  };
}

function getWatchTargets(projectDirectory: string): string[] {
  return [
    join(projectDirectory, 'src'),
    ...WATCH_FILES.map((fileName) => join(projectDirectory, fileName)).filter((target) => existsSync(target)),
  ];
}

function stopChild(child: ChildProcess | undefined, shutdownTimeoutMs = DEFAULT_CHILD_SHUTDOWN_TIMEOUT_MS): void {
  if (child && child.exitCode === null) {
    const forceKillTimer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }, shutdownTimeoutMs);

    forceKillTimer.unref?.();
    child.once('close', () => {
      clearTimeout(forceKillTimer);
    });
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
}

function getPreserveColorTtyImport(): string {
  return join(dirname(dirname(fileURLToPath(import.meta.url))), 'dev-runner', 'preserve-color-tty.js');
}

function buildNodeAppArgs(env: NodeJS.ProcessEnv, appArgs: string[], reactVite: boolean): string[] {
  const colorTtyImport = env[PRETTY_TTY_COLOR_ENV] === '1' ? ['--import', getPreserveColorTtyImport()] : [];
  const studioDevtoolsImport = createStudioDevtoolsNodeImport(env);

  return [
    '--env-file=.env',
    ...colorTtyImport,
    ...studioDevtoolsImport,
    '--import',
    'tsx',
    ...(reactVite
      ? [join(dirname(dirname(fileURLToPath(import.meta.url))), 'cli.js'), '__react-vite-app']
      : ['src/main.ts']),
    ...appArgs,
  ];
}

function buildBunAppArgs(env: NodeJS.ProcessEnv, appArgs: string[]): string[] {
  const colorTtyPreload = env[PRETTY_TTY_COLOR_ENV] === '1' ? ['--preload', getPreserveColorTtyImport()] : [];

  return [...colorTtyPreload, 'src/main.ts', ...appArgs];
}

function buildAppCommand(
  runtime: DevRunnerRuntime,
  env: NodeJS.ProcessEnv,
  appArgs: string[],
  reactVite: boolean,
): { args: string[]; command: string } {
  switch (runtime) {
    case 'bun':
      return { command: 'bun', args: buildBunAppArgs(env, appArgs) };
    case 'cloudflare-workers':
      return { command: 'wrangler', args: ['dev', '--show-interactive-dev-session=false', ...appArgs] };
    default:
      return { command: process.execPath, args: buildNodeAppArgs(env, appArgs, reactVite) };
  }
}

function readDevScriptHeader(projectDirectory: string): string {
  const fallbackName = basename(projectDirectory);

  try {
    const manifest = JSON.parse(readFileSync(join(projectDirectory, 'package.json'), 'utf8')) as {
      name?: unknown;
      scripts?: { dev?: unknown };
      version?: unknown;
    };
    const name = typeof manifest.name === 'string' && manifest.name.length > 0 ? manifest.name : fallbackName;
    const version = typeof manifest.version === 'string' && manifest.version.length > 0 ? `@${manifest.version}` : '';
    const devScript =
      typeof manifest.scripts?.dev === 'string' && manifest.scripts.dev.length > 0 ? manifest.scripts.dev : 'fluo dev';

    return `> ${name}${version} dev ${projectDirectory}\n> ${devScript}\n\n`;
  } catch (_error: unknown) {
    return `> ${fallbackName} dev ${projectDirectory}\n> fluo dev\n\n`;
  }
}

function redrawDevScriptHeader(stdout: RestartRunnerStream, projectDirectory: string, env: NodeJS.ProcessEnv): void {
  if (env[SHOW_NODE_RESTART_NOTICE_ENV] !== '1') {
    return;
  }

  stdout.write(CLEAR_SCREEN);
  stdout.write(readDevScriptHeader(projectDirectory));
}

/**
 * Runs the Node.js development lifecycle through fluo-owned restart supervision.
 *
 * @param options Runner dependencies and project settings.
 * @returns A promise that resolves with the final child exit code when the runner stops.
 */
export async function runNodeRestartRunner(options: NodeRestartRunnerOptions): Promise<number> {
  const projectDirectory = options.projectDirectory ?? process.cwd();
  const env = options.env;
  const runnerRuntime = options.runtime ?? 'node';
  const signalTarget = options.signalTarget ?? process;
  const spawnChild = options.spawnChild ?? spawn;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const restartScheduler = options.restartScheduler ?? { clear: clearTimeout, set: setTimeout };
  const watchTarget = options.watchTarget ?? watch;
  const appArgs = options.appArgs ?? [];
  const debounceMs = options.debounceMs ?? Number(env.FLUO_DEV_RELOAD_DEBOUNCE_MS ?? DEFAULT_DEBOUNCE_MS);
  const childShutdownTimeoutMs = Number(
    env.FLUO_DEV_CHILD_SHUTDOWN_TIMEOUT_MS ?? (options.reactVite ? 12_000 : DEFAULT_CHILD_SHUTDOWN_TIMEOUT_MS),
  );
  const ignorePatterns = parseIgnorePatterns(env);
  const gate = createContentChangeGate(projectDirectory, ignorePatterns);
  const sourceDirectory = join(projectDirectory, 'src');
  const sourcePrefix = `${sourceDirectory.split(sep).join('/')}/`;
  const watchTargets = getWatchTargets(projectDirectory);
  let child: ChildProcess | undefined;
  let viteOwnedFiles = new Set<string>();
  let serverOwnedFiles = new Set<string>();
  let viteObservedHashes = new Map<string, string>();
  const pendingRestartPaths = new Set<string>();
  const restartAfterClosePaths = new Set<string>();
  let restartTimer: RestartSchedulerHandle | undefined;
  let restarting = false;
  let stopping = false;
  let terminalExitCode: number | undefined;
  let booted = false;

  const startChild = (resolveExitCode: (code: number) => void, cleanup: () => void) => {
    booted = false;
    viteOwnedFiles = new Set();
    serverOwnedFiles = new Set();
    viteObservedHashes = new Map();
    ensureStudioEpoch(env);
    const appCommand = buildAppCommand(runnerRuntime, env, appArgs, options.reactVite ?? false);
    publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
      phase: 'starting',
      reason: 'fluo dev runner starting app child',
    });
    const spawnOptions = {
      cwd: projectDirectory,
      detached: process.platform !== 'win32',
      env,
      stdio: 'inherit' as const,
    };
    child =
      options.reactVite && runnerRuntime === 'node' && !options.spawnChild
        ? spawn(appCommand.command, appCommand.args, {
            ...spawnOptions,
            stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
          })
        : spawnChild(appCommand.command, appCommand.args, spawnOptions);
    if (options.reactVite && runnerRuntime === 'node') {
      child.on('message', (message: unknown) => {
        if (typeof message !== 'object' || message === null || !('type' in message)) {
          return;
        }
        if (message.type === 'fluo:react-vite-host-ready') {
          booted = true;
        } else if (
          message.type === 'fluo:react-vite-app-ready' &&
          'generation' in message &&
          typeof message.generation === 'number' &&
          message.generation > 0
        ) {
          publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
            phase: 'started',
            reason: 'React dev app generation ready',
          });
        } else if (
          message.type === 'fluo:react-vite-hmr-file' &&
          'file' in message &&
          typeof message.file === 'string' &&
          message.file.startsWith(sourcePrefix)
        ) {
          viteOwnedFiles.add(message.file);
        } else if (
          message.type === 'fluo:react-vite-hmr-observed' &&
          'file' in message &&
          typeof message.file === 'string' &&
          message.file.startsWith(sourcePrefix) &&
          'digest' in message &&
          typeof message.digest === 'string'
        ) {
          viteObservedHashes.set(message.file, message.digest);
        } else if (message.type === 'fluo:react-vite-hmr-files' && 'files' in message && Array.isArray(message.files)) {
          for (const file of message.files) {
            if (typeof file === 'string' && file.startsWith(sourcePrefix)) {
              viteOwnedFiles.add(file);
            }
          }
        } else if (
          message.type === 'fluo:react-vite-server-files' &&
          'files' in message &&
          Array.isArray(message.files)
        ) {
          serverOwnedFiles = new Set(
            message.files.filter((file): file is string => typeof file === 'string' && file.startsWith(sourcePrefix)),
          );
        }
      });
    }
    publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
      phase: 'started',
      reason: 'fluo dev runner spawned app child',
    });
    let childSettled = false;
    child.once('error', (error) => {
      if (childSettled) {
        return;
      }
      childSettled = true;
      restarting = false;
      stderr.write(`[fluo] failed to start app child: ${error.message}\n`);
      cleanup();
      resolveExitCode(1);
    });
    child.once('close', (code) => {
      if (childSettled) {
        return;
      }
      childSettled = true;
      if (restarting) {
        return;
      }
      if (stopping) {
        publishStudioLifecycleEvent(env, runnerRuntime, 'disconnect', {
          reason: 'fluo dev runner stopped',
        });
        cleanup();
        resolveExitCode(terminalExitCode ?? code ?? 0);
        return;
      }
      if (options.reactVite && runnerRuntime === 'node') {
        booted = false;
        child = undefined;
        stderr.write(`[fluo] React dev app exited with code ${String(code ?? 1)}; waiting for a corrective edit\n`);
        return;
      }
      publishStudioLifecycleEvent(env, runnerRuntime, 'disconnect', {
        reason: `app child exited with code ${String(code ?? 1)}`,
      });
      cleanup();
      resolveExitCode(code ?? 1);
    });
  };

  const scheduleRestart = (filePath: string, resolveExitCode: (code: number) => void, cleanup: () => void) => {
    pendingRestartPaths.add(filePath);

    if (restartTimer !== undefined) {
      restartScheduler.clear(restartTimer);
    }

    restartTimer = restartScheduler.set(() => {
      const restartPaths = [...pendingRestartPaths];
      pendingRestartPaths.clear();
      restartTimer = undefined;

      if (!gate.hasMeaningfulChange(restartPaths)) {
        return;
      }

      const viteOnly =
        options.reactVite &&
        runnerRuntime === 'node' &&
        child !== undefined &&
        restartPaths.every(
          (path) => viteOwnedFiles.has(path.split(sep).join('/')) && !serverOwnedFiles.has(path.split(sep).join('/')),
        );
      if (viteOnly) {
        for (const path of restartPaths) {
          const file = path.split(sep).join('/');
          const digest = hashFileContent(path);
          if (digest !== undefined && viteObservedHashes.get(file) !== digest) {
            child?.send?.({ type: 'fluo:react-vite-hmr-reconcile', file });
          }
        }
        gate.commitBaseline(restartPaths);
        return;
      }
      const serverOnly =
        options.reactVite &&
        runnerRuntime === 'node' &&
        child &&
        booted &&
        restartPaths.every(
          (path) =>
            path.startsWith(sourceDirectory + sep) &&
            (serverOwnedFiles.has(path.split(sep).join('/')) || !viteOwnedFiles.has(path.split(sep).join('/'))),
        );
      if (serverOnly) {
        const epoch = advanceStudioEpoch(env);
        publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
          phase: 'scheduled',
          reason: 'React dev server graph changed',
        });
        child?.send?.({
          type: 'fluo:react-vite-server-restart',
          files: restartPaths,
          reload: restartPaths.some((path) => viteOwnedFiles.has(path.split(sep).join('/'))),
          ...(epoch ? { epoch } : {}),
        });
        gate.commitBaseline(restartPaths);
        return;
      }

      if (env[SHOW_NODE_RESTART_NOTICE_ENV] === '1') {
        stdout.write(
          `[fluo] restarting after content change: ${relative(projectDirectory, restartPaths[restartPaths.length - 1] ?? projectDirectory)}\n`,
        );
      }
      advanceStudioEpoch(env);
      publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
        phase: 'scheduled',
        reason: `content changed: ${relative(projectDirectory, restartPaths[restartPaths.length - 1] ?? projectDirectory)}`,
      });
      const previousChild = child;
      const startReplacementChild = () => {
        redrawDevScriptHeader(stdout, projectDirectory, env);
        startChild(resolveExitCode, cleanup);
        gate.commitBaseline(restartPaths);
      };

      if (previousChild) {
        for (const restartPath of restartPaths) {
          restartAfterClosePaths.add(restartPath);
        }
        if (restarting) {
          return;
        }

        restarting = true;
        publishStudioLifecycleEvent(env, runnerRuntime, 'restart', {
          phase: 'stopping',
          reason: 'stopping previous app child before restart',
        });
        previousChild.once('close', () => {
          const committedRestartPaths = [...restartAfterClosePaths];
          restartAfterClosePaths.clear();
          restarting = false;
          if (stopping) {
            return;
          }
          redrawDevScriptHeader(stdout, projectDirectory, env);
          startChild(resolveExitCode, cleanup);
          gate.commitBaseline(committedRestartPaths);
        });
        stopChild(previousChild, childShutdownTimeoutMs);
        return;
      }

      try {
        startReplacementChild();
      } finally {
        restarting = false;
      }
    }, debounceMs);
  };

  gate.commitBaseline(watchTargets);

  return new Promise((resolveExitCode) => {
    const watchers: FSWatcher[] = [];
    let cleanedUp = false;
    let resolved = false;

    const resolveOnce = (code: number) => {
      if (resolved) {
        return;
      }
      resolved = true;
      signalTarget.off('SIGINT', stop);
      signalTarget.off('SIGTERM', stop);
      resolveExitCode(code);
    };

    const stop = () => {
      if (stopping) {
        return;
      }
      stopping = true;
      cleanup();

      const stoppingChild = child;
      if (!stoppingChild || stoppingChild.exitCode !== null) {
        resolveOnce(stoppingChild?.exitCode ?? 0);
        return;
      }

      stoppingChild.once('close', (code) => {
        resolveOnce(code ?? 0);
      });
      stopChild(child, childShutdownTimeoutMs);
    };

    const cleanup = () => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      if (restartTimer !== undefined) {
        restartScheduler.clear(restartTimer);
        restartTimer = undefined;
      }
      pendingRestartPaths.clear();
      restartAfterClosePaths.clear();
      for (const watcher of watchers.splice(0)) {
        watcher.close();
      }
    };

    const failFromWatcher = (target: string, error: Error) => {
      if (stopping || resolved) {
        return;
      }

      terminalExitCode = 1;
      stopping = true;
      stderr.write(`[fluo] watcher failed for ${target}: ${error.message}\n`);
      cleanup();

      const stoppingChild = child;
      if (!stoppingChild || stoppingChild.exitCode !== null) {
        resolveOnce(terminalExitCode);
        return;
      }

      stoppingChild.once('close', () => resolveOnce(1));
      if (!restarting) {
        stopChild(stoppingChild, childShutdownTimeoutMs);
      }
    };

    const registerWatcher = (target: string, watcher: FSWatcher) => {
      watchers.push(watcher);
      watcher.on?.('error', (error) => failFromWatcher(target, error));
    };

    startChild(resolveOnce, cleanup);

    const watchedFallbackDirectories = new Set<string>();

    const watchFallbackDirectory = (directoryPath: string): boolean => {
      if (
        watchedFallbackDirectories.has(directoryPath) ||
        shouldIgnorePath(directoryPath, projectDirectory, ignorePatterns)
      ) {
        return false;
      }

      watchedFallbackDirectories.add(directoryPath);
      const listener = (_event: string, filename: string | Buffer | null) => {
        const fileName = filename ? String(filename) : basename(directoryPath);
        const changedPath = filename ? join(directoryPath, fileName) : directoryPath;
        scheduleRestart(changedPath, resolveOnce, cleanup);

        for (const nextDirectoryPath of getFallbackWatchDirectories(changedPath, projectDirectory, ignorePatterns)) {
          if (
            watchedFallbackDirectories.has(nextDirectoryPath) ||
            shouldIgnorePath(nextDirectoryPath, projectDirectory, ignorePatterns)
          ) {
            continue;
          }
          if (!watchFallbackDirectory(nextDirectoryPath)) {
            failFromWatcher(nextDirectoryPath, new Error('required fallback watcher could not be acquired'));
            return;
          }
        }
      };

      try {
        registerWatcher(directoryPath, watchTarget(directoryPath, listener));
        return true;
      } catch (error: unknown) {
        watchedFallbackDirectories.delete(directoryPath);
        stderr.write(
          `[fluo] unable to watch ${directoryPath}: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        return false;
      }
    };

    for (const target of watchTargets) {
      try {
        const stats = statSync(target);
        const watchOptions = { recursive: stats.isDirectory() };
        const listener = (_event: string, filename: string | Buffer | null) => {
          const fileName = filename ? String(filename) : basename(target);
          scheduleRestart(stats.isDirectory() ? join(target, fileName) : target, resolveOnce, cleanup);
        };
        try {
          registerWatcher(target, watchTarget(target, watchOptions, listener));
        } catch (error: unknown) {
          if (!stats.isDirectory()) {
            throw error;
          }
          let sourceCoverageAcquired = false;
          for (const directoryPath of getFallbackWatchDirectories(target, projectDirectory, ignorePatterns)) {
            if (!watchFallbackDirectory(directoryPath)) {
              const message = error instanceof Error ? error.message : String(error);
              failFromWatcher(target, new Error(`${message}; required fallback watcher could not be acquired`));
              return;
            }
            sourceCoverageAcquired ||= directoryPath === target;
          }
          if (!sourceCoverageAcquired) {
            const message = error instanceof Error ? error.message : String(error);
            failFromWatcher(target, new Error(`${message}; required fallback watcher could not be acquired`));
            return;
          }
        }
      } catch (error: unknown) {
        if (target === sourceDirectory) {
          failFromWatcher(target, error instanceof Error ? error : new Error(String(error)));
          return;
        }
        stderr.write(`[fluo] unable to watch ${target}: ${error instanceof Error ? error.message : String(error)}\n`);
      }
    }

    signalTarget.on('SIGINT', stop);
    signalTarget.on('SIGTERM', stop);
  });
}
