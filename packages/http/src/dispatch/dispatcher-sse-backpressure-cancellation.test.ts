import { Scope as ScopeDecorator } from '@fluojs/core';
import { Container } from '@fluojs/di';
import { describe, expect, it, vi } from 'vitest';

import type { FrameworkRequest, FrameworkResponse, FrameworkResponseStream, Middleware } from '../index.js';
import { assertRequestContext, Controller, createDispatcher, createHandlerMapping, Sse } from '../index.js';

interface BlockingDrainStream extends FrameworkResponseStream {
  closeCalls: number;
  readonly closeListenerCount: number;
  drainCalls: number;
  emitClose(): void;
}

type StreamingResponse = FrameworkResponse & { stream: BlockingDrainStream };

interface CancellationCase {
  readonly label: string;
  readonly prepare: (request: FrameworkRequest, response: StreamingResponse) => () => void;
}

interface BackpressureResponseOptions {
  readonly afterFailure?: () => void;
  readonly blockedDrain?: Promise<void>;
  readonly closeFailure?: Error;
  readonly drainFailure?: unknown;
  readonly onDrainStart?: () => void;
  readonly writeFailure?: unknown;
}

interface FailureCase {
  readonly createOptions: (error: Error) => BackpressureResponseOptions;
  readonly drainCalls: number;
  readonly label: string;
}

const CANCELLATION_CASES = [
  {
    label: 'the request aborts',
    prepare(request: FrameworkRequest) {
      const controller = new AbortController();
      request.signal = controller.signal;
      return () => controller.abort(new Error('client disconnected'));
    },
  },
  {
    label: 'the response stream closes',
    prepare(_request: FrameworkRequest, response: StreamingResponse) {
      return () => response.stream.emitClose();
    },
  },
] as const satisfies readonly CancellationCase[];

const FAILURE_CASES = [
  {
    createOptions(error: Error) {
      return { writeFailure: error };
    },
    drainCalls: 0,
    label: 'write',
  },
  {
    createOptions(error: Error) {
      return { drainFailure: error };
    },
    drainCalls: 1,
    label: 'drain',
  },
] as const satisfies readonly FailureCase[];

class CountingContainer extends Container {
  requestScopeDisposeCount = 0;

  override createRequestScope(): Container {
    const scope = super.createRequestScope();
    const dispose = scope.dispose.bind(scope);

    scope.dispose = async () => {
      this.requestScopeDisposeCount += 1;
      await dispose();
    };

    return scope;
  }
}

function createRequest(path: string): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers: {},
    method: 'GET',
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  };
}

function trackAbortListeners(signal: AbortSignal, escapedErrors?: unknown[]): () => number {
  const active = new Set<unknown>();
  const wrappedListeners = new Map<EventListenerOrEventListenerObject, EventListener>();
  const addEventListener = signal.addEventListener.bind(signal);
  const removeEventListener = signal.removeEventListener.bind(signal);

  signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
    if (args[0] === 'abort') {
      active.add(args[1]);
      const listener = args[1];
      if (listener && escapedErrors) {
        // Report escaped callback errors in the test body, not as an uncaught runner error.
        const wrapped: EventListener = (event) => {
          try {
            if (typeof listener === 'function') {
              listener.call(signal, event);
            } else {
              listener.handleEvent(event);
            }
          } catch (error) {
            escapedErrors.push(error);
          }
        };
        const registered = wrappedListeners.get(listener) ?? wrapped;
        wrappedListeners.set(listener, registered);
        addEventListener(args[0], registered, args[2]);
        return;
      }
    }
    addEventListener(...args);
  }) as AbortSignal['addEventListener'];
  signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
    if (args[0] === 'abort') {
      active.delete(args[1]);
      const listener = args[1];
      const wrapped = listener && wrappedListeners.get(listener);
      if (listener && wrapped) {
        wrappedListeners.delete(listener);
        removeEventListener(args[0], wrapped, args[2]);
        return;
      }
    }
    removeEventListener(...args);
  }) as AbortSignal['removeEventListener'];

  return () => active.size;
}

function createThrowingAcquisitionSource(failure: unknown): AsyncIterable<unknown> & { acquisitions: number } {
  return {
    acquisitions: 0,
    [Symbol.asyncIterator]() {
      this.acquisitions += 1;
      throw failure;
    },
  };
}

function createBackpressureResponse(options: BackpressureResponseOptions = {}): StreamingResponse {
  const closeListeners: Array<() => void> = [];
  let closed = false;

  const stream: BlockingDrainStream = {
    close() {
      if (closed) {
        return;
      }

      closed = true;
      this.closeCalls += 1;
      if (options.closeFailure) {
        throw options.closeFailure;
      }
    },
    closeCalls: 0,
    get closeListenerCount() {
      return closeListeners.length;
    },
    drainCalls: 0,
    emitClose() {
      for (const listener of [...closeListeners]) {
        listener();
      }
    },
    get closed() {
      return closed;
    },
    onClose(listener) {
      closeListeners.push(listener);
      return () => {
        const index = closeListeners.indexOf(listener);
        if (index >= 0) {
          closeListeners.splice(index, 1);
        }
      };
    },
    waitForDrain() {
      this.drainCalls += 1;
      options.onDrainStart?.();

      if (options.drainFailure) {
        const rejectedDrain = Promise.reject(options.drainFailure);
        options.afterFailure?.();
        return rejectedDrain;
      }

      return options.blockedDrain ?? Promise.resolve();
    },
    write() {
      if (options.writeFailure) {
        queueMicrotask(() => options.afterFailure?.());
        throw options.writeFailure;
      }

      return false;
    },
  };

  return {
    committed: false,
    headers: {},
    redirect(status, location) {
      this.setStatus(status);
      this.setHeader('Location', location);
      this.committed = true;
    },
    send() {
      this.committed = true;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    setStatus(code) {
      this.statusCode = code;
      this.statusSet = true;
    },
    statusCode: undefined,
    statusSet: false,
    stream,
  };
}

async function withinSseDeadline<T>(promise: Promise<T>, step: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${step}`)), 1_500);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

describe('managed SSE backpressure cancellation', () => {
  it.each(['write', 'encode', 'drain'] as const)(
    'managed SSE: %s and transport close fail -> awaits generator finally before observers and scope disposal',
    async (operation) => {
      // Given
      const failure = { operation };
      const abortController = new AbortController();
      let startCleanup: () => void = () => undefined;
      const cleanupStarted = new Promise<void>((resolve) => {
        startCleanup = resolve;
      });
      let finishCleanup: () => void = () => undefined;
      const cleanupGate = new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
      let cleanupFinished = false;
      const cleanupStates: boolean[] = [];
      const onRequestError = vi.fn(() => {
        cleanupStates.push(cleanupFinished);
      });
      const onRequestFinish = vi.fn(() => {
        cleanupStates.push(cleanupFinished);
      });
      const onError = vi.fn((_error: unknown) => {
        cleanupStates.push(cleanupFinished);
      });
      const root = new CountingContainer();
      let resourceActive = true;
      async function* source() {
        try {
          yield operation === 'encode'
            ? {
                toJSON() {
                  throw failure;
                },
              }
            : 'first';
        } finally {
          startCleanup();
          await cleanupGate;
          expect(root.requestScopeDisposeCount).toBe(0);
          expect(resourceActive).toBe(true);
          cleanupFinished = true;
        }
      }
      const iterator = source();
      const iteratorReturn = vi.spyOn(iterator, 'return');

      @ScopeDecorator('request')
      @Controller('/managed-failure-cleanup')
      class ManagedFailureCleanupController {
        onDestroy() {
          resourceActive = false;
        }

        @Sse('/')
        stream() {
          return iterator;
        }
      }

      root.register(ManagedFailureCleanupController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedFailureCleanupController }]),
        observers: [{ onRequestError, onRequestFinish }],
        onError,
        rootContainer: root,
      });
      const request = createRequest('/managed-failure-cleanup');
      request.signal = abortController.signal;
      const response = createBackpressureResponse({
        closeFailure: new Error('transport close failed'),
        drainFailure: operation === 'drain' ? failure : undefined,
        writeFailure: operation === 'write' ? failure : undefined,
      });
      const send = vi.spyOn(response, 'send');

      // When
      const dispatch = dispatcher.dispatch(request, response);
      try {
        // Then
        const cleanupBegan = await withinSseDeadline(
          Promise.race([cleanupStarted.then(() => true), dispatch.then(() => false)]),
          'iterator cleanup to start',
        );
        expect(cleanupBegan).toBe(true);
        expect(response.stream.closeCalls).toBe(1);
        expect(iteratorReturn).toHaveBeenCalledTimes(1);
        expect(root.requestScopeDisposeCount).toBe(0);
        expect(onRequestFinish).not.toHaveBeenCalled();
        expect(onRequestError).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
        abortController.abort();
      } finally {
        finishCleanup();
        await withinSseDeadline(dispatch, 'dispatch to finish');
      }
      expect(cleanupFinished).toBe(true);
      expect(onRequestError).toHaveBeenCalledExactlyOnceWith(expect.any(Object), failure);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toBe(failure);
      expect(onRequestFinish).toHaveBeenCalledTimes(1);
      expect(cleanupStates).toEqual([true, true, true]);
      expect(root.requestScopeDisposeCount).toBe(1);
      expect(resourceActive).toBe(false);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each(['write', 'encode', 'drain', 'close'] as const)(
    'managed SSE: %s is the first failure and return rejects -> reports the first failure exactly once',
    async (operation) => {
      // Given
      const failure = new Error(`${operation} failed`);
      const cleanupFailure = new Error('cleanup failed');
      const closeFailure = operation === 'close' ? failure : new Error('transport close failed');
      async function* source() {
        try {
          yield operation === 'encode'
            ? {
                toJSON() {
                  throw failure;
                },
              }
            : 'first';
        } finally {
          await Promise.reject(cleanupFailure);
        }
      }
      const iterator = source();
      const iteratorReturn = vi.spyOn(iterator, 'return');
      const onRequestError = vi.fn();
      const onError = vi.fn();

      @Controller('/managed-rejecting-cleanup')
      class ManagedRejectingCleanupController {
        @Sse('/')
        stream() {
          return iterator;
        }
      }

      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedRejectingCleanupController }]),
        observers: [{ onRequestError }],
        onError,
        rootContainer: new Container().register(ManagedRejectingCleanupController),
      });
      const response = createBackpressureResponse({
        closeFailure,
        drainFailure: operation === 'drain' ? failure : undefined,
        writeFailure: operation === 'write' ? failure : undefined,
      });
      const send = vi.spyOn(response, 'send');
      const request = createRequest('/managed-rejecting-cleanup');
      if (operation === 'close') {
        request.isAborted = () => response.stream.drainCalls > 0;
      }

      // When
      await dispatcher.dispatch(request, response);

      // Then
      expect(iteratorReturn).toHaveBeenCalledTimes(1);
      expect(onRequestError).toHaveBeenCalledExactlyOnceWith(expect.any(Object), failure);
      expect(onRequestError.mock.calls[0]?.[1]).toBe(failure);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toBe(failure);
      expect(response.stream.closeCalls).toBe(1);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('managed SSE: source read rejects undefined, close throws and cleanup rejects -> retains the original thrown value', async () => {
    // Given
    const iteratorReturn = vi.fn(async () => {
      throw new Error('cleanup failed');
    });
    const source: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => Promise.reject(undefined),
          return: iteratorReturn,
        };
      },
    };
    const onRequestError = vi.fn();
    const onError = vi.fn();

    @Controller('/managed-read-failure')
    class ManagedReadFailureController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedReadFailureController }]),
      observers: [{ onRequestError }],
      onError,
      rootContainer: new Container().register(ManagedReadFailureController),
    });
    const response = createBackpressureResponse({ closeFailure: new Error('transport close failed') });
    const send = vi.spyOn(response, 'send');

    // When
    await dispatcher.dispatch(createRequest('/managed-read-failure'), response);

    // Then
    expect(iteratorReturn).toHaveBeenCalledTimes(1);
    expect(onRequestError).toHaveBeenCalledExactlyOnceWith(expect.any(Object), undefined);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeUndefined();
    expect(response.stream.closeCalls).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('managed SSE: iterator acquisition throws before commit -> standard error path writes the error and leaves no transport listeners', async () => {
    // Given
    const failure = new Error('iterator acquisition failed');
    const source = createThrowingAcquisitionSource(failure);
    const events: string[] = [];
    const onError = vi.fn((_error: unknown) => {
      events.push('onError');
      return false;
    });
    const root = new CountingContainer();

    @ScopeDecorator('request')
    @Controller('/managed-acquisition-failure')
    class ManagedAcquisitionFailureController {
      onDestroy() {
        events.push('dispose');
      }

      @Sse('/')
      stream() {
        return source;
      }
    }

    root.register(ManagedAcquisitionFailureController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedAcquisitionFailureController }]),
      observers: [
        {
          onRequestError(_context, error) {
            expect(error).toBe(failure);
            events.push('onRequestError');
          },
          onRequestFinish() {
            events.push('onRequestFinish');
          },
        },
      ],
      onError,
      rootContainer: root,
    });
    const request = createRequest('/managed-acquisition-failure');
    const abortController = new AbortController();
    request.signal = abortController.signal;
    const activeAbortListeners = trackAbortListeners(abortController.signal);
    const response = createBackpressureResponse();
    const send = vi.spyOn(response, 'send');

    // When
    await dispatcher.dispatch(request, response);

    // Then
    expect(source.acquisitions).toBe(1);
    expect(onError.mock.calls[0]?.[0]).toBe(failure);
    expect(events).toEqual(['onRequestError', 'onError', 'onRequestFinish', 'dispose']);
    expect(root.requestScopeDisposeCount).toBe(1);
    expect(response.statusCode).toBe(500);
    expect(response.headers['Content-Type']).not.toBe('text/event-stream; charset=utf-8');
    expect(send).toHaveBeenCalledTimes(1);
    expect(response.committed).toBe(true);
    expect(response.stream.closeListenerCount).toBe(0);
    expect(activeAbortListeners()).toBe(0);
  });

  it('managed SSE: iterator acquisition throws without observers or onError -> default error writer handles the failure', async () => {
    // Given
    const source = createThrowingAcquisitionSource(new Error('iterator acquisition failed'));

    @Controller('/managed-acquisition-default-error')
    class ManagedAcquisitionDefaultErrorController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedAcquisitionDefaultErrorController }]),
      rootContainer: new Container().register(ManagedAcquisitionDefaultErrorController),
    });
    const response = createBackpressureResponse();
    const send = vi.spyOn(response, 'send');

    // When
    await dispatcher.dispatch(createRequest('/managed-acquisition-default-error'), response);

    // Then
    expect(source.acquisitions).toBe(1);
    expect(response.statusCode).toBe(500);
    expect(send).toHaveBeenCalledTimes(1);
    expect(response.stream.closeListenerCount).toBe(0);
  });

  it('managed SSE: iterator acquisition throws after the response was committed -> reports through observers without replacing the response', async () => {
    // Given
    const failure = new Error('iterator acquisition failed');
    const source = createThrowingAcquisitionSource(failure);
    const onRequestError = vi.fn();
    const onRequestFinish = vi.fn();
    const onError = vi.fn();

    @Controller('/managed-acquisition-committed')
    class ManagedAcquisitionCommittedController {
      @Sse('/')
      stream() {
        assertRequestContext().response.committed = true;
        return source;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedAcquisitionCommittedController }]),
      observers: [{ onRequestError, onRequestFinish }],
      onError,
      rootContainer: new Container().register(ManagedAcquisitionCommittedController),
    });
    const request = createRequest('/managed-acquisition-committed');
    const abortController = new AbortController();
    request.signal = abortController.signal;
    const activeAbortListeners = trackAbortListeners(abortController.signal);
    const response = createBackpressureResponse();
    const send = vi.spyOn(response, 'send');

    // When
    await dispatcher.dispatch(request, response);

    // Then
    expect(onRequestError).toHaveBeenCalledExactlyOnceWith(expect.any(Object), failure);
    expect(onError.mock.calls[0]?.[0]).toBe(failure);
    expect(onRequestFinish).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(response.statusCode).toBeUndefined();
    expect(response.stream.closeListenerCount).toBe(0);
    expect(activeAbortListeners()).toBe(0);
  });

  it('managed SSE: response commit fails after iterator acquisition -> releases the iterator once and reports the original failure', async () => {
    // Given
    const failure = new Error('header write failed');
    const iteratorReturn = vi.fn(async () => ({ done: true as const, value: undefined }));
    const iteratorNext = vi.fn(async () => ({ done: false as const, value: 'first' }));
    const source: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]() {
        return { next: iteratorNext, return: iteratorReturn };
      },
    };
    const onRequestError = vi.fn();

    @Controller('/managed-commit-failure')
    class ManagedCommitFailureController {
      @Sse('/')
      stream() {
        return source;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedCommitFailureController }]),
      observers: [{ onRequestError }],
      rootContainer: new Container().register(ManagedCommitFailureController),
    });
    const response = createBackpressureResponse();
    const setHeader = response.setHeader.bind(response);
    response.setHeader = (name, value) => {
      if (name === 'X-Accel-Buffering') {
        throw failure;
      }
      setHeader(name, value);
    };

    // When
    await dispatcher.dispatch(createRequest('/managed-commit-failure'), response);

    // Then
    expect(iteratorNext).not.toHaveBeenCalled();
    expect(iteratorReturn).toHaveBeenCalledTimes(1);
    expect(onRequestError).toHaveBeenCalledExactlyOnceWith(expect.any(Object), failure);
    expect(response.statusCode).toBe(500);
    expect(response.stream.closeListenerCount).toBe(0);
  });

  it.each(['abort', 'flush'] as const)(
    'managed SSE: %s failure closes once and reports the first error after iterator cleanup',
    async (phase) => {
      // Given
      const firstFailure = new Error(`${phase} failed`);
      const cleanupFailure = new Error('iterator cleanup failed');
      const abortController = new AbortController();
      const escapedAbortErrors: unknown[] = [];
      const activeAbortListeners = trackAbortListeners(abortController.signal, escapedAbortErrors);
      let markDrainStarted = () => {};
      const drainStarted = new Promise<void>((resolve) => {
        markDrainStarted = resolve;
      });
      let finishDrain = () => {};
      const blockedDrain = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      let markCleanupStarted = () => {};
      const cleanupStarted = new Promise<void>((resolve) => {
        markCleanupStarted = resolve;
      });
      let finishCleanup = () => {};
      const cleanupGate = new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
      let committedAtFlush = false;
      const response = createBackpressureResponse({
        blockedDrain,
        closeFailure: phase === 'abort' ? firstFailure : new Error('transport close failed'),
        onDrainStart: markDrainStarted,
      });
      if (phase === 'flush') {
        response.stream.flush = () => {
          committedAtFlush = response.committed;
          throw firstFailure;
        };
      }
      const close = vi.spyOn(response.stream, 'close');
      const send = vi.spyOn(response, 'send');
      const iteratorReturn = vi.fn(async () => {
        markCleanupStarted();
        await cleanupGate;
        throw cleanupFailure;
      });
      const source: AsyncIterable<string> = {
        [Symbol.asyncIterator]() {
          return { next: async () => ({ done: false, value: 'first' }), return: iteratorReturn };
        },
      };

      @ScopeDecorator('request')
      @Controller('/managed-transport-failure')
      class ManagedTransportFailureController {
        @Sse('/')
        stream() {
          return source;
        }
      }

      const root = new CountingContainer();
      root.register(ManagedTransportFailureController);
      const onRequestError = vi.fn();
      const onRequestFinish = vi.fn();
      const onError = vi.fn();
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedTransportFailureController }]),
        observers: [{ onRequestError, onRequestFinish }],
        onError,
        rootContainer: root,
      });
      const request = createRequest('/managed-transport-failure');
      request.signal = abortController.signal;

      // When
      const dispatch = dispatcher.dispatch(request, response);
      let whileCleanup: number[];
      try {
        if (phase === 'abort') {
          await withinSseDeadline(drainStarted, 'the first drain');
          abortController.abort();
        }
        await withinSseDeadline(cleanupStarted, 'iterator cleanup to start');
        whileCleanup = [
          close.mock.calls.length,
          onRequestError.mock.calls.length,
          onError.mock.calls.length,
          onRequestFinish.mock.calls.length,
          root.requestScopeDisposeCount,
        ];
      } finally {
        finishCleanup();
        finishDrain();
        await withinSseDeadline(dispatch, 'dispatch to finish');
      }

      // Then
      expect(whileCleanup).toEqual([1, 0, 0, 0, 0]);
      expect(escapedAbortErrors).toEqual([]);
      expect(onRequestError).toHaveBeenCalledTimes(1);
      expect(onRequestError.mock.calls[0]?.[1]).toBe(firstFailure);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toBe(firstFailure);
      expect(iteratorReturn).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(onRequestFinish).toHaveBeenCalledTimes(1);
      expect(root.requestScopeDisposeCount).toBe(1);
      expect(activeAbortListeners()).toBe(0);
      expect(response.stream.closeListenerCount).toBe(0);
      expect(send).not.toHaveBeenCalled();
      if (phase === 'flush') {
        expect(committedAtFlush).toBe(true);
      }
    },
  );

  it('managed SSE: source reports done -> does not call return redundantly', async () => {
    // Given
    async function* source() {
      yield 'first';
    }
    const iterator = source();
    const iteratorReturn = vi.spyOn(iterator, 'return');

    @Controller('/managed-completed')
    class ManagedCompletedController {
      @Sse('/')
      stream() {
        return iterator;
      }
    }

    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ManagedCompletedController }]),
      rootContainer: new Container().register(ManagedCompletedController),
    });
    const response = createBackpressureResponse();
    response.stream.write = () => true;

    // When
    await dispatcher.dispatch(createRequest('/managed-completed'), response);

    // Then
    expect(iteratorReturn).not.toHaveBeenCalled();
    expect(response.stream.closeCalls).toBe(1);
  });

  it.each(CANCELLATION_CASES)(
    'does not let a blocked drain delay iterator cleanup or request-scope disposal when $label',
    async ({ prepare }) => {
      // Given
      let iteratorCleanupCalls = 0;
      let startDrain: () => void = () => undefined;
      const drainStarted = new Promise<void>((resolve) => {
        startDrain = resolve;
      });
      let releaseDrain: () => void = () => undefined;
      const blockedDrain = new Promise<void>((resolve) => {
        releaseDrain = resolve;
      });
      const onRequestError = vi.fn();
      const source: AsyncIterable<string> = {
        [Symbol.asyncIterator]() {
          let sentFirst = false;
          return {
            next() {
              if (sentFirst) {
                return Promise.resolve({ done: true, value: undefined });
              }
              sentFirst = true;
              return Promise.resolve({ done: false, value: 'first' });
            },
            return() {
              iteratorCleanupCalls += 1;
              return Promise.resolve({ done: true, value: undefined });
            },
          };
        },
      };

      @Controller('/managed-blocked-drain')
      class ManagedBlockedDrainController {
        @Sse('/')
        stream() {
          return source;
        }
      }

      const middleware: Middleware = {
        async handle(_context, next) {
          await next();
        },
      };
      const root = new CountingContainer().register(ManagedBlockedDrainController);
      const dispatcher = createDispatcher({
        appMiddleware: [middleware],
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedBlockedDrainController }]),
        observers: [{ onRequestError }],
        rootContainer: root,
      });
      const request = createRequest('/managed-blocked-drain');
      const response = createBackpressureResponse({ blockedDrain, onDrainStart: startDrain });
      const write = vi.spyOn(response.stream, 'write');
      const cancel = prepare(request, response);

      // When
      const dispatch = dispatcher.dispatch(request, response);
      try {
        await withinSseDeadline(drainStarted, 'blocked drain to start');
        expect(write).toHaveBeenCalledExactlyOnceWith('data: first\n\n');
        expect(response.stream.closeCalls).toBe(0);
        cancel();
        await withinSseDeadline(dispatch, 'dispatch to finish while drain is blocked');
      } finally {
        releaseDrain();
        await withinSseDeadline(dispatch, 'dispatch to finish after releasing drain');
      }

      // Then
      expect(write).toHaveBeenCalledExactlyOnceWith('data: first\n\n');
      expect(response.stream.drainCalls).toBe(1);
      expect(response.stream.closeCalls).toBe(1);
      expect(iteratorCleanupCalls).toBe(1);
      expect(onRequestError).not.toHaveBeenCalled();
      expect(root.requestScopeDisposeCount).toBe(1);
    },
  );

  it.each(FAILURE_CASES)(
    'preserves the original managed SSE $label error before a later abort',
    async ({ createOptions, drainCalls, label }) => {
      // Given
      const abortController = new AbortController();
      const failure = new Error(`${label} failed`);
      const onRequestError = vi.fn();

      @Controller('/managed-backpressure-error')
      class ManagedBackpressureErrorController {
        @Sse('/')
        async *stream() {
          yield 'first';
        }
      }

      const root = new Container().register(ManagedBackpressureErrorController);
      const dispatcher = createDispatcher({
        handlerMapping: createHandlerMapping([{ controllerToken: ManagedBackpressureErrorController }]),
        observers: [{ onRequestError }],
        rootContainer: root,
      });
      const request = createRequest('/managed-backpressure-error');
      request.signal = abortController.signal;
      const response = createBackpressureResponse({
        ...createOptions(failure),
        afterFailure: () => abortController.abort(new Error('client disconnected')),
      });

      // When
      await dispatcher.dispatch(request, response);

      // Then
      expect(request.signal.aborted).toBe(true);
      expect(onRequestError).toHaveBeenCalledWith(expect.any(Object), failure);
      expect(response.stream.drainCalls).toBe(drainCalls);
      expect(response.stream.closeCalls).toBe(1);
    },
  );
});
