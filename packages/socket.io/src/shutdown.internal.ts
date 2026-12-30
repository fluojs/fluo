/** Result of a bounded Socket.IO close attempt. */
export interface SocketIoCloseResult {
  readonly kind: 'closed' | 'forced';
  readonly timeoutError?: SocketIoShutdownTimeoutError;
}

/** Minimal Socket.IO server surface required for lifecycle shutdown. */
export interface SocketIoCloseTarget {
  close(callback?: () => void): unknown;
  disconnectSockets?: (close?: boolean) => unknown;
  httpServer?: unknown;
}

/** Error retained when Socket.IO shutdown exceeds the configured timeout. */
export class SocketIoShutdownTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Timed out while closing Socket.IO server after ${String(timeoutMs)}ms.`);
    this.name = 'SocketIoShutdownTimeoutError';
  }
}

function detachAdapterOwnedHttpServer(io: SocketIoCloseTarget): void {
  io.httpServer = undefined;
}

function forceDisconnectManagedClients(io: SocketIoCloseTarget): void {
  io.disconnectSockets?.(true);
}

/**
 * Close a Socket.IO server while bounding graceful cleanup time.
 *
 * @param io Socket.IO close target managed by the lifecycle service.
 * @param timeoutMs Maximum graceful close duration before managed clients are force-disconnected.
 * @returns A close result that identifies graceful completion or forced client cleanup.
 */
export function closeSocketIoServerWithTimeout(
  io: SocketIoCloseTarget,
  timeoutMs: number,
): Promise<SocketIoCloseResult> {
  return new Promise<SocketIoCloseResult>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }

      const timeoutError = new SocketIoShutdownTimeoutError(timeoutMs);

      try {
        forceDisconnectManagedClients(io);
      } catch (error) {
        settled = true;
        reject(error);
        return;
      }

      settled = true;
      resolve({ kind: 'forced', timeoutError });
    }, timeoutMs);

    detachAdapterOwnedHttpServer(io);

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      reject(error);
    };

    try {
      const closing = io.close(() => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timeout);
        resolve({ kind: 'closed' });
      });
      void Promise.resolve(closing).catch(fail);
    } catch (error) {
      fail(error);
    }
  });
}
