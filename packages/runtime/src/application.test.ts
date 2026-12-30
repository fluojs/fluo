import { createNodeTestApplication, startNodeTestApplication } from './test-support/application.js';
import { randomUUID } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { Inject, Scope } from '@fluojs/core';
import type { Container } from '@fluojs/di';
import {
  Controller,
  type Converter,
  createSecurityHeadersMiddleware,
  type FrameworkRequest,
  type FrameworkResponse,
  FromBody,
  FromCookie,
  FromQuery,
  Get,
  type HttpApplicationAdapter,
  Post,
  type RequestContext,
  RequestDto,
  type RequestObserver,
  Sse,
  type SseMessage,
  SseResponse,
  UseInterceptors,
  Version,
  VersioningType,
} from '@fluojs/http';
import { Exclude, Expose, SerializerInterceptor } from '@fluojs/serialization';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FluoFactory, defineModule } from './bootstrap.js';
import { ModuleInjectionMetadataError } from './errors.js';
import { HealthModule } from './health/health.js';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import {
  COMPILED_MODULES,
  HTTP_APPLICATION_ADAPTER,
  RUNTIME_CLEANUP_REGISTRATION,
  RUNTIME_CONTAINER,
} from './tokens.js';
import type {
  ApplicationLogger,
  CompiledModule,
  ExceptionFilterContext,
  ExceptionFilterHandler,
  OnApplicationBootstrap,
  OnModuleInit,
  RuntimeCleanupRegistration,
} from './types.js';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

type TestCloseable = {
  close(signal?: string): Promise<void>;
};

const teardownCallbacks: Array<() => Promise<void>> = [];

function registerAppForCleanup<T extends TestCloseable>(app: T): T {
  teardownCallbacks.push(async () => {
    try {
      await app.close();
    } catch {}
  });

  return app;
}

function registerResponseForCleanup<T extends Response>(response: T): T {
  teardownCallbacks.push(async () => {
    try {
      await response.body?.cancel();
    } catch {}
  });

  return response;
}

async function fetchForTest(...args: Parameters<typeof fetch>): Promise<Response> {
  return registerResponseForCleanup(await fetch(...args));
}

async function resolveNodeApplicationAdapter(app: Awaited<ReturnType<typeof createNodeTestApplication>>) {
  const adapter = await app.get(HTTP_APPLICATION_ADAPTER);

  if (!(adapter instanceof NodeHttpApplicationAdapter)) {
    throw new Error('Expected the test application to use the Node HTTP adapter.');
  }

  return adapter;
}

async function resolveNodeApplicationUrl(app: Awaited<ReturnType<typeof createNodeTestApplication>>): Promise<string> {
  const adapter = await resolveNodeApplicationAdapter(app);
  return adapter.getListenTarget().url;
}

async function resolveNodeApplicationPort(app: Awaited<ReturnType<typeof createNodeTestApplication>>): Promise<number> {
  const adapter = await resolveNodeApplicationAdapter(app);
  const address = adapter.getServer().address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve the bound test port.');
  }

  return address.port;
}

afterEach(async () => {
  while (teardownCallbacks.length > 0) {
    await teardownCallbacks.pop()?.();
  }
});

const TEST_TLS_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDBbj6DdMPNvDMr
yNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4PEgAic+840rq
tyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEBC7IWph1sKGcC
iRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk7/3R0hqkiF5x
k/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCyuW/sQMYSglan
T2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5sGM/bE4y3pgj2
kQXpbdUnAgMBAAECggEAT8yIc7kPMmgrACw5YLGOxuhbqb3/51r+s1PIC9/B14IQ
VCejxsrejp6EGe6tBZZmOu47kiVIk5d9h7mIsIZTJDnTQjLOtGTfXTYb3nldFdqJ
exoa3JnCr18FFhIGbAinSUQm81sSllVQseYYy9xnOMqFAv27lFTZwKr3yUEtvJ9h
oYqq5/yRNwwR1AT6lfWgSJa5S9cvs9YHK4k2XCnhKTqWkQ3Bh9awKy83142r1FWy
rXk3IUwNaNAgRHSEw/9MGbcM6it+l55XjwzEBP/lI+DdDzhRhKgp3QsM/v26eHRl
CwP0NA4d4i1m2kcT8dvtSTxrnwbylSxhVRDYXrsOMQKBgQDn+f9I9LlQJdGPWRda
0YiyZtQZTGYfG/ZJvHPvhLA37rAfV7MGDqKgn22FJPJHT9vE+wVkUT531VErKKlO
dOv6GIz/C3AolVTOTDKxTZnFkicxy4J7pZYHPRo8mIVGFlsKsPQVPz63UZMUkbR6
0HkgcihnxKKlYFb+az7hNvPZbwKBgQDVdlglrw9jGreXtGplZLapsTmAc+GuL17R
fqY4/aXNul0k6MNlSrm2/cUm/KI8AsHvRn2tvdFJnM1drmzEpTvcFx5a9N2F5HOU
N1smlv31RT5B0XqoHTB7df2+zVeAGGcpDY8n27KI9/zigVdVQR/aR+fR7CFfNhCv
sI8PQUkzyQKBgQDWKHckjEF0m6VuuGoWPvD6+nF+9Ygl2jOyeRdzHUVuLZ5NITK2
OdargOOkEqrVaQVUQgYFSffou3eW54/+TXT5S6cHYjDmVo6XccMu6pw2yKoEj4Pj
0MfD4QYSwR/wx3y/TwPXha7JoLavO6Cp7UKV0K46tk8Na/aEJNBFLO1MYwKBgElV
jfTsTnn6rMYmikLpNcPYieuyY/8GcSnBu/NqWLLz6poKiU5cPK88QaYiNs4tGFlO
u1CcHLGQeBFOIjnwlj8HhjszUoN0N6zc06jPSNIhhsDv6Zal6IkRwSnyu7PbLl2x
NdQ4qv5ZS/y4+LrmU74W4/J/j/t4xITHQG66PB7ZAoGANNL4daB3T46IElDHnCbl
j4hWQezWEMRCf4Ruqy24peC4Y8CXMaGA0oN6auePuTdLmGYa9nDn0J77rMqLIG7+
v8OLobYRGfklwPOBs5puVFTEgihMq7Ejh2r9HhoRiCAZS5hIirS08BgrAskgVw9P
dM+3fSZauOH3r+7JXAvrtMo=
-----END PRIVATE KEY-----`;

const TEST_TLS_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIICpDCCAYwCCQCAEWnETUdMHDANBgkqhkiG9w0BAQsFADAUMRIwEAYDVQQDDAkx
MjcuMC4wLjEwHhcNMjYwMzE4MDEzNTQ2WhcNMjYwMzE5MDEzNTQ2WjAUMRIwEAYD
VQQDDAkxMjcuMC4wLjEwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDB
bj6DdMPNvDMryNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4
PEgAic+840rqtyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEB
C7IWph1sKGcCiRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk
7/3R0hqkiF5xk/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCy
uW/sQMYSglanT2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5s
GM/bE4y3pgj2kQXpbdUnAgMBAAEwDQYJKoZIhvcNAQELBQADggEBAJhOoDgzUsiV
XE0p5DznahRbv85K05BS6iXfMRnjgHziJyED0h6dD3vpFTnQLW9I7SQeMA21sZPx
MNm+gL8/Jq2G2CGwx0naD9bsTFYboWhBk+SuQVj8f7g8xM7ya2nB8AJg07/n3VD5
NJFlJnyXlpchaxikKeaLWWGJCzPosbqUDdS5Y9S3VkqxM3na4Z+04qLaLQSEEpSi
WZWkDdOMceoMbJC0CpyVtWCW7mKKFOwL/yEtmJ0Uw0aaHwFOEj9+FQUPYjThCcbz
fHFvqyh6pXZV7XKcPxCTNuIw2rpw2WqY5/H+lTmUFmSXieFZAAMRueGH8Y5trCHU
JNCDpGwh8us=
-----END CERTIFICATE-----`;

async function requestHttps(url: string): Promise<{ body: string; statusCode: number }> {
  return await new Promise((resolve, reject) => {
    const request = httpsRequest(url, { rejectUnauthorized: false }, (response) => {
      const chunks: Buffer[] = [];

      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        resolve({
          body: Buffer.concat(chunks).toString('utf8'),
          statusCode: response.statusCode ?? 0,
        });
      });
      response.on('error', reject);
    });

    request.on('error', reject);
    request.end();
  });
}

describe('bootstrapApplication', () => {
  it('runs lifecycle hooks in deterministic order and supports explicit close', async () => {
    const events: string[] = [];
    const adapter: HttpApplicationAdapter = {
      async close(signal) {
        events.push(`adapter:close:${signal ?? 'none'}`);
      },
      async listen() {
        events.push('adapter:listen');
      },
    };

    class AppService {
      onApplicationBootstrap() {
        events.push('app:bootstrap');
      }

      onApplicationShutdown(signal?: string) {
        events.push(`app:shutdown:${signal ?? 'none'}`);
      }

      onModuleDestroy() {
        events.push('module:destroy');
      }

      onModuleInit() {
        events.push('module:init');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    expect(events).toEqual(['module:init', 'app:bootstrap']);
    expect(app.state).toBe('bootstrapped');

    await app.listen();

    expect(events).toEqual(['module:init', 'app:bootstrap', 'adapter:listen']);
    expect(app.state).toBe('ready');

    await app.close('SIGTERM');
    await app.close('SIGTERM');

    expect(events).toEqual([
      'module:init',
      'app:bootstrap',
      'adapter:listen',
      'module:destroy',
      'app:shutdown:SIGTERM',
      'adapter:close:SIGTERM',
    ]);
    expect(app.state).toBe('closed');
  });

  it('keeps failed shutdown terminal while retrying only incomplete cleanup', async () => {
    const events: string[] = [];
    let failClose = true;

    const adapter: HttpApplicationAdapter = {
      async close(signal) {
        events.push(`adapter:close:${signal ?? 'none'}`);

        if (failClose) {
          failClose = false;
          throw new Error('close failed');
        }
      },
      async listen() {
        events.push('adapter:listen');
      },
    };

    class AppService {
      onApplicationShutdown(signal?: string) {
        events.push(`app:shutdown:${signal ?? 'none'}`);
      }

      onModuleDestroy() {
        events.push('module:destroy');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    // Given: a ready application whose adapter fails its first shutdown attempt.
    await app.listen();
    await app.get(AppService);

    // When: shutdown tears down lifecycle resources but adapter cleanup fails.
    await expect(app.close('SIGTERM')).rejects.toThrow('close failed');

    // Then: normal use stays terminal and retry runs only the incomplete adapter phase.
    expect(app.state).toBe('ready');
    await expect(app.listen()).rejects.toThrow('Application cannot listen after it has been closed.');
    await expect(app.get(AppService)).rejects.toThrow(
      'Application cannot resolve providers after shutdown has started.',
    );
    await expect(app.close('SIGTERM')).resolves.toBeUndefined();
    expect(app.state).toBe('closed');
    expect(events).toEqual([
      'adapter:listen',
      'module:destroy',
      'app:shutdown:SIGTERM',
      'adapter:close:SIGTERM',
      'adapter:close:SIGTERM',
    ]);
  });

  it('rejects Application.get() as soon as shutdown starts while teardown is pending', async () => {
    const closeCanFinish = createDeferred<void>();
    const adapter: HttpApplicationAdapter = {
      async close() {
        await closeCanFinish.promise;
      },
      async listen() {},
    };

    class AppService {}
    class AppModule {}
    defineModule(AppModule, {
      providers: [AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    await app.get(AppService);

    // Given: application teardown is blocked after close has started.
    const closePromise = app.close('SIGTERM');
    expect(app.state).toBe('bootstrapped');

    // When: a caller resolves an already-cached provider during pending teardown.
    const resolution = app.get(AppService);

    // Then: shutdown admission rejects the lookup before teardown settles.
    try {
      await expect(resolution).rejects.toThrow('Application cannot resolve providers after shutdown has started.');
    } finally {
      closeCanFinish.resolve();
      await closePromise;
    }
  });

  it('rejects new dispatches during pending shutdown without interrupting an admitted dispatch', async () => {
    const adapterCloseStarted = createDeferred<void>();
    const closeCanFinish = createDeferred<void>();
    const dispatchCanFinish = createDeferred<void>();
    const dispatchStarted = createDeferred<void>();
    const adapter: HttpApplicationAdapter = {
      async close() {
        adapterCloseStarted.resolve();
        await closeCanFinish.promise;
      },
      async listen() {},
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const dispatch = vi.spyOn(app.dispatcher, 'dispatch').mockImplementation(async () => {
      if (dispatch.mock.calls.length === 1) {
        dispatchStarted.resolve();
        await dispatchCanFinish.promise;
      }
    });

    // Given: one request was admitted before shutdown and is still draining.
    const admittedDispatch = app.dispatch({} as FrameworkRequest, {} as FrameworkResponse);
    await dispatchStarted.promise;

    // When: close begins and has reached the adapter-owned pending teardown stage.
    const closePromise = app.close('SIGTERM');
    await adapterCloseStarted.promise;

    // Then: new direct dispatches reject while the already-admitted dispatch drains.
    try {
      await expect(app.dispatch({} as FrameworkRequest, {} as FrameworkResponse)).rejects.toThrow(
        'Application cannot dispatch after shutdown has started.',
      );
      expect(dispatch).toHaveBeenCalledTimes(1);

      dispatchCanFinish.resolve();
      await admittedDispatch;
    } finally {
      closeCanFinish.resolve();
      await closePromise;
    }
  });

  it('rejects dispatches after a failed shutdown without changing close retry ownership', async () => {
    let failClose = true;
    const adapter: HttpApplicationAdapter = {
      async close() {
        if (failClose) {
          failClose = false;
          throw new Error('close failed');
        }
      },
      async listen() {},
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const dispatch = vi.spyOn(app.dispatcher, 'dispatch');

    await expect(app.close('SIGTERM')).rejects.toThrow('close failed');
    await expect(app.dispatch({} as FrameworkRequest, {} as FrameworkResponse)).rejects.toThrow(
      'Application cannot dispatch after shutdown has started.',
    );
    expect(dispatch).not.toHaveBeenCalled();

    await app.close('SIGTERM');
  });

  it('rejects dispatches after successful shutdown', async () => {
    const adapter: HttpApplicationAdapter = {
      async close() {},
      async listen() {},
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const dispatch = vi.spyOn(app.dispatcher, 'dispatch');

    await app.close('SIGTERM');

    await expect(app.dispatch({} as FrameworkRequest, {} as FrameworkResponse)).rejects.toThrow(
      'Application cannot dispatch after shutdown has started.',
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('rejects Application.get() when shutdown starts during provider resolution', async () => {
    const resolutionStarted = createDeferred<void>();
    const providerCanResolve = createDeferred<void>();
    const closeCanFinish = createDeferred<void>();
    const SERVICE_TOKEN = Symbol('delayed-application-service');
    const service = { status: 'resolved' };
    const adapter: HttpApplicationAdapter = {
      async close() {
        await closeCanFinish.promise;
      },
      async listen() {},
    };

    class AppModule {}
    defineModule(AppModule, {
      providers: [
        {
          provide: SERVICE_TOKEN,
          scope: 'transient',
          useFactory: async () => {
            resolutionStarted.resolve();
            await providerCanResolve.promise;
            return service;
          },
        },
      ],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    // Given: provider resolution was admitted before application shutdown.
    const resolution = app.get(SERVICE_TOKEN);
    await resolutionStarted.promise;

    // When: shutdown starts before the provider settles.
    const closePromise = app.close('SIGTERM');
    providerCanResolve.resolve();

    // Then: the post-resolution admission check rejects the stale result.
    try {
      await expect(resolution).rejects.toThrow('Application cannot resolve providers after shutdown has started.');
    } finally {
      closeCanFinish.resolve();
      await closePromise;
    }
  });

  it('shares the same in-flight startup across overlapping listen() calls', async () => {
    const listenCanFinish = createDeferred<void>();
    const events: string[] = [];
    const adapter: HttpApplicationAdapter = {
      async close(signal) {
        events.push(`adapter:close:${signal ?? 'none'}`);
      },
      async listen() {
        events.push('adapter:listen:start');
        await listenCanFinish.promise;
        events.push('adapter:listen:end');
      },
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    const firstListen = app.listen();
    const secondListen = app.listen();

    await vi.waitFor(() => {
      expect(events).toEqual(['adapter:listen:start']);
    });
    expect(app.state).toBe('bootstrapped');

    listenCanFinish.resolve();

    await expect(Promise.all([firstListen, secondListen])).resolves.toEqual([undefined, undefined]);
    expect(app.state).toBe('ready');
    expect(events).toEqual(['adapter:listen:start', 'adapter:listen:end']);
  });

  it('does not let a delayed listen transition back to ready after close starts', async () => {
    const listenCanFinish = createDeferred<void>();
    const events: string[] = [];
    const adapter: HttpApplicationAdapter = {
      async close(signal) {
        events.push(`adapter:close:${signal ?? 'none'}`);
      },
      async listen() {
        events.push('adapter:listen:start');
        await listenCanFinish.promise;
        events.push('adapter:listen:end');
      },
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    const listenPromise = app.listen();
    const closePromise = app.close('SIGTERM');

    listenCanFinish.resolve();

    await expect(listenPromise).rejects.toThrow('Application startup was interrupted by shutdown.');
    await expect(closePromise).resolves.toBeUndefined();

    expect(app.state).toBe('closed');
    expect(events).toEqual(['adapter:listen:start', 'adapter:listen:end', 'adapter:close:SIGTERM']);
  });

  it('awaits runtime cleanup callbacks before later shutdown phases and retries failed cleanup', async () => {
    const events: string[] = [];
    const cleanupCanFinish = createDeferred<void>();
    const cleanupStarted = createDeferred<void>();
    const cleanupFailure = new Error('runtime cleanup failed');
    let failCleanup = true;
    const adapter: HttpApplicationAdapter = {
      async close() {
        events.push('adapter:close');
      },
      async listen() {},
    };

    @Inject(RUNTIME_CLEANUP_REGISTRATION)
    class RuntimeCleanupProbe implements OnModuleInit {
      constructor(private readonly registerCleanup: RuntimeCleanupRegistration) {}

      onModuleInit() {
        this.registerCleanup(() => {
          events.push('runtime:waiting:start');
          cleanupStarted.resolve();

          return cleanupCanFinish.promise.then(() => {
            events.push('runtime:waiting:end');
          });
        });
        this.registerCleanup(() => {
          events.push('runtime:failing');

          if (failCleanup) {
            failCleanup = false;
            throw cleanupFailure;
          }
        });
        this.registerCleanup(() => {
          events.push('runtime:after-failure');
        });
      }
    }

    class AppService {
      onApplicationShutdown() {
        events.push('application:shutdown');
      }

      onModuleDestroy() {
        events.push('module:destroy');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [RuntimeCleanupProbe, AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    const closePromise = app.close('SIGTERM');

    try {
      await cleanupStarted.promise;
      expect(events).toEqual(['runtime:waiting:start']);

      cleanupCanFinish.resolve();

      await expect(closePromise).rejects.toBe(cleanupFailure);
      expect(events).toEqual([
        'runtime:waiting:start',
        'runtime:waiting:end',
        'runtime:failing',
        'runtime:after-failure',
        'module:destroy',
        'application:shutdown',
        'adapter:close',
      ]);

      await expect(app.close('SIGTERM')).resolves.toBeUndefined();
      expect(events).toEqual([
        'runtime:waiting:start',
        'runtime:waiting:end',
        'runtime:failing',
        'runtime:after-failure',
        'module:destroy',
        'application:shutdown',
        'adapter:close',
        'runtime:failing',
      ]);
    } finally {
      cleanupCanFinish.resolve();
      await closePromise.catch(() => undefined);
    }
  });

  it.each(['application', 'context'] as const)(
    'close: %s repeated cleanup failures retry only unfinished registrations in order',
    async (shell) => {
      const events: string[] = [];
      const firstFailure = new Error('first registration failed');
      const secondFailure = new Error('second registration failed');
      let firstAttempts = 0;
      let secondAttempts = 0;

      @Inject(RUNTIME_CLEANUP_REGISTRATION)
      class RuntimeCleanupProbe implements OnModuleInit {
        constructor(private readonly registerCleanup: RuntimeCleanupRegistration) {}

        onModuleInit() {
          this.registerCleanup(() => {
            events.push('first');
            if (++firstAttempts === 1) {
              throw firstFailure;
            }
          });
          this.registerCleanup(async () => {
            events.push('fulfilled');
          });
          this.registerCleanup(async () => {
            events.push('second');
            if (++secondAttempts <= 2) {
              throw secondFailure;
            }
          });
          this.registerCleanup(() => {
            events.push('void');
          });
        }
      }
      class AppModule {}
      defineModule(AppModule, { providers: [RuntimeCleanupProbe] });
      const app = registerAppForCleanup(
        shell === 'application'
          ? await FluoFactory.create(AppModule, { adapter: { async listen() {}, async close() {} } })
          : await FluoFactory.createApplicationContext(AppModule),
      );

      const initial = await app.close().catch((error: unknown) => error);

      expect(initial).toBeInstanceOf(AggregateError);
      expect((initial as AggregateError).errors).toEqual([firstFailure, secondFailure]);
      expect(events).toEqual(['first', 'fulfilled', 'second', 'void']);
      await expect(app.close()).rejects.toBe(secondFailure);
      expect(events).toEqual(['first', 'fulfilled', 'second', 'void', 'first', 'second']);
      await expect(app.close()).resolves.toBeUndefined();
      await expect(app.close()).resolves.toBeUndefined();
      expect(events).toEqual(['first', 'fulfilled', 'second', 'void', 'first', 'second', 'second']);
    },
  );

  it.each(['application', 'context'] as const)(
    'close: %s duplicate callback registrations preserve independent completion and removal',
    async (shell) => {
      const failure = new Error('duplicate registration failed');
      let calls = 0;
      const cleanup = () => {
        if (++calls === 2) {
          throw failure;
        }
      };

      @Inject(RUNTIME_CLEANUP_REGISTRATION)
      class RuntimeCleanupProbe implements OnModuleInit {
        constructor(private readonly registerCleanup: RuntimeCleanupRegistration) {}

        onModuleInit() {
          const remove = this.registerCleanup(cleanup);
          this.registerCleanup(cleanup);
          this.registerCleanup(cleanup);
          remove();
          remove();
        }
      }
      class AppModule {}
      defineModule(AppModule, { providers: [RuntimeCleanupProbe] });
      const create = async () =>
        registerAppForCleanup(
          shell === 'application'
            ? await FluoFactory.create(AppModule, { adapter: { async listen() {}, async close() {} } })
            : await FluoFactory.createApplicationContext(AppModule),
        );
      const first = await create();
      const second = await create();

      await expect(first.close()).rejects.toBe(failure);

      expect(calls).toBe(2);
      await expect(first.close()).resolves.toBeUndefined();
      expect(calls).toBe(3);
      await expect(second.close()).resolves.toBeUndefined();
      expect(calls).toBe(5);
    },
  );

  it('aggregates runtime cleanup failures while continuing later callbacks', async () => {
    const events: string[] = [];
    const firstFailure = new Error('first runtime cleanup failed');
    const secondFailure = new Error('second runtime cleanup failed');
    const secondFailurePromise = Promise.reject(secondFailure);
    void secondFailurePromise.catch(() => undefined);
    const adapter: HttpApplicationAdapter = {
      async close() {
        events.push('adapter:close');
      },
      async listen() {},
    };

    @Inject(RUNTIME_CLEANUP_REGISTRATION)
    class RuntimeCleanupProbe implements OnModuleInit {
      constructor(private readonly registerCleanup: RuntimeCleanupRegistration) {}

      onModuleInit() {
        this.registerCleanup(() => {
          events.push('runtime:first-failure');
          throw firstFailure;
        });
        this.registerCleanup(() => {
          events.push('runtime:second-failure');
          return secondFailurePromise;
        });
        this.registerCleanup(() => {
          events.push('runtime:after-failures');
        });
      }
    }

    class AppService {
      onApplicationShutdown() {
        events.push('application:shutdown');
      }

      onModuleDestroy() {
        events.push('module:destroy');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [RuntimeCleanupProbe, AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const closeError = await app.close('SIGTERM').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(closeError).toBeInstanceOf(AggregateError);
    if (closeError instanceof AggregateError) {
      expect(closeError.errors).toEqual([firstFailure, secondFailure]);
    }
    expect(events).toEqual([
      'runtime:first-failure',
      'runtime:second-failure',
      'runtime:after-failures',
      'module:destroy',
      'application:shutdown',
      'adapter:close',
    ]);
  });

  it('retries only a failed shutdown hook without repeating completed adapter cleanup', async () => {
    const events: string[] = [];
    let failShutdown = true;

    class AppService {
      onModuleDestroy() {
        events.push('module:destroy');
      }

      onApplicationShutdown() {
        events.push('app:shutdown');

        if (failShutdown) {
          failShutdown = false;
          throw new Error('shutdown hook failed');
        }
      }
    }

    const adapter: HttpApplicationAdapter = {
      async close() {
        events.push('adapter:close');
      },
      async listen() {},
    };

    class AppModule {}
    defineModule(AppModule, {
      providers: [AppService],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );

    // Given: a shutdown hook that fails before later teardown phases complete.
    // When: the first close attempt reports the hook failure.
    await expect(app.close('SIGTERM')).rejects.toThrow('shutdown hook failed');

    // Then: the application remains terminal and retry runs only the failed hook.
    expect(app.state).toBe('bootstrapped');
    await expect(app.listen()).rejects.toThrow('Application cannot listen after it has been closed.');
    await expect(app.close('SIGTERM')).resolves.toBeUndefined();
    expect(events).toEqual(['module:destroy', 'app:shutdown', 'adapter:close', 'module:destroy', 'app:shutdown']);
  });

  it('preserves the original startup failure when adapter close also fails during bootstrap cleanup', async () => {
    const loggerEvents: string[] = [];
    const logger: ApplicationLogger = {
      debug() {},
      error(message, error, context) {
        loggerEvents.push(`error:${context}:${message}:${error instanceof Error ? error.message : String(error)}`);
      },
      log() {},
      warn() {},
    };

    const adapter: HttpApplicationAdapter = {
      async close() {
        throw new Error('adapter close failed');
      },
      async listen() {
        throw new Error('listen failed');
      },
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
        logger,
      }),
    );

    await expect(app.listen()).rejects.toThrow('listen failed');
    expect(loggerEvents).toContain('error:FluoApplication:Failed to start the HTTP adapter.:listen failed');
  });

  it('disposes container-managed instances when the application closes', async () => {
    class DisposableResource {
      destroyed = false;

      onDestroy() {
        this.destroyed = true;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [DisposableResource],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const resource = await app.container.resolve(DisposableResource);

    await app.close('SIGTERM');

    expect(resource.destroyed).toBe(true);
  });

  it('injects real runtime tokens before OnModuleInit runs', async () => {
    const adapter: HttpApplicationAdapter = {
      async close() {},
      async listen() {},
    };

    @Inject(RUNTIME_CONTAINER, COMPILED_MODULES, HTTP_APPLICATION_ADAPTER)
    class RuntimeTokenProbe implements OnModuleInit, OnApplicationBootstrap {
      seenCompiledModules: readonly CompiledModule[] = [];
      seenContainer: Container | undefined;
      seenAdapter: HttpApplicationAdapter | undefined;
      sawRootModule = false;

      constructor(
        private readonly runtimeContainer: Container,
        private readonly compiledModules: readonly CompiledModule[],
        private readonly httpAdapter: HttpApplicationAdapter,
      ) {}

      async onModuleInit(): Promise<void> {
        this.seenContainer = this.runtimeContainer;
        this.seenCompiledModules = this.compiledModules;
        this.seenAdapter = this.httpAdapter;
      }

      async onApplicationBootstrap(): Promise<void> {
        this.sawRootModule = this.compiledModules.some(
          (compiledModule: CompiledModule) => compiledModule.type === AppModule,
        );
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [RuntimeTokenProbe],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const probe = await app.container.resolve(RuntimeTokenProbe);

    expect(probe.seenContainer).toBe(app.container);
    expect(probe.seenCompiledModules.length).toBeGreaterThan(0);
    expect(probe.seenCompiledModules.some((compiledModule: CompiledModule) => compiledModule.type === AppModule)).toBe(
      true,
    );
    expect(probe.seenAdapter).toBe(adapter);
    expect(probe.sawRootModule).toBe(true);
  });

  it('creates applications through FluoFactory', async () => {
    class AppModule {}
    defineModule(AppModule, {});

    const app = await FluoFactory.create(AppModule, {});

    expect(app.rootModule).toBe(AppModule);
  });

  it('treats adapterless bootstrap as an application shell and rejects listen()', async () => {
    class AppModule {}
    defineModule(AppModule, {});

    const app = await FluoFactory.create(AppModule, {});

    await expect(app.ready()).resolves.toBeUndefined();
    await expect(app.listen()).rejects.toThrow(
      'Application cannot listen without an HTTP adapter. Provide options.adapter for HTTP startup, or use createApplicationContext() for adapterless DI-only bootstrap.',
    );
    expect(app.state).toBe('bootstrapped');

    await expect(app.close()).resolves.toBeUndefined();
    expect(app.state).toBe('closed');
  });

  it('applies global converters through FluoFactory.create()', async () => {
    class QueryNumberConverter implements Converter {
      convert(value: unknown, target: { source: string }) {
        if (target.source === 'query' && typeof value === 'string') {
          return Number(value);
        }

        return value;
      }
    }

    class SearchRequest {
      @FromQuery('id')
      id = 0;
    }

    @Controller('/search')
    class SearchController {
      @RequestDto(SearchRequest)
      @Get('/')
      list(input: SearchRequest) {
        return { id: input.id, type: typeof input.id };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SearchController],
    });

    const app = await FluoFactory.create(AppModule, {
      converters: [QueryNumberConverter],
    });

    const response = {
      committed: false,
      headers: {},
      redirect(status: number, location: string) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body: unknown) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name: string, value: string | string[]) {
        this.headers[name] = value;
      },
      setStatus(code: number) {
        this.statusCode = code;
        this.statusSet = true;
      },
      statusCode: undefined,
      statusSet: false,
    } as FrameworkResponse & { body?: unknown };

    await app.dispatch(
      {
        body: undefined,
        cookies: {},
        headers: {},
        method: 'GET',
        params: {},
        path: '/search',
        query: { id: '42' },
        raw: {},
        url: '/search?id=42',
      },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ id: 42, type: 'number' });

    await app.close();
  });

  it('creates node applications that parse JSON request bodies over HTTP', async () => {
    class CreateUserRequest {
      @FromBody('name')
      name = '';
    }

    @Controller('/users')
    class UsersController {
      @RequestDto(CreateUserRequest)
      @Post('/')
      createUser(input: CreateUserRequest) {
        return { name: input.name };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
      body: JSON.stringify({ name: 'Ada' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ name: 'Ada' });

    await app.close();
  });

  it('parses repeated query parameters as arrays in Node requests', async () => {
    @Controller('/search')
    class SearchController {
      @Get('/')
      list(_input: undefined, context: RequestContext) {
        return context.request.query;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SearchController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/search?page=1&tag=a&tag=b&tag=c`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      page: '1',
      tag: ['a', 'b', 'c'],
    });

    await app.close();
  });

  it('applies global converters through runNodeApplication()', async () => {
    class QueryNumberConverter implements Converter {
      convert(value: unknown, target: { source: string }) {
        if (target.source === 'query' && typeof value === 'string') {
          return Number(value);
        }

        return value;
      }
    }

    class SearchRequest {
      @FromQuery('id')
      id = 0;
    }

    @Controller('/search')
    class SearchController {
      @RequestDto(SearchRequest)
      @Get('/')
      list(input: SearchRequest) {
        return { id: input.id, type: typeof input.id };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SearchController],
    });

    const app = await startNodeTestApplication(AppModule, {
      converters: [QueryNumberConverter],
      cors: false,
      port: 0,
      shutdownSignals: false,
    });

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/search?id=42`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: 42, type: 'number' });

    await app.close();
  });

  it('directly constructs unregistered global converter classes through runNodeApplication()', async () => {
    let converterInstances = 0;

    class QueryNumberConverter implements Converter {
      constructor() {
        converterInstances += 1;
      }

      convert(value: unknown, target: { source: string }) {
        if (target.source === 'query' && typeof value === 'string') {
          return Number(value);
        }

        return value;
      }
    }

    class SearchRequest {
      @FromQuery('id')
      id = 0;
    }

    @Controller('/search')
    class SearchController {
      @RequestDto(SearchRequest)
      @Get('/')
      list(input: SearchRequest) {
        return { id: input.id, type: typeof input.id };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SearchController],
    });

    const app = await startNodeTestApplication(AppModule, {
      converters: [QueryNumberConverter],
      cors: false,
      port: 0,
      shutdownSignals: false,
    });

    try {
      const adapter = await app.get(HTTP_APPLICATION_ADAPTER);
      if (!(adapter instanceof NodeHttpApplicationAdapter)) {
        throw new Error('Expected the runtime Node HTTP application adapter.');
      }

      const address: AddressInfo | string | null = adapter.getServer().address();
      if (!address || typeof address === 'string') {
        throw new Error('Failed to resolve the bound test port.');
      }

      const response = await fetchForTest(`http://127.0.0.1:${String(address.port)}/search?id=42`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ id: 42, type: 'number' });
      expect(converterInstances).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('provides getServer() on the Node HTTP adapter before listen()', async () => {
    const adapter = NodeHttpApplicationAdapter.create({ port: 0 }) as { getServer?: () => unknown };

    expect(typeof adapter.getServer).toBe('function');
    expect(adapter.getServer?.()).toBeDefined();
  });

  it('preserves the raw request body for JSON and text requests when enabled', async () => {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      handleJson(_input: undefined, context: RequestContext) {
        return {
          parsed: context.request.body,
          raw: Buffer.from(context.request.rawBody ?? new Uint8Array()).toString('utf8'),
        };
      }

      @Post('/text')
      handleText(_input: undefined, context: RequestContext) {
        return {
          parsed: context.request.body,
          raw: Buffer.from(context.request.rawBody ?? new Uint8Array()).toString('utf8'),
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        rawBody: true,
      }),
    );

    await app.listen();

    const [jsonResponse, textResponse] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/webhooks/json`, {
        body: JSON.stringify({ provider: 'stripe' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/webhooks/text`, {
        body: 'ping=1',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        method: 'POST',
      }),
    ]);

    expect(jsonResponse.status).toBe(201);
    await expect(jsonResponse.json()).resolves.toEqual({
      parsed: { provider: 'stripe' },
      raw: '{"provider":"stripe"}',
    });

    expect(textResponse.status).toBe(201);
    await expect(textResponse.json()).resolves.toEqual({
      parsed: 'ping=1',
      raw: 'ping=1',
    });

    await app.close();
  });

  it('does not expose rawBody unless the Node adapter option is enabled', async () => {
    @Controller('/webhooks')
    class WebhookController {
      @Post('/json')
      handleJson(_input: undefined, context: RequestContext) {
        return {
          hasRawBody: context.request.rawBody !== undefined,
          parsed: context.request.body,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [WebhookController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/webhooks/json`, {
      body: JSON.stringify({ provider: 'stripe' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      hasRawBody: false,
      parsed: { provider: 'stripe' },
    });

    await app.close();
  });

  it('does not preserve rawBody for multipart requests', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
          hasRawBody: context.request.rawBody !== undefined,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        rawBody: true,
      }),
    );

    await app.listen();

    const form = new FormData();
    form.set('name', 'Ada');
    form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/uploads`, {
      body: form,
      method: 'POST',
    });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      body: { name: 'Ada' },
      fileCount: 1,
      hasRawBody: false,
    });

    await app.close();
  });

  it('uses maxBodySize as the Node adapter multipart total-size fallback', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        maxBodySize: 10,
        port: 0,
      }),
    );

    await app.listen();

    const form = new FormData();
    form.set('name', 'Ada Lovelace');
    form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/uploads`, {
      body: form,
      headers: { 'x-request-id': 'req-multipart-fallback' },
      method: 'POST',
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        details: undefined,
        message: 'Multipart body exceeds the maximum size of 10 bytes.',
        meta: undefined,
        requestId: 'req-multipart-fallback',
        status: 413,
      },
    });

    await app.close();
  });

  it('serves text and HTML bodies over the Node adapter without JSON quoting', async () => {
    const docsHtml = '<!doctype html><html><body>Docs</body></html>';
    const metricsBody = 'process_cpu_seconds_total 1';

    @Controller('')
    class RuntimeController {
      @Get('/docs')
      getDocs(_input: undefined, context: RequestContext) {
        context.response.setHeader('content-type', 'text/html; charset=utf-8');
        return docsHtml;
      }

      @Get('/metrics')
      getMetrics(_input: undefined, context: RequestContext) {
        context.response.setHeader('content-type', 'text/plain; version=0.0.4; charset=utf-8');
        return metricsBody;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RuntimeController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const [docsResponse, metricsResponse] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/docs`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/metrics`),
    ]);

    expect(docsResponse.status).toBe(200);
    expect(docsResponse.headers.get('content-type')).toContain('text/html');
    await expect(docsResponse.text()).resolves.toBe(docsHtml);

    expect(metricsResponse.status).toBe(200);
    expect(metricsResponse.headers.get('content-type')).toContain('text/plain');
    await expect(metricsResponse.text()).resolves.toBe(metricsBody);

    await app.close();
  });

  it('applies security headers before the response is committed', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        middleware: [createSecurityHeadersMiddleware()],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/health`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('strict-transport-security')).toBe('max-age=15552000; includeSubDomains');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(response.headers.get('x-xss-protection')).toBe('0');

    await app.close();
  });

  it('keeps the framework response statusCode in sync with Node adapter writes', async () => {
    const observedStatusCodes: number[] = [];

    @Controller('')
    class RuntimeController {
      @Get('/created')
      create(_input: undefined, context: RequestContext) {
        context.response.setStatus(201);

        return { created: true };
      }
    }

    class StatusObserver {
      onRequestFinish(context: { requestContext: RequestContext }) {
        observedStatusCodes.push(context.requestContext.response.statusCode ?? -1);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RuntimeController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        observers: [new StatusObserver()],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/created`);

    expect(response.status).toBe(201);
    expect(observedStatusCodes).toEqual([201]);
    await expect(response.json()).resolves.toEqual({ created: true });

    await app.close();
  });

  it('returns HTTP 413 when a JSON request body exceeds maxBodySize', async () => {
    class CreateUserRequest {
      @FromBody('name')
      name = '';
    }

    @Controller('/users')
    class UsersController {
      @RequestDto(CreateUserRequest)
      @Post('/')
      createUser(input: CreateUserRequest) {
        return { name: input.name };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        maxBodySize: 8,
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
      body: JSON.stringify({ name: 'Ada Lovelace' }),
      headers: { 'content-type': 'application/json', 'x-request-id': 'req-oversized-body' },
      method: 'POST',
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        details: undefined,
        message: 'Request body exceeds the size limit.',
        meta: undefined,
        requestId: 'req-oversized-body',
        status: 413,
      },
    });

    await app.close();
  });

  it('defaults to URI versioning when no versioning option is provided', async () => {
    @Version('1')
    @Controller('/users')
    class UsersController {
      @Get('/')
      listUsers() {
        return { version: 'v1' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const [versioned, unversioned] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/v1/users`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`),
    ]);

    expect(versioned.status).toBe(200);
    await expect(versioned.json()).resolves.toEqual({ version: 'v1' });
    expect(unversioned.status).toBe(404);

    await app.close();
  });

  it('supports header-based versioning in bootstrap options', async () => {
    @Controller('/users')
    class UsersController {
      @Version('1')
      @Get('/')
      listV1() {
        return { version: 'v1' };
      }

      @Version('2')
      @Get('/')
      listV2() {
        return { version: 'v2' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        versioning: {
          header: 'X-API-Version',
          type: VersioningType.HEADER,
        },
      }),
    );

    await app.listen();

    const [v1, v2, missing] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
        headers: { 'x-api-version': '1' },
      }),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
        headers: { 'X-API-Version': '2' },
      }),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`),
    ]);

    expect(v1.status).toBe(200);
    await expect(v1.json()).resolves.toEqual({ version: 'v1' });
    expect(v2.status).toBe(200);
    await expect(v2.json()).resolves.toEqual({ version: 'v2' });
    expect(missing.status).toBe(404);

    await app.close();
  });

  it('supports media-type versioning in bootstrap options', async () => {
    @Controller('/users')
    class UsersController {
      @Version('1')
      @Get('/')
      listV1() {
        return { version: 'v1' };
      }

      @Version('2')
      @Get('/')
      listV2() {
        return { version: 'v2' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        versioning: {
          key: 'v=',
          type: VersioningType.MEDIA_TYPE,
        },
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
      headers: {
        accept: 'application/json;v=2',
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ version: 'v2' });

    await app.close();
  });

  it('supports custom version extractors in bootstrap options', async () => {
    @Controller('/users')
    class UsersController {
      @Version('1')
      @Get('/')
      listV1() {
        return { version: 'v1' };
      }

      @Version('2')
      @Get('/')
      listV2() {
        return { version: 'v2' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        versioning: {
          extractor: (request) => {
            const raw = request.headers['x-custom-version'];
            return Array.isArray(raw) ? raw[0] : raw;
          },
          type: VersioningType.CUSTOM,
        },
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/users`, {
      headers: {
        'x-custom-version': '2',
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ version: 'v2' });

    await app.close();
  });

  it('runs node applications with runtime-owned defaults', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = await startNodeTestApplication(AppModule, {
      port: 0,
    });

    const url = await resolveNodeApplicationUrl(app);
    const response = await fetchForTest(`${url}/health`);
    const corsPreflight = await fetchForTest(`${url}/health`, {
      headers: { origin: 'https://example.com' },
      method: 'OPTIONS',
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    // CORS is opt-in — without explicit cors option, no CORS middleware is applied
    expect(corsPreflight.status).toBe(404);
    expect(corsPreflight.headers.get('access-control-allow-origin')).toBeNull();
    expect(log.mock.calls.some(([message]) => String(message).includes(`Listening on ${url}`))).toBe(true);

    await app.close();
    log.mockRestore();
  });

  it('reports the configured host in the startup log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      host: '127.0.0.1',
      port: 0,
    });

    const url = await resolveNodeApplicationUrl(app);
    const response = await fetchForTest(`${url}/health`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(log.mock.calls.some(([message]) => String(message).includes(`Listening on ${url}`))).toBe(true);

    await app.close();
    log.mockRestore();
  });

  it('removes registered shutdown signal listeners after close', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const signal = 'SIGTERM' as const;
    const listenersBefore = process.listeners(signal).length;
    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownSignals: [signal],
    });

    expect(process.listeners(signal).length).toBe(listenersBefore + 1);

    await app.close();

    expect(process.listeners(signal).length).toBe(listenersBefore);
  });

  it('marks signal-driven shutdown timeouts without terminating the host process directly', async () => {
    vi.useFakeTimers();

    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const originalExitCode = process.exitCode;
    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      forceExitTimeoutMs: 25,
      port: 0,
      shutdownSignals: ['SIGTERM'],
    });

    const originalClose = app.close.bind(app);
    app.close = () => new Promise<void>(() => {});

    try {
      process.emit('SIGTERM', 'SIGTERM');
      await vi.advanceTimersByTimeAsync(26);

      expect(process.exitCode).toBe(1);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Shutdown timeout exceeded after 25ms; leaving process termination to the host.'),
        ),
      ).toBe(true);
    } finally {
      app.close = originalClose;
      await app.close();
      errorLog.mockRestore();
      process.exitCode = originalExitCode;
      vi.useRealTimers();
    }
  });

  it('marks signal-driven shutdown failures without terminating the host process directly', async () => {
    const shutdownLogged = createDeferred<void>();
    const shutdownError = new Error('close failed');
    const errorLog = vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
      if (String(message).includes('Failed to shut down the application cleanly.')) {
        shutdownLogged.resolve();
      }
    });

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const originalExitCode = process.exitCode;
    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownSignals: ['SIGTERM'],
    });
    const originalClose = app.close.bind(app);
    let observedSignal: string | undefined;
    app.close = async (signal?: string) => {
      observedSignal = signal;
      throw shutdownError;
    };

    try {
      process.emit('SIGTERM', 'SIGTERM');
      await shutdownLogged.promise;

      expect(observedSignal).toBe('SIGTERM');
      expect(process.exitCode).toBe(1);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Failed to shut down the application cleanly.'),
        ),
      ).toBe(true);
    } finally {
      app.close = originalClose;
      await app.close();
      errorLog.mockRestore();
      process.exitCode = originalExitCode;
    }
  });

  it('supports https startup and reports the https listen URL', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      host: '127.0.0.1',
      https: {
        cert: TEST_TLS_CERTIFICATE,
        key: TEST_TLS_PRIVATE_KEY,
      },
      port: 0,
    });

    const port = await resolveNodeApplicationPort(app);

    const response = await requestHttps(`https://127.0.0.1:${String(port)}/health`);

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
    expect(
      log.mock.calls.some(([message]) => String(message).includes(`Listening on https://127.0.0.1:${String(port)}`)),
    ).toBe(true);

    await app.close();
    log.mockRestore();
  });

  it('reports both a friendly localhost URL and the bind target for wildcard hosts', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = await startNodeTestApplication(AppModule, {
      cors: false,
      host: '0.0.0.0',
      port: 0,
    });

    const url = await resolveNodeApplicationUrl(app);
    const response = await fetchForTest(`${url}/health`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });

    const listenEvent = log.mock.calls.find(([message]) => String(message).includes(`Listening on ${url}`));
    expect(listenEvent).toBeDefined();
    expect(String(listenEvent?.[0])).toContain('bound to');

    await app.close();
    log.mockRestore();
  });

  it('applies a global prefix to application routes and runtime-owned paths by default', async () => {
    const healthModule = HealthModule.forRoot();

    @Controller('')
    class RuntimeOwnedController {
      @Get('/docs')
      getDocs() {
        return { ok: true, route: 'docs' };
      }

      @Get('/metrics')
      getMetrics() {
        return 'process_cpu_seconds_total 1';
      }

      @Get('/openapi.json')
      getOpenApi() {
        return { openapi: '3.1.0' };
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController, RuntimeOwnedController],
      imports: [healthModule],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '/api',
        port: 0,
      }),
    );

    await app.listen();

    const [
      prefixedApp,
      unprefixedApp,
      prefixedHealth,
      prefixedReady,
      prefixedDocs,
      prefixedMetrics,
      prefixedOpenapi,
      health,
      docs,
    ] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/app/info`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/app/info`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/health`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/ready`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/docs`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/metrics`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/openapi.json`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/health`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/docs`),
    ]);

    expect(prefixedApp.status).toBe(200);
    await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });

    expect(unprefixedApp.status).toBe(404);
    expect(prefixedHealth.status).toBe(200);
    await expect(prefixedHealth.json()).resolves.toEqual({ status: 'ok' });
    expect(prefixedReady.status).toBe(200);
    await expect(prefixedReady.json()).resolves.toEqual({ status: 'ready' });
    expect(prefixedDocs.status).toBe(200);
    await expect(prefixedDocs.json()).resolves.toEqual({ ok: true, route: 'docs' });
    expect(prefixedMetrics.status).toBe(200);
    await expect(prefixedMetrics.text()).resolves.toBe('process_cpu_seconds_total 1');
    expect(prefixedOpenapi.status).toBe(200);
    await expect(prefixedOpenapi.json()).resolves.toEqual({ openapi: '3.1.0' });
    expect(health.status).toBe(404);
    expect(docs.status).toBe(404);

    await app.close();
  });

  it('supports explicit global prefix exclusions for runtime-owned paths', async () => {
    const healthModule = HealthModule.forRoot();

    @Controller('')
    class RuntimeOwnedController {
      @Get('/docs')
      getDocs() {
        return { ok: true, route: 'docs' };
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController, RuntimeOwnedController],
      imports: [healthModule],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '/api',
        globalPrefixExclude: ['/health', '/ready'],
        port: 0,
      }),
    );

    await app.listen();

    const [health, ready, prefixedHealth, prefixedReady, prefixedDocs] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/health`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/ready`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/health`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/ready`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/docs`),
    ]);

    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toEqual({ status: 'ok' });
    expect(ready.status).toBe(200);
    await expect(ready.json()).resolves.toEqual({ status: 'ready' });
    expect(prefixedHealth.status).toBe(404);
    expect(prefixedReady.status).toBe(404);
    expect(prefixedDocs.status).toBe(200);
    await expect(prefixedDocs.json()).resolves.toEqual({ ok: true, route: 'docs' });

    await app.close();
  });

  it('does not leak global-prefix path rewrites to request observers', async () => {
    const observedPaths: string[] = [];

    class PathObserver {
      onRequestFinish(context: { requestContext: { request: FrameworkRequest } }) {
        observedPaths.push(context.requestContext.request.path);
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '/api',
        observers: [new PathObserver()],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/app/info`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, route: 'app-info' });
    expect(observedPaths).toEqual(['/api/app/info']);

    await app.close();
  });

  it('supports additional global prefix exclusion patterns', async () => {
    @Controller('/internal')
    class InternalController {
      @Get('/ping')
      getPing() {
        return { ok: true, route: 'internal' };
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController, InternalController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '/api',
        globalPrefixExclude: ['/internal/*'],
        port: 0,
      }),
    );

    await app.listen();

    const [internal, prefixedInternal, prefixedApp, unprefixedApp] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/internal/ping`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/internal/ping`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/app/info`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/app/info`),
    ]);

    expect(internal.status).toBe(200);
    await expect(internal.json()).resolves.toEqual({ ok: true, route: 'internal' });
    expect(prefixedInternal.status).toBe(404);
    expect(prefixedApp.status).toBe(200);
    await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });
    expect(unprefixedApp.status).toBe(404);

    await app.close();
  });

  it('normalizes global prefix and exclusion inputs before matching routes', async () => {
    @Controller('/internal')
    class InternalController {
      @Get('/ping')
      getPing() {
        return { ok: true, route: 'internal' };
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController, InternalController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '///api//',
        globalPrefixExclude: ['//internal//*'],
        port: 0,
      }),
    );

    await app.listen();

    const [prefixedApp, internal, prefixedInternal] = await Promise.all([
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/app/info`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/internal/ping`),
      fetchForTest(`${await resolveNodeApplicationUrl(app)}/api/internal/ping`),
    ]);

    expect(prefixedApp.status).toBe(200);
    await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });
    expect(internal.status).toBe(200);
    await expect(internal.json()).resolves.toEqual({ ok: true, route: 'internal' });
    expect(prefixedInternal.status).toBe(404);

    await app.close();
  });

  it.each(['/*', '////*'])('preserves unprefixed routes with root wildcard globalPrefixExclude %s', async (pattern) => {
    @Controller()
    class AppController {
      @Get()
      getRoot() {
        return { route: 'root' };
      }

      @Get('/users/42')
      getUser() {
        return { route: 'user' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '///api//',
        globalPrefixExclude: [pattern],
        host: '127.0.0.1',
        port: 0,
      }),
    );
    const adapter = await resolveNodeApplicationAdapter(app);
    const listenerId = randomUUID();
    adapter.getServer().prependListener('request', (_request, response) => {
      response.setHeader('x-test-listener', listenerId);
    });
    await app.listen();
    const { bindTarget, url } = adapter.getListenTarget();
    const port = await resolveNodeApplicationPort(app);
    expect(bindTarget).toBe(`127.0.0.1:${port}`);
    expect(url).toBe(`http://${bindTarget}`);

    async function fetchFromListener(path: string) {
      const response = await fetchForTest(`${url}${path}`, { redirect: 'manual' });
      expect(
        response.headers.get('x-test-listener'),
        `GET ${url}${path} returned ${response.status} (${bindTarget})`,
      ).toBe(listenerId);
      return response;
    }

    const [root, user, prefixedUser] = await Promise.all([
      fetchFromListener('/'),
      fetchFromListener('/users/42'),
      fetchFromListener('/api/users/42'),
    ]);

    expect(root.status).toBe(200);
    await expect(root.json()).resolves.toEqual({ route: 'root' });
    expect(user.status).toBe(200);
    await expect(user.json()).resolves.toEqual({ route: 'user' });
    expect(prefixedUser.status).toBe(404);

    await app.close();
  });

  it('treats a root global prefix as a no-op', async () => {
    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        globalPrefix: '/',
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/app/info`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, route: 'app-info' });

    await app.close();
  });

  it('waits for an in-flight request to finish before closing', async () => {
    const requestStarted = createDeferred<void>();
    const allowResponse = createDeferred<void>();
    const order: string[] = [];

    @Controller('/slow')
    class SlowController {
      @Get('/')
      async getSlowResponse() {
        requestStarted.resolve();
        await allowResponse.promise;
        order.push('handler-released');
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [SlowController],
    });

    const app = await createNodeTestApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownTimeoutMs: 1_000,
    });

    try {
      await app.listen();

      const adapter = await app.get(HTTP_APPLICATION_ADAPTER);
      if (!(adapter instanceof NodeHttpApplicationAdapter)) {
        throw new Error('Expected the runtime Node HTTP application adapter.');
      }

      const server = adapter.getServer();
      const address: AddressInfo | string | null = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Failed to resolve the bound test port.');
      }

      const responseFinished = createDeferred<void>();
      const serverClosed = createDeferred<void>();
      const serverCloseStarted = createDeferred<void>();
      server.once('request', (_request, response) => {
        response.once('finish', () => {
          order.push('response-finished');
          responseFinished.resolve();
        });
      });
      server.once('close', () => {
        order.push('server-closed');
        serverClosed.resolve();
      });
      const closeServer = server.close.bind(server);
      const serverCloseSpy = vi.spyOn(server, 'close').mockImplementation((callback) => {
        serverCloseStarted.resolve();
        return closeServer(callback);
      });

      try {
        const responsePromise = fetchForTest(`http://127.0.0.1:${String(address.port)}/slow`);
        await requestStarted.promise;

        let closeSettled = false;
        const closePromise = app.close().then(() => {
          closeSettled = true;
          order.push('close-resolved');
        });

        await serverCloseStarted.promise;
        expect(closeSettled).toBe(false);
        expect(order).toEqual([]);

        allowResponse.resolve();

        await responseFinished.promise;
        const response = await responsePromise;
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ ok: true });

        await serverClosed.promise;
        await closePromise;

        expect(order).toEqual(['handler-released', 'response-finished', 'server-closed', 'close-resolved']);
      } finally {
        allowResponse.resolve();
        await app.close();
        serverCloseSpy.mockRestore();
      }
    } finally {
      allowResponse.resolve();
      await app.close();
    }
  });

  it('forces shutdown when the drain timeout expires', async () => {
    const requestStarted = createDeferred<void>();

    @Controller('/hang')
    class HangingController {
      @Get('/')
      async getHangingResponse() {
        requestStarted.resolve();
        await new Promise(() => {});
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HangingController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
        shutdownTimeoutMs: 50,
      }),
    );

    await app.listen();

    const responsePromise = fetchForTest(`${await resolveNodeApplicationUrl(app)}/hang`);
    await requestStarted.promise;

    await expect(app.close()).resolves.toBeUndefined();
    await expect(responsePromise).rejects.toThrow();
  });

  it('fails during bootstrap when a provider omits required injection metadata', async () => {
    class Logger {}

    class AppService {
      constructor(readonly logger: Logger) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [Logger, AppService],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(ModuleInjectionMetadataError);
  });

  it('exposes the dispatcher through the application shell', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const adapterEvents: string[] = [];
    const adapter: HttpApplicationAdapter = {
      async close() {},
      async listen(dispatcher) {
        adapterEvents.push(typeof dispatcher.dispatch);
      },
    };

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
      }),
    );
    const request: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/health',
      query: {},
      raw: {},
      url: '/health',
    };
    const response: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    };

    await app.dispatch(request, response);
    await app.listen();

    expect(response.body).toEqual({ ok: true });
    expect(adapterEvents).toEqual(['function']);
  });

  it('applies a global serializer interceptor to all handler responses', async () => {
    @Expose({ excludeExtraneous: true })
    class UserView {
      @Expose()
      id: string;

      @Exclude()
      password: string;

      constructor(id: string, password: string) {
        this.id = id;
        this.password = password;
      }
    }

    @Controller('/users')
    class UsersController {
      @Get('/one')
      getOne() {
        return new UserView('u-1', 'secret-1');
      }

      @Get('/two')
      getTwo() {
        return [new UserView('u-2', 'secret-2')];
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
      providers: [SerializerInterceptor],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        interceptors: [SerializerInterceptor],
      }),
    );

    const requestOne: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/users/one',
      query: {},
      raw: {},
      url: '/users/one',
    };
    const requestTwo: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/users/two',
      query: {},
      raw: {},
      url: '/users/two',
    };

    const responseOne: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    };
    const responseTwo: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    };

    await app.dispatch(requestOne, responseOne);
    await app.dispatch(requestTwo, responseTwo);

    expect(responseOne.body).toEqual({ id: 'u-1' });
    expect(responseTwo.body).toEqual([{ id: 'u-2' }]);
  });

  it.each(['global', 'route'] as const)(
    'delivers managed SSE frames over HTTP with a %s serializer interceptor',
    async (registration: 'global' | 'route') => {
      class EventView {
        status = 'connected';

        @Exclude()
        internalState = 'application-owned';
      }

      class EventSource {
        #payload = new EventView();

        [Symbol.asyncIterator]() {
          const payload = this.#payload;
          return (async function* (): AsyncGenerator<SseMessage<EventView> | { status: string }> {
            yield { data: payload, event: 'ready', id: 'event-1', retry: 1500 };
            yield { status: 'complete' };
          })();
        }
      }

      @Controller('/events')
      class EventsController {
        @Sse('/')
        @UseInterceptors(...(registration === 'route' ? [SerializerInterceptor] : []))
        stream() {
          return new EventSource();
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        controllers: [EventsController],
        providers: [SerializerInterceptor],
      });
      const app = registerAppForCleanup(
        await createNodeTestApplication(AppModule, {
          cors: false,
          interceptors: registration === 'global' ? [SerializerInterceptor] : [],
          port: 0,
        }),
      );
      await app.listen();

      const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/events`, {
        signal: AbortSignal.timeout(5000),
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      await expect(response.text()).resolves.toBe(
        'event: ready\nid: event-1\nretry: 1500\n' +
          'data: {"status":"connected","internalState":"application-owned"}\n\n' +
          'data: {"status":"complete"}\n\n',
      );
      await app.close();
    },
  );

  it('serializes exposed class instances through the runtime request pipeline', async () => {
    @Expose({ excludeExtraneous: true })
    class UserView {
      @Expose()
      id = 'u-1';

      @Expose()
      username = 'fluo';

      passwordHash = 'secret';
    }

    @Controller('/users')
    @UseInterceptors(SerializerInterceptor)
    class UsersController {
      @Get('/one')
      getOne() {
        return new UserView();
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UsersController],
      providers: [SerializerInterceptor],
    });

    const app = registerAppForCleanup(await FluoFactory.create(AppModule));
    const request: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/users/one',
      query: {},
      raw: {},
      url: '/users/one',
    };
    const response: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    };

    await app.dispatch(request, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ id: 'u-1', username: 'fluo' });
  });

  it('bypasses serialization for handler-owned committed responses through the runtime request pipeline', async () => {
    @Expose({ excludeExtraneous: true })
    class StreamOwner {
      @Expose()
      id = 'stream-1';

      internalState = 'owned-by-handler';
    }

    const owner = new StreamOwner();
    let observedSuccess: unknown;
    const observer: RequestObserver = {
      onRequestSuccess(_context, value) {
        observedSuccess = value;
      },
    };

    @Controller('/streams')
    @UseInterceptors(SerializerInterceptor)
    class StreamsController {
      @Get('/owned')
      async getOwned(_input: undefined, context: RequestContext) {
        await context.response.send(owner);
        return owner;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [StreamsController],
      providers: [SerializerInterceptor],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        observers: [observer],
      }),
    );
    const request: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/streams/owned',
      query: {},
      raw: {},
      url: '/streams/owned',
    };
    let sendCount = 0;
    const response: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        sendCount += 1;
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    };

    await app.dispatch(request, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(owner);
    expect(sendCount).toBe(1);
    expect(observedSuccess).toBe(owner);
  });

  it('unwinds initialized providers when bootstrap hooks fail', async () => {
    const events: string[] = [];
    const loggerEvents: string[] = [];
    const logger: ApplicationLogger = {
      debug() {},
      error(message, error, context) {
        loggerEvents.push(`error:${context}:${message}:${error instanceof Error ? error.message : 'none'}`);
      },
      log(message, context) {
        loggerEvents.push(`log:${context}:${message}`);
      },
      warn() {},
    };

    class AppService {
      onApplicationBootstrap() {
        events.push('app:bootstrap');
        throw new Error('boom');
      }

      onApplicationShutdown(signal?: string) {
        events.push(`app:shutdown:${signal ?? 'none'}`);
      }

      onModuleDestroy() {
        events.push('module:destroy');
      }

      onModuleInit() {
        events.push('module:init');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [AppService],
    });

    await expect(
      FluoFactory.create(AppModule, {
        logger,
      }),
    ).rejects.toThrow('boom');

    expect(events).toEqual(['module:init', 'app:bootstrap', 'module:destroy', 'app:shutdown:bootstrap-failed']);
    expect(loggerEvents).toContain(
      'error:FluoFactory:Failed to bootstrap the fluo application. Check the error below for what failed and how to fix it.:boom',
    );
  });

  it('logs startup milestones, route mappings, and adapter start failures', async () => {
    const loggerEvents: string[] = [];
    const logger: ApplicationLogger = {
      debug() {},
      error(message, error, context) {
        loggerEvents.push(`error:${context}:${message}:${error instanceof Error ? error.message : 'none'}`);
      },
      log(message, context) {
        loggerEvents.push(`log:${context}:${message}`);
      },
      warn() {},
    };

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    const adapter: HttpApplicationAdapter = {
      async close() {},
      async listen() {
        throw new Error('port already in use');
      },
    };

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        adapter,
        logger,
      }),
    );

    expect(loggerEvents).toEqual([
      'log:FluoFactory:Starting fluo application...',
      'log:InstanceLoader:AppModule dependencies initialized',
      'log:RoutesResolver:HealthController {/health}',
      'log:RouterExplorer:Mapped {/health, GET} route',
    ]);

    await expect(app.listen()).rejects.toThrow('port already in use');
    expect(loggerEvents).toContain('error:FluoApplication:Failed to start the HTTP adapter.:port already in use');
  });

  it('threads the runtime logger into dispatcher observer and disposal failure paths', async () => {
    const loggerEvents: string[] = [];
    const logger: ApplicationLogger = {
      debug() {},
      error(message, error, context) {
        loggerEvents.push(`error:${context}:${message}:${error instanceof Error ? error.message : 'none'}`);
      },
      log() {},
      warn() {},
    };
    const observer = {
      onRequestStart() {
        throw new Error('observer seam failed');
      },
    };

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const app = registerAppForCleanup(
      await FluoFactory.create(AppModule, {
        logger,
        observers: [observer],
      }),
    );
    const createRequestScope = app.container.createRequestScope.bind(app.container);

    vi.spyOn(app.container, 'createRequestScope').mockImplementation(() => {
      const scope = createRequestScope();
      const dispose = scope.dispose.bind(scope);

      scope.dispose = async () => {
        await dispose();
        throw new Error('scope dispose failed');
      };

      return scope;
    });
    const request: FrameworkRequest = {
      body: undefined,
      cookies: {},
      headers: { 'x-request-id': 'req-app-logger' },
      method: 'GET',
      params: {},
      path: '/health',
      query: {},
      raw: {},
      url: '/health',
    };
    const response: FrameworkResponse & { body?: unknown } = {
      committed: false,
      headers: {},
      redirect(status, location) {
        this.setStatus(status);
        this.setHeader('Location', location);
        this.committed = true;
      },
      send(body) {
        this.body = body;
        this.committed = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: undefined,
    };

    await app.dispatch(request, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(loggerEvents).toContain(
      'error:HttpDispatcher:Request observer threw an unhandled error.:observer seam failed',
    );
    expect(loggerEvents).toContain(
      'error:HttpDispatcher:Request-scoped container dispose threw an error.:scope dispose failed',
    );
  });

  it('isolates request-scoped providers during concurrent dispatch', async () => {
    const seenIds = new Set<number>();
    let nextId = 0;

    @Scope('request')
    class RequestScopedCounter {
      readonly id = ++nextId;
    }

    @Controller('/concurrent-scope')
    class ConcurrentScopeController {
      @Get('/')
      async get(_input: unknown, ctx: RequestContext) {
        const counter = await ctx.container.resolve(RequestScopedCounter);
        seenIds.add(counter.id);
        return { id: counter.id };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ConcurrentScopeController],
      providers: [RequestScopedCounter],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const url = await resolveNodeApplicationUrl(app);
    const responses = await Promise.all(Array.from({ length: 20 }, () => fetchForTest(`${url}/concurrent-scope`)));
    const bodies = await Promise.all(responses.map(async (response) => response.json() as Promise<{ id: number }>));

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(new Set(bodies.map((body) => body.id)).size).toBe(20);
    expect(seenIds.size).toBe(20);

    await app.close();
  });

  it('parses Cookie header and exposes individual cookies via FromCookie', async () => {
    class TokenInput {
      @FromCookie()
      session!: string;
    }

    @Controller('/cookie-test')
    class CookieController {
      @RequestDto(TokenInput)
      @Get('/')
      readCookie(input: TokenInput) {
        return { session: input.session };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [CookieController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/cookie-test`, {
      headers: { cookie: 'session=abc123; other=value' },
    });

    await expect(response.json()).resolves.toEqual({ session: 'abc123' });

    await app.close();
  });

  it('accepts a cors string and merges with framework defaults', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: 'https://my-frontend.com',
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/ping`, {
      headers: { origin: 'https://my-frontend.com' },
    });

    expect(response.headers.get('access-control-allow-origin')).toBe('https://my-frontend.com');
    expect(response.headers.get('access-control-allow-headers')).toContain('Authorization');
    expect(response.headers.get('access-control-expose-headers')).toContain('X-Request-Id');

    await app.close();
  });

  it('accepts a cors string array and merges with framework defaults', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: ['https://a.com', 'https://b.com'],
        port: 0,
      }),
    );

    await app.listen();

    const responseA = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/ping`, {
      headers: { origin: 'https://a.com' },
    });
    const responseB = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/ping`, {
      headers: { origin: 'https://c.com' },
    });

    expect(responseA.headers.get('access-control-allow-origin')).toBe('https://a.com');
    expect(responseB.headers.get('access-control-allow-origin')).toBeNull();
    expect(responseA.headers.get('access-control-allow-headers')).toContain('Authorization');

    await app.close();
  });

  it.each(['https://rejected.example.com', undefined])(
    'CORS array policy varies shared-cacheable GET responses for origin %s without granting access',
    async (origin) => {
      @Controller('/cacheable')
      class CacheableController {
        @Get('/')
        read() {
          return { ok: true };
        }
      }

      class AppModule {}
      defineModule(AppModule, { controllers: [CacheableController] });

      const app = registerAppForCleanup(
        await createNodeTestApplication(AppModule, {
          cors: ['https://trusted.example.com'],
          middleware: [
            {
              async handle(context, next) {
                context.response.setHeader('Cache-Control', 'public, max-age=60');
                await next();
              },
            },
          ],
          port: 0,
        }),
      );
      await app.listen();

      const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/cacheable`, {
        headers: origin ? { origin } : {},
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(response.headers.get('cache-control')).toBe('public, max-age=60');
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(response.headers.get('vary')).toBe('Origin');
      await app.close();
    },
  );

  it('accepts a partial CorsOptions object and merges with framework defaults', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: { allowOrigin: 'https://my-frontend.com', maxAge: 600 },
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/ping`, {
      headers: { origin: 'https://my-frontend.com' },
    });

    expect(response.headers.get('access-control-allow-origin')).toBe('https://my-frontend.com');
    expect(response.headers.get('access-control-allow-headers')).toContain('Authorization');
    expect(response.headers.get('access-control-max-age')).toBe('600');

    await app.close();
  });

  it('aborts the request signal when the response is closed before the handler commits', async () => {
    const handlerReached = createDeferred();
    const signalCapture = createDeferred<AbortSignal>();

    @Controller('/slow')
    class SlowController {
      @Get('/')
      async get(_input: unknown, ctx: RequestContext) {
        signalCapture.resolve(ctx.request.signal!);
        handlerReached.resolve();
        await new Promise<void>(() => {});
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [SlowController] });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const port = await resolveNodeApplicationPort(app);

    const net = await import('node:net');
    const socket = net.createConnection(port, '127.0.0.1');

    await new Promise<void>((resolve) => socket.once('connect', resolve));

    socket.write('GET /slow HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');

    await handlerReached.promise;
    socket.destroy();

    const signal = await signalCapture.promise;

    await new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }

      signal.addEventListener('abort', () => resolve(), { once: true });
    });

    expect(signal.aborted).toBe(true);

    await app.close();
  });

  it('streams SSE frames over the Node adapter and closes on client disconnect', async () => {
    const streamStarted = createDeferred<void>();
    const streamClosed = createDeferred<void>();

    @Controller('/events')
    class EventsController {
      @Get('/')
      stream(_input: undefined, context: RequestContext) {
        const sse = new SseResponse(context);
        sse.comment('ready');
        streamStarted.resolve();

        const interval = setInterval(() => {
          sse.send({ ok: true }, { event: 'tick' });
        }, 10);

        const closeStream = () => {
          clearInterval(interval);
          sse.close();
          streamClosed.resolve();
        };

        if (context.request.signal?.aborted) {
          closeStream();
        } else {
          context.request.signal?.addEventListener('abort', closeStream, { once: true });
        }

        return sse;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [EventsController],
    });

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        port: 0,
      }),
    );

    await app.listen();

    const port = await resolveNodeApplicationPort(app);

    const http = await import('node:http');
    const clientRequest = http.request({
      headers: { accept: 'text/event-stream' },
      host: '127.0.0.1',
      method: 'GET',
      path: '/events',
      port,
    });

    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      clientRequest.once('error', reject);
      clientRequest.once('response', resolve);
      clientRequest.end();
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['cache-control']).toBe('no-cache, no-transform');

    const firstChunk = await new Promise<string>((resolve, reject) => {
      response.once('error', reject);
      response.once('data', (chunk: Buffer | string) => {
        resolve(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk);
      });
    });

    expect(firstChunk).toContain(': ready\n\n');
    await streamStarted.promise;

    response.destroy();
    await streamClosed.promise;

    await app.close();
  });
});

describe('FluoFactory facade', () => {
  it('does not memoize useExisting aliases that target transient providers', async () => {
    const TRANSIENT_ALIAS = Symbol('TransientAlias');

    @Scope('transient')
    class TransientService {
      readonly instance = Symbol('transient-instance');
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [TransientService, { provide: TRANSIENT_ALIAS, useExisting: TransientService }],
    });

    const context = registerAppForCleanup(await FluoFactory.createApplicationContext(AppModule));

    const first = await context.get<TransientService>(TRANSIENT_ALIAS);
    const second = await context.get<TransientService>(TRANSIENT_ALIAS);

    expect(first).not.toBe(second);
    expect(first.instance).not.toBe(second.instance);
  });

  it('does not keep alias cache entries when a request-scoped alias target is later overridden', async () => {
    const REQUEST_ALIAS = Symbol('RequestAlias');

    @Scope('request')
    class RequestScopedService {}

    class ReplacementService {
      readonly replacement = true;
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [RequestScopedService, { provide: REQUEST_ALIAS, useExisting: RequestScopedService }],
    });

    const context = registerAppForCleanup(await FluoFactory.createApplicationContext(AppModule));

    await expect(context.get(REQUEST_ALIAS)).rejects.toThrow('cannot be resolved outside request scope');

    context.container.override({ provide: REQUEST_ALIAS, useClass: ReplacementService });

    await expect(context.get(REQUEST_ALIAS)).resolves.toBeInstanceOf(ReplacementService);
  });

  it('invalidates memoized direct singleton lookups after container.override()', async () => {
    const SERVICE_TOKEN = Symbol('ServiceToken');

    class InitialService {
      readonly value = 'initial';
    }

    class ReplacementService {
      readonly value = 'replacement';
    }

    class AppModule {}
    defineModule(AppModule, {
      providers: [{ provide: SERVICE_TOKEN, useClass: InitialService }],
    });

    const context = registerAppForCleanup(await FluoFactory.createApplicationContext(AppModule));

    await expect(context.get<InitialService>(SERVICE_TOKEN)).resolves.toBeInstanceOf(InitialService);

    context.container.override({ provide: SERVICE_TOKEN, useClass: ReplacementService });

    const resolved = await context.get<ReplacementService>(SERVICE_TOKEN);

    expect(resolved).toBeInstanceOf(ReplacementService);
    expect(resolved.value).toBe('replacement');
  });

  it('preserves post-close get() failures instead of returning memoized values', async () => {
    class SingletonService {}

    class AppModule {}
    defineModule(AppModule, {
      providers: [SingletonService],
    });

    const context = await FluoFactory.createApplicationContext(AppModule);
    await expect(context.get(SingletonService)).resolves.toBeInstanceOf(SingletonService);

    await context.close();

    await expect(context.get(SingletonService)).rejects.toThrow('Container has been disposed');

    const app = await FluoFactory.create(AppModule);
    await expect(app.get(SingletonService)).resolves.toBeInstanceOf(SingletonService);

    await app.close();

    await expect(app.get(SingletonService)).rejects.toThrow('Container has been disposed');
  });

  it('creates an application shell without requiring options', async () => {
    class AppModule {}
    defineModule(AppModule, {});

    const app = await FluoFactory.create(AppModule);

    expect(app.rootModule).toBe(AppModule);
    await expect(app.get(RUNTIME_CONTAINER)).resolves.toBeDefined();

    await app.close();
  });
});

describe('exception filter pipeline', () => {
  it('calls the filter and stops the chain when the filter returns true', async () => {
    const caughtErrors: unknown[] = [];

    class ThrowingController {
      @Get('/boom')
      boom() {
        throw new Error('test error');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ThrowingController],
    });

    const filter: ExceptionFilterHandler = {
      catch(error: unknown, context: ExceptionFilterContext): boolean {
        caughtErrors.push(error);
        context.response.setStatus(418);
        void context.response.send({ handled: true });

        return true;
      },
    };

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        filters: [filter],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/boom`);

    expect(response.status).toBe(418);
    await expect(response.json()).resolves.toEqual({ handled: true });
    expect(caughtErrors).toHaveLength(1);
    expect(caughtErrors[0]).toBeInstanceOf(Error);

    await app.close();
  });

  it('falls through to the default 500 handler when the filter returns undefined', async () => {
    class ThrowingController {
      @Get('/boom')
      boom() {
        throw new Error('unhandled error');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ThrowingController],
    });

    const filter: ExceptionFilterHandler = {
      catch(): undefined {
        return undefined;
      },
    };

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        filters: [filter],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/boom`);

    expect(response.status).toBe(500);

    await app.close();
  });

  it('stops the chain at the first filter that returns true and skips subsequent filters', async () => {
    const callOrder: string[] = [];

    class ThrowingController {
      @Get('/boom')
      boom() {
        throw new Error('test error');
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ThrowingController],
    });

    const firstFilter: ExceptionFilterHandler = {
      catch(_error: unknown, context: ExceptionFilterContext): boolean {
        callOrder.push('first');
        context.response.setStatus(400);
        void context.response.send({ filter: 'first' });

        return true;
      },
    };

    const secondFilter: ExceptionFilterHandler = {
      catch(): undefined {
        callOrder.push('second');

        return undefined;
      },
    };

    const app = registerAppForCleanup(
      await createNodeTestApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        filters: [firstFilter, secondFilter],
        port: 0,
      }),
    );

    await app.listen();

    const response = await fetchForTest(`${await resolveNodeApplicationUrl(app)}/boom`);

    expect(response.status).toBe(400);
    expect(callOrder).toEqual(['first']);

    await app.close();
  });
});
