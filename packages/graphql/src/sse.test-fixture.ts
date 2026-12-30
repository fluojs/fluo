const frameBoundary = /\r?\n\r?\n/u;

/**
 * Reads the first complete GraphQL SSE frame containing data.
 *
 * @param reader Reader for the SSE response body.
 * @param timeoutMs Maximum wait for a complete data frame, in milliseconds.
 * @returns The parsed JSON payload of the frame.
 */
export async function readSsePayload(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<unknown> {
  const decoder = new TextDecoder();
  let buffer = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for a GraphQL SSE data frame.')), timeoutMs);
  });

  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), timedOut]);

      if (chunk.done) {
        throw new Error('Expected a GraphQL SSE data frame before the response stream closed.');
      }

      buffer += decoder.decode(chunk.value, { stream: true });

      if (buffer.length > 64 * 1024) {
        throw new Error('Expected buffered GraphQL SSE frames to fit within 64 KiB.');
      }

      for (let boundary = frameBoundary.exec(buffer); boundary; boundary = frameBoundary.exec(buffer)) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = frame
          .split(/\r?\n/u)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice('data:'.length).replace(/^ /u, ''));

        if (data.length > 0) {
          return JSON.parse(data.join('\n'));
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
}
