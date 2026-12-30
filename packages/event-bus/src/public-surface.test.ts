import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { describe, expect, it } from 'vitest';

import * as eventBus from './index.js';
import * as integration from './integration.js';
import * as redisEventBus from './transports/redis-transport.js';

describe('@fluojs/event-bus root barrel public surface', () => {
  it('keeps the documented root exports stable for 0.x governance', () => {
    expect(eventBus).toHaveProperty('EventBusModule');
    expect(eventBus).toHaveProperty('EventBusService');
    expect(eventBus).not.toHaveProperty('EventBusLifecycleService');
    expect(eventBus).not.toHaveProperty('EVENT_BUS');
    expect(eventBus).not.toHaveProperty('createEventBusModule');
    expect(eventBus).not.toHaveProperty('createEventBusProviders');
    expect(eventBus).not.toHaveProperty('EVENT_BUS_OPTIONS');
    expect(eventBus).toHaveProperty('OnEvent');
    expect(eventBus).toHaveProperty('createEventBusPlatformStatusSnapshot');
    expect(eventBus).not.toHaveProperty('defineEventHandlerMetadata');
    expect(eventBus).not.toHaveProperty('getEventHandlerMetadata');
    expect(eventBus).not.toHaveProperty('getEventHandlerMetadataEntries');
    expect(eventBus).not.toHaveProperty('eventBusMetadataSymbol');
    expect(Object.keys(eventBus).sort()).toMatchSnapshot();
  });

  it('keeps Redis transport and first-party integration isolated behind documented subpaths', () => {
    expect(eventBus).not.toHaveProperty('RedisEventBusTransport');
    expect(redisEventBus).toHaveProperty('RedisEventBusTransport');
    expect(eventBus).not.toHaveProperty('EVENT_BUS_SHUTDOWN_COORDINATOR');
    expect(integration).toHaveProperty('EVENT_BUS_SHUTDOWN_COORDINATOR');

    const packageJson = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
      exports: Record<string, { import: string; types: string }>;
    };

    expect(packageJson.exports).toEqual({
      '.': {
        import: './dist/index.js',
        types: './dist/index.d.ts',
      },
      './redis': {
        import: './dist/transports/redis-transport.js',
        types: './dist/transports/redis-transport.d.ts',
      },
      './integration': {
        import: './dist/integration.js',
        types: './dist/integration.d.ts',
      },
    });
  });

  it('resolves the published root, Redis and integration JavaScript and declarations', () => {
    const packageRoot = resolve(import.meta.dirname, '..');
    const entries = [
      ['@fluojs/event-bus', 'dist/index', Object.keys(eventBus).sort()],
      ['@fluojs/event-bus/redis', 'dist/transports/redis-transport', Object.keys(redisEventBus).sort()],
      ['@fluojs/event-bus/integration', 'dist/integration', Object.keys(integration).sort()],
    ] as const;
    const fixture = resolve(packageRoot, 'public-surface-consumer.ts');
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ESNext,
    };
    const host = ts.createCompilerHost(options);
    for (const [specifier, target, names] of entries) {
      const output = execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          `
        const api = await import(${JSON.stringify(specifier)});
        process.stdout.write(JSON.stringify({ url: import.meta.resolve(${JSON.stringify(specifier)}), names: Object.keys(api).sort() }));
      `,
        ],
        { cwd: packageRoot, encoding: 'utf8', env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' } },
      );
      expect(JSON.parse(output)).toEqual({ url: pathToFileURL(resolve(packageRoot, `${target}.js`)).href, names });
      expect(
        ts.resolveModuleName(specifier, fixture, options, host, undefined, undefined, ts.ModuleKind.ESNext)
          .resolvedModule?.resolvedFileName,
      ).toBe(resolve(packageRoot, `${target}.d.ts`));
    }
    const source = `
      import type {
        EventBusService, EventBusModuleOptions, EventBusTransport, EventDeliveryOutcome,
        EventDeliveryStatus, EventDeliveryTarget, EventPublishOptions, EventPublishResult,
        EventPublishSettlement, EventType,
      } from '@fluojs/event-bus';
      import type { RedisEventBusTransportOptions } from '@fluojs/event-bus/redis';
      import type { EventBusShutdownCoordinator } from '@fluojs/event-bus/integration';
      type Assert<T extends true> = T;
      type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
      type Publish = Assert<Equal<ReturnType<EventBusService['publish']>, Promise<EventPublishResult>>>;
      type Target = Assert<Equal<EventDeliveryTarget['kind'], 'handler' | 'transport'>>;
      type Outcome = Assert<EventDeliveryOutcome extends EventDeliveryStatus ? true : false>;
      type Completion = Assert<Equal<Extract<EventPublishResult, { status: 'background' }>['completion'], Promise<EventPublishSettlement>>>;
      type Timeout = Assert<Equal<Extract<EventDeliveryStatus, { status: 'timed-out' }>['timeoutMs'], number>>;
      type Cancelled = Assert<Equal<Extract<EventDeliveryStatus, { status: 'cancelled' }>['started'], boolean>>;
      type Transport = Pick<EventBusTransport, 'publish' | 'subscribe' | 'close'>;
      type Options = Pick<EventPublishOptions, 'signal' | 'timeoutMs' | 'waitForHandlers'>;
      type Module = Pick<EventBusModuleOptions, 'global' | 'publish' | 'shutdown' | 'transport'>;
      type Coordinator = EventBusShutdownCoordinator['adoptShutdownDeadline'];
      type Redis = RedisEventBusTransportOptions;
      type Event = EventType;
      // @ts-expect-error Redis transport options belong to the Redis subpath only
      import type { RedisEventBusTransportOptions as RootRedis } from '@fluojs/event-bus';
      // @ts-expect-error integration coordinator belongs to the integration subpath only
      import type { EventBusShutdownCoordinator as RootCoordinator } from '@fluojs/event-bus';
      // @ts-expect-error removed interface
      import type { EventBus } from '@fluojs/event-bus';
      // @ts-expect-error removed interface
      import type { EventBusWithResults } from '@fluojs/event-bus';
    `;
    const original = host.getSourceFile;
    host.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
      path === fixture
        ? ts.createSourceFile(path, source, languageVersion, true)
        : original(path, languageVersion, onError, shouldCreateNewSourceFile);
    expect(
      ts
        .getPreEmitDiagnostics(ts.createProgram([fixture], options, host))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    ).toEqual([]);
  }, 30_000);
});
