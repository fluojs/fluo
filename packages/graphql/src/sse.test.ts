import { describe, expect, it } from 'vitest';

import { readSsePayload } from './sse.test-fixture.js';

function createChunkReader(chunks: readonly string[]) {
  const encoder = new TextEncoder();
  let chunksRead = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[chunksRead];
        if (chunk === undefined) {
          controller.close();
        } else {
          controller.enqueue(encoder.encode(chunk));
          chunksRead += 1;
        }
      },
    },
    { highWaterMark: 0 },
  );

  return { reader: stream.getReader(), chunksRead: () => chunksRead };
}

describe('GraphQL SSE test reader', () => {
  it.each([
    { framing: 'LF', newline: '\n' },
    { framing: 'CRLF', newline: '\r\n' },
  ])('waits for the final $framing delimiter even after the JSON is valid', async ({ newline }) => {
    const chunks = [
      `: keep-alive${newline}${newline}event: next${newline}da`,
      'ta:',
      ' {"data":{"ping',
      'Stream":"ping"}}',
      newline,
      ...newline,
    ];
    const { reader, chunksRead } = createChunkReader(chunks);

    try {
      await expect(readSsePayload(reader, 2_000)).resolves.toEqual({ data: { pingStream: 'ping' } });
      // With no read-ahead, the last chunk is only delivered if the helper waits for the blank line.
      expect(chunksRead()).toBe(chunks.length);
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  });

  it.each([
    { json: '{"data":{"pingStream":"ping"}}', state: 'valid JSON' },
    { json: '{"data":{"pingStream":', state: 'partial JSON' },
  ])('rejects EOF without a blank line after $state', async ({ json }) => {
    const { reader } = createChunkReader(['event: next\n', `data: ${json}\n`]);

    try {
      await expect(readSsePayload(reader, 2_000)).rejects.toThrow(
        'Expected a GraphQL SSE data frame before the response stream closed.',
      );
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  });

  it('rejects an over-budget buffer even if its chunk ends with a complete data frame', async () => {
    const json = JSON.stringify({ data: { pingStream: 'x'.repeat(64 * 1024) } });
    const { reader } = createChunkReader([`data: ${json}\n\n`]);

    try {
      await expect(readSsePayload(reader, 2_000)).rejects.toThrow(
        'Expected buffered GraphQL SSE frames to fit within 64 KiB.',
      );
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  });
});
