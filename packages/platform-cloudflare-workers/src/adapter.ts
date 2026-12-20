import type {
  CorsOptions,
  Dispatcher,
  HttpApplicationAdapter,
  MiddlewareLike,
  SecurityHeadersOptions,
} from '@fluojs/http';
import {
  createFetchStyleHttpAdapterRealtimeCapability,
} from '@fluojs/http/internal';
import type {
  Application,
  CreateApplicationOptions,
  ModuleType,
} from '@fluojs/runtime';
import { FluoFactory } from '@fluojs/runtime';
import {
  type CreateWebRequestResponseFactoryOptions,
  createWebRequestResponseFactory,
  type DispatchWebRequestOptions,
  startWebRequestDispatch,
} from '@fluojs/runtime/web';

declare module '@fluojs/http' {
  interface FrameworkRequest {
    cloudflare?: CloudflareWorkerRequestContext;
  }
}

const WORKER_DISPATCHER_NOT_READY_MESSAGE =
  'Cloudflare Workers adapter received a request before dispatcher binding completed.';
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const WEBSOCKET_CLOSED_READY_STATE = 3;
const ADAPTER_CLOSE_SETTLED = Symbol('CloudflareWorkerAdapterCloseSettled');
const WEBSOCKET_BINDING_RECONFIGURATION_MESSAGE =
  'Cloudflare Workers websocket binding must be configured before listen() starts accepting Worker requests.';
const WEBSOCKET_BINDING_INSTALLATION_MESSAGE =
  'Cloudflare Workers websocket binding installation requires a binding with a fetch(request, host) function.';
type CloudflareWorkerCorsInput = false | string | string[] | CorsOptions;
type WebRequestResponseFactory = NonNullable<DispatchWebRequestOptions['factory']>;

interface CloudflareWorkerMiddlewareOptions {
  cors?: CloudflareWorkerCorsInput;
  globalPrefix?: string;
  globalPrefixExclude?: readonly string[];
  middleware?: MiddlewareLike[];
  securityHeaders?: false | SecurityHeadersOptions;
}

/** Minimal Worker execution context surface used by the adapter. */
export interface CloudflareWorkerExecutionContext {
  passThroughOnException?(): void;
  waitUntil(promise: Promise<unknown>): void;
}

/** Worker-specific request context attached to fluo HTTP requests by the Cloudflare adapter. */
export interface CloudflareWorkerRequestContext<Env = unknown> {
  readonly env: Env;
  readonly executionContext: CloudflareWorkerExecutionContext;
}

/** Message payloads accepted by Cloudflare Worker websockets. */
export type CloudflareWorkerWebSocketMessage = ArrayBuffer | ArrayBufferView | Blob | string;

/** Server-side Cloudflare Worker websocket shape used by the raw binding seam. */
export interface CloudflareWorkerWebSocket
  extends Pick<WebSocket, 'addEventListener' | 'close' | 'removeEventListener' | 'send'> {
  readonly readyState: number;
  accept(): void;
}

/** Pair returned by Cloudflare's `WebSocketPair` constructor. */
export interface CloudflareWorkerWebSocketPair {
  0: CloudflareWorkerWebSocket;
  1: CloudflareWorkerWebSocket;
}

/** Factory for creating Cloudflare Worker websocket pairs during upgrades. */
export type CloudflareWorkerWebSocketPairFactory = () => CloudflareWorkerWebSocketPair;

/** Result returned when the adapter upgrades a request to a Worker websocket. */
export interface CloudflareWorkerWebSocketUpgradeResult {
  response: Response;
  serverSocket: CloudflareWorkerWebSocket;
}

/** Host wrapper passed to websocket bindings for performing Worker upgrades. */
export interface CloudflareWorkerWebSocketUpgradeHost {
  upgrade(request: Request): CloudflareWorkerWebSocketUpgradeResult;
}

/** Official websocket binding contract consumed by `@fluojs/websockets/cloudflare-workers`. */
export interface CloudflareWorkerWebSocketBinding {
  fetch(request: Request, host: CloudflareWorkerWebSocketUpgradeHost): Response | Promise<Response>;
}

/** Parsing and transport options for the Cloudflare Worker adapter. */
export interface CloudflareWorkerAdapterOptions extends CreateWebRequestResponseFactoryOptions {
  createWebSocketPair?: CloudflareWorkerWebSocketPairFactory;
}

/** Options used to construct each Cloudflare Worker application host generation. */
export interface CloudflareWorkerApplicationHostOptions
  extends Omit<CreateApplicationOptions, 'adapter' | 'middleware'>,
    CloudflareWorkerMiddlewareOptions,
    CloudflareWorkerAdapterOptions {}

/** Fetch handler shape exposed by Worker-backed application entrypoints. */
export interface CloudflareWorkerHandler<Env = unknown> {
  fetch(
    request: Request,
    env: Env,
    executionContext: CloudflareWorkerExecutionContext,
  ): Promise<Response>;
}

/** A fetch-capable application generation owned by a Cloudflare Worker host. */
export interface CloudflareWorkerApplicationGeneration<Env = unknown>
  extends CloudflareWorkerHandler<Env> {
  readonly adapter: CloudflareWorkerHttpApplicationAdapter;
  readonly app: Application;

  close(signal?: string): Promise<void>;
}

/** Isolate-lifetime root module and final host options selected from a Worker environment. */
export interface CloudflareWorkerHostConfiguration {
  readonly options?: CloudflareWorkerApplicationHostOptions;
  readonly rootModule: ModuleType;
}

/**
 * Factory that derives the isolate-lifetime host configuration from the first supplied environment.
 *
 * Each application generation uses the returned configuration, including a generation restarted after a successful close.
 */
export type CloudflareWorkerHostFactory<Env = unknown> = (
  env: Env,
) => CloudflareWorkerHostConfiguration;

/**
 * Cloudflare Workers HTTP adapter with waitUntil-aware request tracking and graceful close behavior.
 */
export class CloudflareWorkerHttpApplicationAdapter
  implements HttpApplicationAdapter {
  private closeInFlight?: Promise<void>;
  private closeResult?: Promise<void>;
  private dispatcher?: Dispatcher;
  private inFlightDrain?: Deferred<void>;
  private inFlightRequestCount = 0;
  private isClosed = false;
  private isWebSocketBindingFrozen = false;
  private websocketBinding?: CloudflareWorkerWebSocketBinding;
  private readonly options: CloudflareWorkerAdapterOptions;
  private readonly webRequestResponseFactory;

  constructor(options: CloudflareWorkerAdapterOptions = {}) {
    validateNonNegativeIntegerOption('maxBodySize', options.maxBodySize);
    this.options = options;
    this.webRequestResponseFactory = createWebRequestResponseFactory(options);
  }

  /**
   * Create the canonical Cloudflare Worker adapter instance.
   *
   * @param options Parsing, raw-body, and websocket-pair options for Worker requests.
   * @returns A Cloudflare Worker HTTP adapter.
   */
  static create(
    options: CloudflareWorkerAdapterOptions = {},
  ): CloudflareWorkerHttpApplicationAdapter {
    return new CloudflareWorkerHttpApplicationAdapter(options);
  }

  async close(): Promise<void> {
    if (this.closeResult) {
      await this.closeResult;
      return;
    }

    if (!this.dispatcher) {
      this.isClosed = true;
      return;
    }

    this.isClosed = true;

    const closeInFlight = this.waitForInFlightRequests().finally(() => {
      this.closeInFlight = undefined;
      this.closeResult = undefined;
      this.dispatcher = undefined;
    });

    this.closeInFlight = closeInFlight;
    this.closeResult = waitForCloseWithTimeout(closeInFlight, DEFAULT_SHUTDOWN_TIMEOUT_MS);

    await this.closeResult;
  }

  getRealtimeCapability() {
    return createFetchStyleHttpAdapterRealtimeCapability(
      'Cloudflare Workers exposes WebSocketPair isolate-local request-upgrade hosting. Use @fluojs/websockets/cloudflare-workers for the official raw websocket binding.',
      {
        bindingInstallation: {
          install: (binding) => {
            if (binding !== undefined && !isCloudflareWorkerWebSocketBinding(binding)) {
              throw new Error(WEBSOCKET_BINDING_INSTALLATION_MESSAGE);
            }

            this.setWebSocketBinding(binding);
          },
        },
        support: 'supported',
      },
    );
  }

  private setWebSocketBinding(binding: CloudflareWorkerWebSocketBinding | undefined): void {
    if (this.isWebSocketBindingFrozen && binding !== this.websocketBinding) {
      throw new Error(WEBSOCKET_BINDING_RECONFIGURATION_MESSAGE);
    }

    this.websocketBinding = binding;
  }

  [ADAPTER_CLOSE_SETTLED](): Promise<void> {
    return this.closeInFlight ?? Promise.resolve();
  }

  /**
   * Dispatch a Worker request while registering its lifecycle with the Worker execution context.
   *
   * @param request Worker request to dispatch.
   * @param env Worker environment bindings attached to the framework request.
   * @param executionContext Worker lifecycle context used to retain active work.
   * @returns The dispatched Worker response.
   */
  async fetch<Env = unknown>(
    request: Request,
    env: Env,
    executionContext: CloudflareWorkerExecutionContext,
  ): Promise<Response> {
    if (this.closeInFlight || this.isClosed) {
      return createShutdownResponse();
    }

    const release = this.trackInFlightRequest();
    const dispatcher = this.dispatcher;

    if (dispatcher && this.websocketBinding && isWebSocketUpgradeRequest(request)) {
      const socketLifecycles: Promise<void>[] = [];

      try {
        const response = await this.websocketBinding.fetch(request, {
          upgrade: (upgradeRequest) => {
            const upgrade = this.upgradeWebSocket(upgradeRequest);
            socketLifecycles.push(createWebSocketCloseLifecycle(upgrade.serverSocket));
            return upgrade;
          },
        });

        return response;
      } finally {
        const lifecycle = Promise.all(socketLifecycles)
          .then(() => undefined)
          .finally(release);
        executionContext.waitUntil(lifecycle);
      }
    }

    const dispatch = startWebRequestDispatch({
      dispatcher,
      dispatcherNotReadyMessage: WORKER_DISPATCHER_NOT_READY_MESSAGE,
      factory: this.createRequestResponseFactory(env, executionContext),
      request,
    });
    const trackedResponsePromise = dispatch.response.then(createLifecycleTrackedResponse);
    const lifecycle = Promise.allSettled([
      dispatch.completion,
      trackedResponsePromise.then(({ lifecycle: responseLifecycle }) => responseLifecycle),
    ]).then(() => undefined).finally(release);

    executionContext.waitUntil(lifecycle);

    return (await trackedResponsePromise).response;
  }

  async listen(dispatcher: Dispatcher): Promise<void> {
    if (this.closeInFlight) {
      throw new Error('Cloudflare Workers adapter cannot listen while shutdown is still draining.');
    }

    this.isClosed = false;
    this.isWebSocketBindingFrozen = true;
    this.dispatcher = dispatcher;
  }

  private upgradeWebSocket(_request: Request): CloudflareWorkerWebSocketUpgradeResult {
    const pair = resolveWebSocketPairFactory(this.options.createWebSocketPair)();
    const clientSocket = pair[0];
    const serverSocket = pair[1];

    return {
      response: createWebSocketUpgradeResponse(clientSocket),
      serverSocket,
    };
  }

  private trackInFlightRequest(): () => void {
    this.inFlightRequestCount += 1;

    if (this.inFlightRequestCount === 1) {
      this.inFlightDrain = createDeferred<void>();
    }

    return () => {
      if (this.inFlightRequestCount === 0) {
        return;
      }

      this.inFlightRequestCount -= 1;

      if (this.inFlightRequestCount === 0) {
        this.inFlightDrain?.resolve();
        this.inFlightDrain = undefined;
      }
    };
  }

  private async waitForInFlightRequests(): Promise<void> {
    if (this.inFlightRequestCount === 0) {
      return;
    }

    await this.inFlightDrain?.promise;
  }

  private createRequestResponseFactory<Env>(
    env: Env,
    executionContext: CloudflareWorkerExecutionContext,
  ): WebRequestResponseFactory {
    const baseFactory = this.webRequestResponseFactory;

    return {
      ...baseFactory,
      async createRequest(request, signal) {
        const frameworkRequest = await baseFactory.createRequest(request, signal);
        frameworkRequest.cloudflare = { env, executionContext };
        return frameworkRequest;
      },
    };
  }
}

type CloudflareWorkerHostMode = 'environment' | 'fixed';

/**
 * Lazy, isolate-owned Cloudflare Worker application host.
 *
 * The host owns bootstrap sharing, environment configuration reuse, generation replacement,
 * close admission, explicit close retries, and timeout recovery. Every generation creates a fresh
 * adapter and application through `FluoFactory.create(...)` followed by `app.listen()`.
 */
export class CloudflareWorkerApplicationHost<
  Env = unknown,
  Mode extends CloudflareWorkerHostMode = 'fixed',
> implements CloudflareWorkerHandler<Env> {
  private closeFailure?: { readonly error: unknown; readonly retryable: boolean };
  private closeInFlight?: Promise<void>;
  private closeRecovery?: Promise<void>;
  private configuration?: CloudflareWorkerHostConfiguration;
  private runningApplication?: Promise<CloudflareWorkerApplicationGeneration<Env>>;

  private constructor(
    private readonly createConfiguration: (env: Env | undefined) => CloudflareWorkerHostConfiguration,
  ) {}

  /**
   * Create a fixed-module Worker host.
   *
   * @param rootModule Root module compiled by the Fluo runtime.
   * @param options Worker adapter and runtime application options.
   * @returns A host whose `ready()` does not require an environment.
   */
  static create<Env = unknown>(
    rootModule: ModuleType,
    options?: CloudflareWorkerApplicationHostOptions,
  ): CloudflareWorkerApplicationHost<Env, 'fixed'>;
  /**
   * Create an environment-configured Worker host.
   *
   * @param configuration A first-environment factory for the isolate-lifetime configuration.
   * @returns A host whose `ready(env)` requires the first Worker environment.
   */
  static create<Env>(
    configuration: { readonly fromEnv: CloudflareWorkerHostFactory<Env> },
  ): CloudflareWorkerApplicationHost<Env, 'environment'>;
  static create<Env>(
    rootModuleOrConfiguration: ModuleType | { readonly fromEnv: CloudflareWorkerHostFactory<Env> },
    options: CloudflareWorkerApplicationHostOptions = {},
  ): CloudflareWorkerApplicationHost<Env, CloudflareWorkerHostMode> {
    if (typeof rootModuleOrConfiguration === 'object' && 'fromEnv' in rootModuleOrConfiguration) {
      return new CloudflareWorkerApplicationHost<Env, 'environment'>(
        (env) => {
          if (env === undefined) {
            throw new Error('Cloudflare Worker environment configuration requires an environment.');
          }

          return rootModuleOrConfiguration.fromEnv(env);
        },
      );
    }

    return new CloudflareWorkerApplicationHost<Env, 'fixed'>(() => ({
      options,
      rootModule: rootModuleOrConfiguration,
    }));
  }

  /**
   * Fetch through the current application generation.
   *
   * This arrow property intentionally remains bound so generated Worker modules can export
   * `{ fetch: host.fetch }` without losing host ownership.
   */
  readonly fetch = async (
    request: Request,
    env: Env,
    executionContext: CloudflareWorkerExecutionContext,
  ): Promise<Response> => {
    if (this.closeFailure || this.closeInFlight || this.closeRecovery) {
      return createShutdownResponse();
    }

    return await (await this.readyInternal(env)).fetch(request, env, executionContext);
  };

  /** Close the active generation, or retry its failed teardown without reopening ingress. */
  readonly close = async (signal?: string): Promise<void> => {
    if (this.closeInFlight) {
      await this.closeInFlight;
      return;
    }

    if (this.closeFailure?.retryable === false) {
      throw this.closeFailure.error;
    }

    const application = this.runningApplication;

    if (!application) {
      return;
    }

    const closing = (async () => {
      let currentApplication: CloudflareWorkerApplicationGeneration<Env> | undefined;

      try {
        currentApplication = await application;
        await currentApplication.close(signal);

        if (this.runningApplication === application) {
          this.runningApplication = undefined;
        }
        this.closeFailure = undefined;
      } catch (error) {
        if (currentApplication && isShutdownTimeoutError(error)) {
          this.closeRecovery = watchTimedOutCloseRecovery(currentApplication, {
            clearRunningApplication: () => {
              if (this.runningApplication === application) {
                this.runningApplication = undefined;
              }
              this.closeFailure = undefined;
            },
            setCloseError: (recoveryError) => {
              this.closeFailure = { error: recoveryError, retryable: false };
            },
            setCloseRecovery: (recovery) => {
              this.closeRecovery = recovery;
              if (!recovery) {
                this.closeInFlight = undefined;
              }
            },
          });
        } else if (currentApplication) {
          this.closeFailure = { error, retryable: true };
        }

        throw error;
      } finally {
        if (!this.closeRecovery) {
          this.closeInFlight = undefined;
        }
      }
    })();

    this.closeInFlight = closing;
    await closing;
  };

  /** Resolve the current application generation using the overload-selected readiness contract. */
  readonly ready = async (
    ...args: Mode extends 'environment' ? [env: Env] : []
  ): Promise<CloudflareWorkerApplicationGeneration<Env>> => await this.readyInternal(args[0]);

  private async readyInternal(env: Env | undefined): Promise<CloudflareWorkerApplicationGeneration<Env>> {
    if (this.closeRecovery) {
      await this.closeRecovery;
    }

    if (this.closeFailure) {
      throw this.closeFailure.error;
    }

    if (!this.runningApplication) {
      const application = Promise.resolve().then(async () => await this.createApplication(env));
      this.runningApplication = application;
      void application.catch(() => {
        if (this.runningApplication === application) {
          this.runningApplication = undefined;
        }
      });
    }

    return await this.runningApplication;
  }

  private async createApplication(
    env: Env | undefined,
  ): Promise<CloudflareWorkerApplicationGeneration<Env>> {
    this.configuration ??= this.createConfiguration(env);
    const { options = {}, rootModule } = this.configuration;
    const adapter = CloudflareWorkerHttpApplicationAdapter.create(options);
    const app = await FluoFactory.create(rootModule, {
      ...options,
      adapter,
    });
    await app.listen();

    return {
      adapter,
      app,
      close(signal?: string) {
        return app.close(signal);
      },
      fetch(request: Request, requestEnvironment: Env, executionContext: CloudflareWorkerExecutionContext) {
        return adapter.fetch(request, requestEnvironment, executionContext);
      },
    };
  }
}

function createWebSocketUpgradeResponse(socket: CloudflareWorkerWebSocket): Response {
  try {
    return new Response(null, {
      status: 101,
      webSocket: socket,
    });
  } catch {
    const response = Object.create(Response.prototype) as Response & { webSocket?: CloudflareWorkerWebSocket };

    Object.defineProperties(response, {
      headers: { value: new Headers() },
      ok: { value: false },
      redirected: { value: false },
      status: { value: 101 },
      statusText: { value: 'Switching Protocols' },
      type: { value: 'default' },
      url: { value: '' },
      webSocket: { value: socket },
    });

    return response;
  }
}

function resolveWebSocketPairFactory(
  createWebSocketPair: CloudflareWorkerWebSocketPairFactory | undefined,
): CloudflareWorkerWebSocketPairFactory {
  if (createWebSocketPair) {
    return createWebSocketPair;
  }

  const pair = (globalThis as typeof globalThis & {
    WebSocketPair?: new () => CloudflareWorkerWebSocketPair;
  }).WebSocketPair;

  if (typeof pair === 'function') {
    return () => new pair();
  }

  throw new Error('Cloudflare Workers websocket support requires globalThis.WebSocketPair or options.createWebSocketPair().');
}

function validateNonNegativeIntegerOption(name: string, value: number | undefined): void {
  if (value === undefined) {
    return;
  }

  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid ${name} value: ${String(value)}. Expected a non-negative integer.`);
  }
}

function isWebSocketUpgradeRequest(request: Request): boolean {
  return request.headers.get('upgrade')?.toLowerCase() === 'websocket';
}

function isCloudflareWorkerWebSocketBinding(binding: unknown): binding is CloudflareWorkerWebSocketBinding {
  return typeof binding === 'object'
    && binding !== null
    && 'fetch' in binding
    && typeof binding.fetch === 'function';
}

function createWebSocketCloseLifecycle(socket: CloudflareWorkerWebSocket): Promise<void> {
  if (socket.readyState === WEBSOCKET_CLOSED_READY_STATE) {
    return Promise.resolve();
  }

  const lifecycle = createDeferred<void>();
  socket.addEventListener('close', () => lifecycle.resolve(), { once: true });

  if (socket.readyState === WEBSOCKET_CLOSED_READY_STATE) {
    lifecycle.resolve();
  }

  return lifecycle.promise;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

function watchTimedOutCloseRecovery<Env>(
  currentApplication: CloudflareWorkerApplicationGeneration<Env>,
  callbacks: {
    clearRunningApplication(): void;
    setCloseError(error: unknown): void;
    setCloseRecovery(recovery: Promise<void> | undefined): void;
  },
): Promise<void> {
  const recovery = currentApplication.adapter[ADAPTER_CLOSE_SETTLED]().then(
    () => {
      callbacks.clearRunningApplication();
    },
    (error: unknown) => {
      callbacks.setCloseError(error);
      throw error;
    },
  );
  const recoveryWithCleanup = recovery.finally(() => {
    callbacks.setCloseRecovery(undefined);
  });

  void recoveryWithCleanup.catch(() => undefined);

  return recoveryWithCleanup;
}

function createShutdownTimeoutMessage(timeoutMs: number): string {
  return `Cloudflare Workers adapter shutdown timeout exceeded ${String(timeoutMs)}ms.`;
}

function isShutdownTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.message === createShutdownTimeoutMessage(DEFAULT_SHUTDOWN_TIMEOUT_MS);
}

function createShutdownResponse(): Response {
  return new Response(JSON.stringify({
    error: {
      code: 'SERVICE_UNAVAILABLE',
      message: 'Server is shutting down.',
      status: 503,
    },
  }), {
    headers: {
      'content-type': 'application/json',
    },
    status: 503,
  });
}

function createLifecycleTrackedResponse(
  response: Response,
): { lifecycle: Promise<void>; response: Response } {
  const responseBody = response.body;

  if (!responseBody
    || response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'text/event-stream') {
    return { lifecycle: Promise.resolve(), response };
  }

  const lifecycle = createDeferred<void>();
  const reader = responseBody.getReader();
  try {
    const trackedBody = new ReadableStream<Uint8Array>({
      async cancel(reason) {
        try {
          await reader.cancel(reason);
          lifecycle.resolve();
        } catch (error) {
          lifecycle.reject(error);
          throw error;
        }
      },
      async pull(controller) {
        try {
          const result = await reader.read();

          if (result.done) {
            controller.close();
            lifecycle.resolve();
            return;
          }

          controller.enqueue(result.value);
        } catch (error) {
          controller.error(error);
          lifecycle.reject(error);
        }
      },
    });

    return {
      lifecycle: lifecycle.promise,
      response: new Response(trackedBody, response),
    };
  } catch (error) {
    // A queued pull can outlive setup, but this lifecycle was never handed off.
    lifecycle.resolve();
    try {
      try {
        void reader.cancel(error).catch(() => undefined);
      } finally {
        reader.releaseLock();
      }
    } catch {
      // Cleanup must not replace the handoff error.
    }
    throw error;
  }
}

function waitForCloseWithTimeout(closePromise: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timeoutHandle = setTimeout(() => {
      reject(new Error(createShutdownTimeoutMessage(timeoutMs)));
    }, timeoutMs);

    void closePromise.then(
      () => {
        clearTimeout(timeoutHandle);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timeoutHandle);
        reject(error);
      },
    );
  });
}

interface Deferred<T> {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T | PromiseLike<T>) => void;
}

declare global {
  interface ResponseInit {
    webSocket?: CloudflareWorkerWebSocket;
  }

  interface GlobalThis {
    WebSocketPair?: new () => CloudflareWorkerWebSocketPair;
  }
}
