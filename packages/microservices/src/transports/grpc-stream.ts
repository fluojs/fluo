/** Writable call surface used by the gRPC stream adapter. */
export interface GrpcWritableStreamLike {
  cancel?(): void;
  destroy?(err?: Error): void;
  emit?(event: 'error', error: Error): unknown;
  end(): void;
  write(data: unknown): boolean;
}

/** Readable call surface, including grpc-js server-side cancellation. */
export interface GrpcReadableStreamLike {
  cancel?(): void;
  destroy?(err?: Error): void;
  off?(event: string, listener: (...args: unknown[]) => void): this;
  on(event: 'data', listener: (data: unknown) => void): this;
  on(event: 'end', listener: () => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: string, listener: (...args: unknown[]) => void): this;
  removeListener?(event: string, listener: (...args: unknown[]) => void): this;
}

/** Bidirectional call surface used for incoming and outgoing streams. */
export interface GrpcDuplexStreamLike extends GrpcReadableStreamLike, GrpcWritableStreamLike {}

interface GrpcReadableAsyncIterableOptions {
  readonly abortErrorMessage?: string | undefined;
  readonly externalAbortCleanup?: (() => void) | undefined;
  readonly localFailure?: { readonly error: Error | undefined } | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Adapts stream data and terminal events into an iterator without losing cancellation.
 * @param stream The native call being read.
 * @param options Caller cancellation and original writer failure state.
 * @returns An iterator that terminates on EOF, error, cancellation, or early return.
 */
export function grpcReadableToAsyncIterable(
  stream: GrpcReadableStreamLike,
  options: GrpcReadableAsyncIterableOptions = {},
): AsyncIterable<unknown> {
  const { signal } = options;
  const abortErrorMessage = options.abortErrorMessage ?? 'gRPC stream aborted.';
  const buffer: unknown[] = [];
  let cleanupExternalAbortListener = options.externalAbortCleanup;
  let done = false;
  let error: Error | undefined;
  let waiting: { resolve: (result: IteratorResult<unknown>) => void; reject: (err: Error) => void } | undefined;
  let removeAbortListener: (() => void) | undefined;

  const finish = (): boolean => {
    if (done) {
      return false;
    }
    done = true;
    const cleanupLocal = removeAbortListener;
    const cleanupExternal = cleanupExternalAbortListener;
    removeAbortListener = undefined;
    cleanupExternalAbortListener = undefined;
    cleanupLocal?.();
    cleanupExternal?.();
    return true;
  };

  const fail = (err: Error) => {
    const streamError = options.localFailure?.error
      ?? (signal?.aborted ? new Error(abortErrorMessage) : err);
    if (!finish()) {
      return;
    }
    error = streamError;
    if (waiting) {
      const current = waiting;
      waiting = undefined;
      current.reject(streamError);
    }
  };

  if (signal) {
    if (signal.aborted) {
      fail(new Error(abortErrorMessage));
      stream.cancel?.();
    } else {
      const onAbort = () => {
        if (done) {
          return;
        }
        fail(new Error(abortErrorMessage));
        stream.cancel?.();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      removeAbortListener = () => signal.removeEventListener('abort', onAbort);
    }
  }

  stream.on('data', (data: unknown) => {
    if (done) {
      return;
    }
    if (waiting) {
      const current = waiting;
      waiting = undefined;
      current.resolve({ value: data, done: false });
    } else {
      buffer.push(data);
    }
  });
  stream.on('end', () => {
    if (!finish()) {
      return;
    }
    if (waiting) {
      const current = waiting;
      waiting = undefined;
      current.resolve({ value: undefined, done: true });
    }
  });
  stream.on('error', fail);
  // grpc-js destroys a cancelled server call without emitting 'end' or 'error'.
  stream.on('cancelled', () => fail(new Error('gRPC stream cancelled.')));

  const iterator: AsyncIterator<unknown> = {
    next(): Promise<IteratorResult<unknown>> {
      if (buffer.length > 0) {
        return Promise.resolve({ value: buffer.shift(), done: false });
      }
      if (error) {
        return Promise.reject(error);
      }
      if (done) {
        return Promise.resolve({ value: undefined, done: true });
      }
      return new Promise<IteratorResult<unknown>>((resolve, reject) => {
        waiting = { resolve, reject };
      });
    },
    return(): Promise<IteratorResult<unknown>> {
      const shouldCancel = finish();
      buffer.length = 0;
      if (waiting) {
        const current = waiting;
        waiting = undefined;
        current.resolve({ value: undefined, done: true });
      }
      if (shouldCancel) {
        stream.cancel?.();
      }
      return Promise.resolve({ value: undefined, done: true });
    },
  };
  return { [Symbol.asyncIterator]: () => iterator };
}

/**
 * Sends a server stream's failure status before its writable side closes.
 * @param stream The server-owned native call.
 * @param error The mapped gRPC failure.
 */
export function failGrpcServerStream(stream: GrpcWritableStreamLike, error: Error): void {
  if (stream.emit) {
    // grpc-js's error listener records the status and ends the writable stream.
    // destroy(error) would destroy it before _final can send that status.
    stream.emit('error', error);
  } else if (stream.destroy) {
    stream.destroy(error);
  } else {
    stream.end();
  }
}

/**
 * Cancels the RPC rather than merely destroying a local Node writable stream.
 * @param stream The outbound client call.
 * @param error The original failure, already retained by the caller's result/reader.
 */
export function abortGrpcClientStream(stream: GrpcWritableStreamLike | undefined, error: Error): void {
  if (!stream) {
    return;
  }
  if (stream.cancel) {
    stream.cancel();
  } else if (stream.destroy) {
    stream.destroy(error);
  } else {
    stream.end();
  }
}
