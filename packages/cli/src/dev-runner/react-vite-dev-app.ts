import { createHash } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { constants, createGzip } from 'node:zlib';
import { findProject, resolveViteModule } from '../commands/project-tools.js';
import { STUDIO_DEVTOOLS_GLOBAL_CONFIG_KEY } from '../studio/runtime-config.js';

/**
 * Keeps the React development WebSocket and public listener alive across app generations.
 *
 * @param projectDirectory Installed React application directory.
 * @param options Signal source, output streams and optional bound-listener readiness for the supervised child.
 * @returns Zero after clean shutdown, or one when setup or cleanup fails.
 */
export async function runReactViteDevApp(
  projectDirectory: string,
  options: {
    onEpochChange?: (epoch: string) => void;
    port?: number;
    signalTarget?: EventEmitter;
    stderr?: Pick<NodeJS.WriteStream, 'write'>;
    stdout?: Pick<NodeJS.WriteStream, 'write'>;
    testReady?: boolean;
  } = {},
): Promise<number> {
  const signals = options.signalTarget ?? process;
  const stderr = options.stderr ?? process.stderr;
  const stdout = options.stdout ?? process.stdout;
  let interrupt: () => void = () => undefined;
  const interrupted = new Promise<void>((resolve) => {
    interrupt = resolve;
  });
  let stopping = false;
  let appUrl: URL | undefined;
  const onSignal = () => {
    stopping = true;
    appUrl = undefined;
    interrupt();
  };
  signals.on('SIGINT', onSignal);
  signals.on('SIGTERM', onSignal);
  let vite: import('vite').ViteDevServer | undefined;
  let closeApp: (() => Promise<void>) | undefined;
  let desiredGeneration = 0;
  let attemptedGeneration = -1;
  let reloadDocument = false;
  let restartInFlight: Promise<void> = Promise.resolve();
  let exitCode = 0;
  const sourcePrefix = `${join(projectDirectory, 'src').split(sep).join('/')}/`;
  const gateway = createServer((incoming, outgoing) => {
    const target = appUrl;
    if (!target) {
      outgoing.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '1' });
      outgoing.end('React dev server is restarting. Retry after readiness.\n');
      return;
    }
    const upstream = request(
      {
        agent: false,
        hostname: target.hostname,
        headers: { ...incoming.headers, connection: 'close' },
        method: incoming.method,
        path: incoming.url ?? '/',
        port: target.port,
      },
      (response) => {
        const status = response.statusCode ?? 502;
        const headers = { ...response.headers };
        const contentType = headers['content-type']?.split(';')[0]?.trim().toLowerCase();
        const noTransform = [incoming.headers['cache-control'], headers['cache-control']].some((value) =>
          value?.split(',').some((directive) => directive.trim().toLowerCase() === 'no-transform'),
        );
        const eligible =
          incoming.method !== 'HEAD' &&
          status >= 200 &&
          ![204, 205, 206, 304].includes(status) &&
          !incoming.headers.range &&
          !headers['content-range'] &&
          !headers['content-encoding'] &&
          !noTransform &&
          (contentType === 'text/javascript' ||
            contentType === 'application/javascript' ||
            contentType === 'text/css' ||
            contentType === 'application/ecmascript' ||
            contentType === 'text/ecmascript');
        if (eligible) {
          const vary = headers.vary?.split(',').map((field) => field.trim()) ?? [];
          if (!vary.some((field) => field === '*' || field.toLowerCase() === 'accept-encoding')) {
            headers.vary = [...vary, 'Accept-Encoding'].join(', ');
          }
          const qualities = new Map<string, number>();
          for (const candidate of incoming.headers['accept-encoding']?.split(',') ?? []) {
            const [name, ...parameters] = candidate.trim().toLowerCase().split(';');
            const quality = parameters
              .find((parameter) => parameter.trim().startsWith('q='))
              ?.trim()
              .slice(2);
            if (name && (quality === undefined || /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/u.test(quality))) {
              qualities.set(name, quality === undefined ? 1 : Number(quality));
            }
          }
          const gzipQuality = qualities.get('gzip') ?? qualities.get('*') ?? 0;
          const identityQuality = qualities.get('identity') ?? (qualities.get('*') === 0 ? 0 : 1);
          if (gzipQuality > 0 && gzipQuality >= identityQuality) {
            headers['content-encoding'] = 'gzip';
            delete headers['content-length'];
            if (headers.etag && !headers.etag.startsWith('W/')) headers.etag = `W/${headers.etag}`;
            outgoing.writeHead(status, headers);
            pipeline(response, createGzip({ flush: constants.Z_SYNC_FLUSH }), outgoing, () => undefined);
            return;
          }
          if (identityQuality === 0) {
            response.destroy();
            upstream.destroy();
            outgoing.writeHead(406, { vary: headers.vary });
            outgoing.end();
            return;
          }
        }
        outgoing.writeHead(status, headers);
        pipeline(response, outgoing, () => undefined);
      },
    );
    outgoing.once('close', () => {
      if (!outgoing.writableEnded) upstream.destroy();
    });
    upstream.on('error', (error) => {
      if (outgoing.destroyed) return;
      if (outgoing.headersSent) outgoing.destroy(error);
      else {
        outgoing.writeHead(503, { 'retry-after': '1' });
        outgoing.end('React dev server is restarting. Retry after readiness.\n');
      }
    });
    incoming.pipe(upstream);
  });
  const listenGateway = async () => {
    if (gateway.listening) return;
    await new Promise<void>((resolve, reject) => {
      gateway.once('error', reject);
      gateway.listen(options.port ?? 3000, '127.0.0.1', () => {
        gateway.off('error', reject);
        resolve();
      });
    });
    process.send?.({ type: 'fluo:react-vite-host-ready' });
  };
  const collectServerFiles = async (developmentPages: ReadonlySet<string>): Promise<Set<string> | undefined> => {
    const root = await vite?.moduleGraph.getModuleByUrl('/src/main.ts');
    if (!root) return undefined;
    const visited = new Set<import('vite').ModuleNode>();
    const files = new Set<string>();
    const visit = (module: import('vite').ModuleNode) => {
      if (visited.has(module)) return;
      visited.add(module);
      if (module.file?.startsWith(sourcePrefix) && !developmentPages.has(module.file)) files.add(module.file);
      for (const dependency of module.importedModules) visit(dependency);
    };
    visit(root);
    return files;
  };
  const bootstrap = async () => {
    if (!vite || stopping) return;
    const generation = desiredGeneration;
    try {
      const entry: unknown = await vite.ssrLoadModule('/src/main.ts');
      if (stopping || generation !== desiredGeneration) return;
      if (
        typeof entry !== 'object' ||
        entry === null ||
        !('startReactViteApp' in entry) ||
        typeof entry.startReactViteApp !== 'function'
      ) {
        throw new Error('The generated React entry must export startReactViteApp for fluo dev.');
      }
      const app: unknown = await entry.startReactViteApp(vite, gateway);
      if (
        typeof app !== 'object' ||
        app === null ||
        !('close' in app) ||
        typeof app.close !== 'function' ||
        !('url' in app) ||
        typeof app.url !== 'string'
      ) {
        throw new Error('The generated React application must expose its shutdown lifecycle and listener URL.');
      }
      const close = app.close;
      closeApp = async () => {
        await close.call(app);
      };
      if (stopping || generation !== desiredGeneration) return;
      const pageModules =
        'developmentPageModules' in entry && Array.isArray(entry.developmentPageModules)
          ? new Set(
              entry.developmentPageModules
                .filter((module): module is string => typeof module === 'string' && /^\.\//u.test(module))
                .map((module) => join(projectDirectory, 'src', module.slice(2))),
            )
          : new Set<string>();
      for (const file of pageModules) {
        await vite.transformRequest(`/${relative(projectDirectory, file).split(sep).join('/')}`);
      }
      await vite.waitForRequestsIdle();
      const serverFiles = await collectServerFiles(pageModules);
      if (stopping || generation !== desiredGeneration) return;
      appUrl = new URL(app.url);
      if (serverFiles) {
        Reflect.set(process, Symbol.for('fluo:react-server-files'), serverFiles);
        process.send?.({ type: 'fluo:react-vite-server-files', files: [...serverFiles] });
      }
      await listenGateway();
      if (stopping || generation !== desiredGeneration) {
        appUrl = undefined;
        return;
      }
      stdout.write('[fluo] React dev app ready\n');
      if (options.testReady) {
        const address = gateway.address();
        if (address && typeof address !== 'string') {
          stdout.write(`FLUO_REACT_DEV_READY http://127.0.0.1:${address.port}\n`);
        }
      }
      process.send?.({ type: 'fluo:react-vite-app-ready', generation });
      vite.ws.send({ type: 'custom', event: 'fluo:server-status', data: { status: 'ready', generation } });
      if (reloadDocument) {
        vite.ws.send({ type: 'full-reload', path: '*' });
        reloadDocument = false;
      }
    } catch (error) {
      stderr.write(`[fluo] React dev startup failed (not ready; fix the source and save again): ${String(error)}\n`);
      vite.ws.send({ type: 'custom', event: 'fluo:server-status', data: { status: 'failed', generation } });
    }
  };
  const processRestarts = async () => {
    while (!stopping && desiredGeneration > attemptedGeneration) {
      appUrl = undefined;
      try {
        await closeApp?.();
      } catch (error) {
        stderr.write(`[fluo] React dev application shutdown failed: ${String(error)}\n`);
        exitCode = 1;
        stopping = true;
        interrupt();
        return;
      } finally {
        closeApp = undefined;
      }
      if (stopping) return;
      attemptedGeneration = desiredGeneration;
      await bootstrap();
    }
  };
  const onMessage = (message: unknown) => {
    if (!vite || stopping || typeof message !== 'object' || message === null || !('type' in message)) return;
    if (
      message.type === 'fluo:react-vite-hmr-reconcile' &&
      'file' in message &&
      typeof message.file === 'string' &&
      message.file.startsWith(sourcePrefix)
    ) {
      vite.watcher.emit('change', message.file.split('/').join(sep));
    } else if (
      message.type === 'fluo:react-vite-server-restart' &&
      'files' in message &&
      Array.isArray(message.files) &&
      message.files.every((file) => typeof file === 'string' && file.startsWith(sourcePrefix))
    ) {
      for (const file of message.files) {
        const modules = vite.moduleGraph.getModulesByFile(file);
        if (modules) for (const module of modules) vite.moduleGraph.invalidateModule(module);
      }
      if ('epoch' in message && typeof message.epoch === 'string') {
        options.onEpochChange?.(message.epoch);
        const config: unknown = Reflect.get(globalThis, STUDIO_DEVTOOLS_GLOBAL_CONFIG_KEY);
        if (typeof config === 'object' && config !== null) {
          Object.assign(config, { FLUO_STUDIO_EPOCH: message.epoch });
        }
      }
      reloadDocument ||= 'reload' in message && message.reload === true;
      desiredGeneration += 1;
      vite.ws.send({
        type: 'custom',
        event: 'fluo:server-status',
        data: {
          status: 'restarting',
          generation: desiredGeneration,
          reason: reloadDocument
            ? 'Shared server/client graph changed; reloading after readiness.'
            : 'Server graph changed; retaining document.',
        },
      });
      restartInFlight = restartInFlight.then(processRestarts);
    }
  };
  process.on('message', onMessage);

  try {
    const entry = resolveViteModule(findProject(projectDirectory, 'dev'));
    const viteModule: typeof import('vite') = await import(pathToFileURL(entry).href);
    if (!stopping) {
      vite = await viteModule.createServer({
        appType: 'custom',
        configFile: join(projectDirectory, 'vite.server.config.ts'),
        configLoader: 'runner',
        root: projectDirectory,
        server: {
          middlewareMode: true,
          watch: {
            ignored: [
              join(projectDirectory, '.env'),
              join(projectDirectory, 'vite.client.config.ts'),
              join(projectDirectory, 'vite.server.config.ts'),
            ],
          },
          ws: { server: gateway },
        },
      });
      vite.watcher.on('change', (file) => {
        try {
          process.send?.({
            type: 'fluo:react-vite-hmr-observed',
            file: file.split(sep).join('/'),
            digest: createHash('sha256').update(readFileSync(file)).digest('hex'),
          });
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
        }
      });
      await vite.transformRequest('/src/entry-client.tsx');
      await vite.waitForRequestsIdle();
      attemptedGeneration = desiredGeneration;
      await bootstrap();
    }
    if (!stopping) await interrupted;
  } catch (error) {
    stderr.write(`[fluo] React dev startup failed: ${String(error)}\n`);
    exitCode = 1;
  } finally {
    stopping = true;
    appUrl = undefined;
    await restartInFlight;
    try {
      await closeApp?.();
    } catch (error) {
      stderr.write(`[fluo] React dev application shutdown failed: ${String(error)}\n`);
      exitCode = 1;
    }
    try {
      await vite?.close();
    } catch (error) {
      stderr.write(`[fluo] React dev Vite shutdown failed: ${String(error)}\n`);
      exitCode = 1;
    }
    try {
      if (gateway.listening) {
        await new Promise<void>((resolve, reject) => gateway.close((error) => (error ? reject(error) : resolve())));
      }
    } catch (error) {
      stderr.write(`[fluo] React dev HTTP shutdown failed: ${String(error)}\n`);
      exitCode = 1;
    }
    signals.off('SIGINT', onSignal);
    signals.off('SIGTERM', onSignal);
    process.off('message', onMessage);
    Reflect.deleteProperty(process, Symbol.for('fluo:react-server-files'));
  }

  return exitCode;
}
