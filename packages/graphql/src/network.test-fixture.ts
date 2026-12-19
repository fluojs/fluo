import { createNodeTestApplication } from './test-support/application.js';
import type { HttpApplicationAdapter } from '@fluojs/http';
import { HTTP_APPLICATION_ADAPTER } from '@fluojs/runtime/internal';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import { afterEach, expect } from 'vitest';
import { WebSocket } from 'ws';

type GraphqlTestApplication = Awaited<ReturnType<typeof createNodeTestApplication>>;
type GraphqlTestApplications = Map<number, GraphqlTestApplication | undefined>;
type Closeable = { close: () => Promise<void> };

type Cleanup = () => void | Promise<void>;

/**
 * Releases all acquired resources in reverse order, including after a failed close.
 * @param cleanups Registrations consumed by this call.
 * @param failures Earlier failures to preserve ahead of cleanup errors.
 * @returns Completion after all releases, rejecting with the original or aggregated errors.
 */
export async function drainNetworkResources(cleanups: Cleanup[], failures: unknown[] = []): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'GraphQL operation or network cleanup failed.');
}

/**
 * Runs a network test without letting cleanup mask the first failure.
 * @param operation Test body that registers releases as it acquires resources.
 * @returns Completion of the body and every registered release.
 */
export async function withNetworkCleanup(operation: (defer: (cleanup: Cleanup) => void) => Promise<void>): Promise<void> {
  const cleanups: Cleanup[] = [];
  const failures: unknown[] = [];
  try {
    await operation((cleanup) => { cleanups.push(cleanup); });
  } catch (error) {
    failures.push(error);
  }
  await drainNetworkResources(cleanups, failures);
}

/**
 * Owns the application and reader across an SSE test, including partial setup.
 * @param app Application closed after the client is released.
 * @param controller Client request controller aborted during teardown.
 * @param operation Test body that registers its reader before asserting on the response.
 * @returns Completion after reader cancellation, lock release, abort and application close.
 */
export async function withSseCleanup(
  app: Closeable,
  controller: AbortController,
  operation: (acquire: (reader: ReadableStreamDefaultReader<Uint8Array> | undefined) => void) => Promise<void>,
): Promise<void> {
  await withNetworkCleanup(async (defer) => {
    defer(() => app.close());
    defer(() => controller.abort());
    await operation((reader) => {
      if (!reader) return;
      defer(() => reader.releaseLock());
      defer(() => reader.cancel());
    });
  });
}

/** Registers a cleanup stack for the current suite and tracks sockets before handshake. */
export function createNetworkResources() {
  const cleanups: Cleanup[] = [];
  afterEach(() => drainNetworkResources(cleanups));
  function defer(cleanup: Cleanup): void {
    cleanups.push(cleanup);
  }

  function createSocket(port: number): WebSocket {
    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/graphql`, 'graphql-transport-ws');
    defer(async () => {
      if (socket.readyState === WebSocket.CLOSED) return;
      if (socket.readyState === WebSocket.CONNECTING) {
        // A rejected upgrade has no established connection. ws reports the
        // intentional handshake cancellation as an error before emitting close.
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            reject(new Error('Timed out cancelling WebSocket handshake.'));
          }, 2_000);
          const cancelled = (error: Error) => {
            if (error.message !== 'WebSocket was closed before the connection was established') reject(error);
          };
          const closed = () => {
            cleanup();
            resolve();
          };
          const cleanup = () => {
            clearTimeout(timeout);
            socket.off('error', cancelled);
            socket.off('close', closed);
          };
          socket.once('error', cancelled);
          socket.once('close', closed);
          socket.terminate();
        });
        return;
      }
      const closed = onceWebSocketClosed(socket);
      socket.terminate();
      await closed;
    });
    return socket;
  }

  async function openSocket(port: number): Promise<WebSocket> {
    const socket = createSocket(port);
    await observeSocket<void>(socket, 'open', (resolve) => {
      const opened = () => resolve();
      socket.once('open', opened);
      return () => socket.off('open', opened);
    });
    return socket;
  }

  async function connect(port: number, payload?: Record<string, unknown>): Promise<WebSocket> {
    const socket = await openSocket(port);
    const acknowledgement = onceGraphqlWebSocketMessage(socket);
    socket.send(JSON.stringify({ payload, type: 'connection_init' }));
    await expect(acknowledgement).resolves.toEqual({ type: 'connection_ack' });
    return socket;
  }

  return { defer, createSocket, openSocket, connect };
}

function observeSocket<T>(
  socket: WebSocket,
  event: string,
  subscribe: (resolve: (value: T) => void, reject: (error: unknown) => void) => () => void,
): Promise<T> {
  let unsubscribe: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout>;
  const closed = (code: number, reason: Buffer) => {
    fail(new Error(`Socket closed before ${event}: ${code} ${reason.toString()}`));
  };
  let fail: (error: unknown) => void;
  return new Promise<T>((resolve, reject) => {
    fail = reject;
    timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 2_000);
    socket.once('error', fail);
    if (event !== 'close') socket.once('close', closed);
    unsubscribe = subscribe(resolve, reject);
  }).finally(() => {
    clearTimeout(timeout);
    socket.off('error', fail);
    socket.off('close', closed);
    unsubscribe?.();
  });
}

/**
 * Observes the next close frame, including the peer's diagnostic.
 * @param socket Connection to observe before initiating shutdown.
 * @returns Close code and decoded reason.
 */
export function onceWebSocketCloseEvent(socket: WebSocket) {
  return observeSocket<{ code: number; reason: string }>(socket, 'close', (resolve) => {
    const closed = (code: number, reason: Buffer) => resolve({ code, reason: reason.toString() });
    socket.once('close', closed);
    return () => socket.off('close', closed);
  });
}

/**
 * Waits for a close frame without consuming the peer's diagnostic.
 * @param socket Active connection.
 * @returns Completion when the socket closes.
 */
export async function onceWebSocketClosed(socket: WebSocket): Promise<void> {
  await onceWebSocketCloseEvent(socket);
}

/**
 * Subscribes to close before asking the client to disconnect.
 * @param socket Open client connection.
 * @returns Completion of the close handshake.
 */
export async function closeSocket(socket: WebSocket): Promise<void> {
  const closed = onceWebSocketClosed(socket);
  socket.close();
  await closed;
}

type Message = { type: string; payload?: { data?: Record<string, unknown> } };

/**
 * Captures consecutive GraphQL frames with one bounded listener.
 * @param socket Connection observed before sending the operation.
 * @param count Positive number of frames expected.
 * @returns Decoded messages in arrival order.
 */
export function readGraphqlWebSocketMessages(socket: WebSocket, count: number): Promise<Message[]> {
  return observeSocket<Message[]>(socket, `${count} messages`, (resolve, reject) => {
    const messages: Message[] = [];
    const receive = (data: WebSocket.RawData) => {
      try {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data;
        messages.push(JSON.parse(new TextDecoder().decode(bytes)));
        if (messages.length === count) resolve(messages);
      } catch (error) {
        reject(error);
      }
    };
    socket.on('message', receive);
    return () => socket.off('message', receive);
  });
}

/**
 * Reads the next GraphQL message.
 * @param socket Connection to observe.
 * @returns The first decoded frame.
 */
export async function onceGraphqlWebSocketMessage(socket: WebSocket) {
  const [message] = await readGraphqlWebSocketMessages(socket, 1);
  return message;
}

/**
 * Owns GraphQL test applications and maps logical port tokens to bound ports.
 * @returns Application creation, port-token allocation, and bound-port resolution helpers.
 */
export function createGraphqlNetworkFixture(): {
  readonly bootstrapNodeApplication: (
    ...args: Parameters<typeof createNodeTestApplication>
  ) => Promise<GraphqlTestApplication>;
  readonly findAvailablePort: () => Promise<number>;
  readonly resolvePort: (port: number) => Promise<number>;
} {
  const applications: GraphqlTestApplications = new Map();
  let nextPortToken = 65_535;

  afterEach(async () => {
    await closeGraphqlTestApplications(applications);
  });

  return {
    async bootstrapNodeApplication(rootModule, options): Promise<GraphqlTestApplication> {
      const token = options?.port;
      const app = await createNodeTestApplication(
        rootModule,
        {
          ...options,
          host: options?.host ?? '127.0.0.1',
          ...(token !== undefined && applications.has(token) ? { port: 0 } : {}),
        },
      );

      if (token !== undefined && applications.has(token)) {
        applications.set(token, app);
      }

      return app;
    },
    async findAvailablePort(): Promise<number> {
      nextPortToken += 1;
      applications.set(nextPortToken, undefined);
      return nextPortToken;
    },
    async resolvePort(port: number): Promise<number> {
      const app = applications.get(port);

      if (!app) {
        throw new Error('Expected a GraphQL test application owned by its port token.');
      }

      return await getBoundPort(app);
    },
  };
}

/**
 * Closes every owned application while retaining failed owners for cleanup evidence.
 * @param applications Applications indexed by their logical port tokens.
 * @returns Completion after every close settles, or an aggregate of close failures.
 */
export async function closeGraphqlTestApplications<T extends Closeable>(
  applications: Map<number, T | undefined>,
): Promise<void> {
  const owners = Array.from(applications.entries()).filter(
    (entry): entry is [number, T] => entry[1] !== undefined,
  );
  const results = await Promise.allSettled(owners.map(async ([, app]) => await app.close()));
  const errors: unknown[] = [];

  for (const [index, result] of results.entries()) {
    const [token] = owners[index]!;
    if (result.status === 'fulfilled') {
      applications.delete(token);
    } else {
      errors.push(result.reason);
    }
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, 'Failed to close GraphQL test applications.');
  }
}

/**
 * Resolves the native port bound by a test application's Node adapter.
 * @param app Application exposing its registered HTTP adapter.
 * @returns The numeric port of the listening server.
 */
export async function getBoundPort(app: { get<T>(token: unknown): Promise<T> }): Promise<number> {
  const adapter = await app.get<HttpApplicationAdapter>(HTTP_APPLICATION_ADAPTER);

  if (!(adapter instanceof NodeHttpApplicationAdapter)) {
    throw new Error('Expected a Node HTTP application adapter.');
  }

  const address = adapter.getServer().address();

  if (!address || typeof address === 'string') {
    throw new Error('Expected the GraphQL test server to have a bound port.');
  }

  return address.port;
}
