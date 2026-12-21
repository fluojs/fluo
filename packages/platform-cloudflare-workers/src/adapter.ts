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
const ADAPTER_TIMED_OUT_DRAIN = Symbol('CloudflareWorkerAdapterTimedOutDrain');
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

/** A fetch-capable application generation whose admission and shutdown are owned by its Worker host. */
export interface CloudflareWorkerApplicationGeneration<Env = unknown>
  extends CloudflareWorkerHandler<Env> {
  readonly adapter: CloudflareWorkerHttpApplicationAdapter;
  readonly app: Application;

  /**
   * Close this generation through its host, without affecting any replacement generation.
   *
   * @param signal Signal passed to shutdown hooks if this call starts shutdown.
   * @returns The shared close result, or completion if the generation has already been released.
   */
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
  private closeTimeout?: { readonly error: WorkerShutdownTimeoutError; readonly drain: Promise<void> };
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

    this.closeTimeout = undefined;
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
    this.closeResult = waitForCloseWithTimeout(closeInFlight, DEFAULT_SHUTDOWN_TIMEOUT_MS, (error) => {
      // Runtime teardown may report the timeout after the drain itself settles.
      this.closeTimeout = { error, drain: closeInFlight };
    });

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

  [ADAPTER_TIMED_OUT_DRAIN](closeError: unknown): Promise<void> | undefined {
    const timeout = this.closeTimeout;
    if (timeout && containsCloseError(closeError, timeout.error)) {
      return timeout.drain;
    }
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

interface RunningWorkerApplication<Env> {
  readonly ready: Promise<CloudflareWorkerApplicationGeneration<Env>>;
  close?: Promise<void>;
  canRetryClose?: boolean;
  recovery?: Promise<void>;
}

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
  private configuration?: CloudflareWorkerHostConfiguration;
  private runningApplication?: RunningWorkerApplication<Env>;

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
   * `{ fetch: host.fetch }` without losing host ownership. A request that overlaps shutdown
   * before admission receives a JSON 503 rather than following a replacement generation.
   */
  readonly fetch = async (
    request: Request,
    env: Env,
    executionContext: CloudflareWorkerExecutionContext,
  ): Promise<Response> => {
    if (this.runningApplication?.close) {
      return createShutdownResponse();
    }

    const generation = await this.getRunningApplication(env).ready;
    return generation.fetch(request, env, executionContext);
  };

  /**
   * Stop accepting new requests immediately and close the current generation.
   *
   * @param signal Signal passed to shutdown hooks if this call starts shutdown.
   * @returns The generation's shared close result, including any drain timeout.
   */
  readonly close = (signal?: string): Promise<void> => this.closeApplication(this.runningApplication, signal);

  private closeApplication(
    application: RunningWorkerApplication<Env> | undefined,
    signal: string | undefined,
  ): Promise<void> {
    if (!application || this.runningApplication !== application) {
      return Promise.resolve();
    }

    if (!application.close || application.canRetryClose) {
      application.canRetryClose = false;
      application.close = this.finishClose(application, signal);
    }
    return application.close;
  }

  private async finishClose(application: RunningWorkerApplication<Env>, signal: string | undefined): Promise<void> {
    const { adapter, app } = await application.ready;

    try {
      await app.close(signal);
    } catch (error) {
      const timedOutDrain = adapter[ADAPTER_TIMED_OUT_DRAIN](error);
      if (timedOutDrain) {
        const recovery = timedOutDrain
          .then(() => app.close(signal))
          .then(
            () => this.releaseApplication(application),
            (recoveryError: unknown) => {
              application.close = recovery;
              throw recoveryError;
            },
          );
        application.recovery = recovery;
        void recovery.catch(() => undefined);
      } else {
        // Keep the rejected close as the ingress gate until an explicit retry replaces it.
        application.canRetryClose = true;
      }
      throw error;
    }

    this.releaseApplication(application);
  }

  /** Resolve a usable generation, waiting for shutdown or timeout recovery to finish before restarting. */
  readonly ready = async (
    ...args: Mode extends 'environment' ? [env: Env] : []
  ): Promise<CloudflareWorkerApplicationGeneration<Env>> => {
    while (true) {
      const application = this.getRunningApplication(args[0]);
      if (!application.close) {
        const generation = await application.ready;
        if (!application.close) {
          return generation;
        }
      }
      await application.close.catch((error: unknown) => {
        if (application.recovery) {
          return application.recovery;
        }
        throw error;
      });
    }
  };

  private releaseApplication(application: RunningWorkerApplication<Env>): void {
    if (this.runningApplication === application) {
      this.runningApplication = undefined;
    }
  }

  private getRunningApplication(env: Env | undefined): RunningWorkerApplication<Env> {
    if (!this.runningApplication) {
      const application: RunningWorkerApplication<Env> = {
        ready: Promise.resolve().then(() => this.createApplication(env, application)),
      };
      this.runningApplication = application;
      void application.ready.catch(() => this.releaseApplication(application));
    }

    return this.runningApplication;
  }

  private async createApplication(
    env: Env | undefined,
    application: RunningWorkerApplication<Env>,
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
      close: (signal) => this.closeApplication(application, signal),
      fetch: async (request, requestEnvironment, executionContext) => {
        if (application.close) {
          return createShutdownResponse();
        }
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

class WorkerShutdownTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Cloudflare Workers adapter shutdown timeout exceeded ${String(timeoutMs)}ms.`);
  }
}

function containsCloseError(closeError: unknown, target: WorkerShutdownTimeoutError): boolean {
  const pending: unknown[] = [closeError];
  const visited = new Set<AggregateError>();

  while (pending.length > 0) {
    const error = pending.pop();
    if (error === target) {
      return true;
    }
    if (error instanceof AggregateError && !visited.has(error)) {
      visited.add(error);
      for (const nested of error.errors) {
        pending.push(nested);
      }
    }
  }

  return false;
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

function waitForCloseWithTimeout(
  closePromise: Promise<void>,
  timeoutMs: number,
  onTimeout: (error: WorkerShutdownTimeoutError) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timeoutHandle = setTimeout(() => {
      const error = new WorkerShutdownTimeoutError(timeoutMs);
      onTimeout(error);
      reject(error);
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
