import type { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';

import { NextHttpApplicationAdapter } from './index.js';
import { dispatchNextPagesRequest } from './pages-bridge.js';

const first = new Uint8Array([0x41, 0x42]);
const second = new Uint8Array([0x43]);

class ResponseTarget extends Writable {
  statusCode = 200;
  statusMessage = '';
  readonly firstWrite = Promise.withResolvers<void>();
  private wroteFirstChunk = false;
  private firstCallback?: (error?: Error | null) => void;

  constructor() {
    super({ highWaterMark: first.byteLength });
  }

  setHeader(): this {
    return this;
  }

  get firstWritePending(): boolean {
    return this.firstCallback !== undefined;
  }

  releaseFirstWrite(): void {
    const callback = this.firstCallback;
    this.firstCallback = undefined;
    callback?.();
  }

  override _write(
    _chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    if (!this.wroteFirstChunk) {
      this.wroteFirstChunk = true;
      this.firstCallback = callback;
      this.firstWrite.resolve();
    } else {
      callback();
    }
  }
}

function startPagesResponse() {
  const adapter = NextHttpApplicationAdapter.create();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first);
      controller.enqueue(second);
      controller.close();
    },
  });
  vi.spyOn(adapter, 'fetch').mockResolvedValue(new Response(body));
  const request = Object.assign(Readable.from([]), { headers: {} });
  const target = new ResponseTarget();
  // A second write can enter Node's queue without starting a second _write.
  const write = vi.spyOn(target, 'write');
  const writesAtDrain: number[] = [];
  const events: string[] = [];
  target.on('drain', () => {
    writesAtDrain.push(write.mock.calls.length);
    events.push('drain');
  });
  target.on('finish', () => events.push('finish'));
  const completed = dispatchNextPagesRequest(adapter, request, target)
    .finally(() => events.push('handler-settled'));
  // Keep rejections observed if an earlier assertion fails.
  void completed.catch(() => undefined);

  return {
    target,
    write,
    writesAtDrain,
    events,
    completed,
    async dispose() {
      target.destroy();
      target.releaseFirstWrite();
      request.destroy();
      await Promise.allSettled([bounded(completed, 'handler cleanup')]);
      await adapter.close();
    },
  };
}

async function bounded<T>(promise: Promise<T>, event: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Expected ${event} did not arrive`)), 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

it('waits for real Writable drain before writing the queued Web chunk and finishing', async () => {
  const fixture = startPagesResponse();
  const { target, write, writesAtDrain, events, completed } = fixture;
  try {
    await bounded(target.firstWrite.promise, 'first _write');
    // Run already-queued Web reads before checking that no second write escaped.
    await setImmediate();
    expect(write.mock.calls).toEqual([[first]]);
    expect(write).toHaveReturnedWith(false);
    expect(target.writableNeedDrain).toBe(true);
    expect(events).toEqual([]);

    target.releaseFirstWrite();

    await bounded(completed, 'handler completion after drain');
    expect(writesAtDrain).toEqual([1]);
    expect(write.mock.calls).toEqual([[first], [second]]);
    expect(events).toEqual(['drain', 'finish', 'handler-settled']);
    expect(target.writableFinished).toBe(true);
  } finally {
    await fixture.dispose();
  }
});

it('settles on close during backpressure without drain or a second write', async () => {
  const fixture = startPagesResponse();
  const { target, write, events, completed } = fixture;
  try {
    await bounded(target.firstWrite.promise, 'first _write');
    await setImmediate();
    expect(write.mock.calls).toEqual([[first]]);
    expect(write).toHaveReturnedWith(false);
    expect(events).toEqual([]);

    const closed = once(target, 'close');
    target.destroy();

    await bounded(closed, 'Writable close');
    await bounded(completed, 'handler completion after close');
    expect(target.firstWritePending).toBe(true);
    expect(write.mock.calls).toEqual([[first]]);
    expect(events).toEqual(['handler-settled']);
  } finally {
    await fixture.dispose();
  }
});
