import { createServer } from 'node:http';
import { connect } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type StudioSidecar, startStudioSidecar } from './sidecar.js';

const sidecars: StudioSidecar[] = [];
const SHUTDOWN_TEST_TIMEOUT_MS = 1_000;

afterEach(async () => {
  while (sidecars.length > 0) {
    await sidecars.pop()?.close();
  }
});

async function startTestSidecar(): Promise<StudioSidecar> {
  const sidecar = await startStudioSidecar({ appId: 'test-app', heartbeatMs: 0, runtime: 'node' });
  sidecars.push(sidecar);
  return sidecar;
}

describe('Studio sidecar', () => {
  it('starts on localhost and exposes child runtime env injection', async () => {
    const sidecar = await startTestSidecar();

    expect(sidecar.host).toBe('127.0.0.1');
    expect(sidecar.port).toBeGreaterThan(0);
    expect(sidecar.url).toBe(`http://127.0.0.1:${String(sidecar.port)}`);
    expect(sidecar.env).toMatchObject({
      FLUO_STUDIO: '1',
      FLUO_STUDIO_APP_ID: 'test-app',
      FLUO_STUDIO_EPOCH: sidecar.epoch,
      FLUO_STUDIO_RUNTIME: 'node',
      FLUO_STUDIO_TOKEN: sidecar.token,
      FLUO_STUDIO_URL: sidecar.url,
    });
  });

  it('requires token auth for ingestion and state APIs', async () => {
    const sidecar = await startTestSidecar();

    const unauthorized = await fetch(`${sidecar.url}/api/state`);
    expect(unauthorized.status).toBe(401);

    const unauthorizedEvents = await fetch(`${sidecar.url}/api/events`);
    expect(unauthorizedEvents.status).toBe(401);
    await expect(unauthorizedEvents.json()).resolves.toMatchObject({ error: 'Unauthorized Studio sidecar request.' });

    const unauthorizedRuntimeEvents = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { ok: true },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    expect(unauthorizedRuntimeEvents.status).toBe(401);
    await expect(unauthorizedRuntimeEvents.json()).resolves.toMatchObject({
      error: 'Unauthorized Studio sidecar request.',
    });

    const accepted = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { ok: true },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    expect(accepted.status).toBe(202);
    await expect(accepted.json()).resolves.toMatchObject({ accepted: true, epoch: sidecar.epoch, sequence: 1 });

    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(sidecar.token)}`);
    await expect(state.json()).resolves.toMatchObject({
      appId: 'test-app',
      epoch: sidecar.epoch,
      events: [expect.objectContaining({ sequence: 1, type: 'snapshot' })],
      sequence: 1,
    });
  });

  it('keeps browser APIs same-origin by omitting CORS headers by default', async () => {
    const sidecar = await startTestSidecar();

    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(sidecar.token)}`, {
      headers: { origin: 'https://example.com' },
    });
    expect(state.status).toBe(200);
    expect(state.headers.get('access-control-allow-origin')).toBeNull();
    expect(state.headers.get('access-control-allow-credentials')).toBeNull();
    await state.text();

    const events = await fetch(`${sidecar.url}/api/events?token=${encodeURIComponent(sidecar.token)}`, {
      headers: { origin: 'https://example.com' },
    });
    expect(events.status).toBe(200);
    expect(events.headers.get('access-control-allow-origin')).toBeNull();
    expect(events.headers.get('access-control-allow-credentials')).toBeNull();
    await events.body?.cancel();
  });

  it('rejects body-like runtime event payload fields before state or SSE replay can retain them', async () => {
    const sidecar = await startTestSidecar();
    const safe = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { graph: { nodes: [] } },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    expect(safe.status).toBe(202);

    const rejected = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: {
          durationMs: 12,
          requestId: 'request-1',
          requestBody: 'super-secret-body',
        },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'request',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    expect(rejected.status).toBe(400);
    await expect(rejected.json()).resolves.toMatchObject({
      error: 'Studio runtime event payload must not include body-like field payload.requestBody.',
    });

    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(sidecar.token)}`);
    const stateText = JSON.stringify(await state.json());
    expect(stateText).not.toContain('super-secret-body');
    expect(stateText).not.toContain('requestBody');

    const events = await fetch(`${sidecar.url}/api/events?token=${encodeURIComponent(sidecar.token)}`);
    expect(events.status).toBe(200);
    const reader = events.body?.getReader();
    expect(reader).toBeDefined();
    const chunk = await reader!.read();
    await reader!.cancel();
    const text = new TextDecoder().decode(chunk.value);
    expect(text).not.toContain('super-secret-body');
    expect(text).not.toContain('requestBody');
  });

  it('replays accepted events over SSE with epoch and sequence ids', async () => {
    const sidecar = await startTestSidecar();
    await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { graph: { nodes: [] } },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });

    const response = await fetch(`${sidecar.url}/api/events?token=${encodeURIComponent(sidecar.token)}`);
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();

    if (!reader) {
      throw new Error('Expected the Studio SSE response body to expose a reader.');
    }

    try {
      const decoder = new TextDecoder();
      const eventBoundary = /\r?\n\r?\n/;
      let buffer = '';
      let readinessFrame: string | undefined;
      let replayFrame: string | undefined;

      while (!readinessFrame || !replayFrame) {
        const chunk = await reader.read();

        if (chunk.done) {
          throw new Error('Expected Studio readiness and replay frames before the response stream closed.');
        }

        buffer += decoder.decode(chunk.value, { stream: true });

        if (buffer.length > 64 * 1024) {
          throw new Error('Expected buffered Studio SSE frames to fit within 64 KiB.');
        }

        let boundary = eventBoundary.exec(buffer);

        while (boundary) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const lines = frame.split(/\r?\n/);

          if (!readinessFrame && lines.every((line) => line.startsWith(':'))) {
            readinessFrame = frame;
          } else if (!replayFrame && lines.some((line) => line.startsWith('data:'))) {
            replayFrame = frame;
          }

          boundary = eventBoundary.exec(buffer);
        }
      }

      expect(readinessFrame).toContain(': fluo studio stream ready');
      expect(replayFrame).toContain(`id: ${sidecar.epoch}:1`);
      expect(replayFrame).toContain('event: snapshot');
    } finally {
      await reader.cancel();
    }
  });

  it('serves the Studio UI shell with injected sidecar URLs', async () => {
    const sidecar = await startTestSidecar();

    const response = await fetch(`${sidecar.url}/?token=${encodeURIComponent(sidecar.token)}`);
    expect(response.status).toBe(200);
    const html = await response.text();

    expect(html).toContain('window.__FLUO_STUDIO__');
    expect(html).toContain(`/api/events?token=${encodeURIComponent(sidecar.token)}`);
    expect(html).toContain(`/api/state?token=${encodeURIComponent(sidecar.token)}`);
  });

  it('does not throw when asset paths contain malformed percent encoding', async () => {
    const sidecar = await startTestSidecar();

    const response = await fetch(`${sidecar.url}/assets/%E0%A4%A`);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: 'Unauthorized Studio sidecar request.' });
  });

  it('does not start heartbeat timers when the sidecar fails to listen', async () => {
    const occupiedServer = createServer((_request, response) => {
      response.end('occupied');
    });
    await new Promise<void>((resolve, reject) => {
      occupiedServer.once('error', reject);
      occupiedServer.listen(0, '127.0.0.1', () => resolve());
    });
    const address = occupiedServer.address();
    if (!address || typeof address === 'string') {
      await new Promise<void>((resolve, reject) =>
        occupiedServer.close((error) => (error ? reject(error) : resolve())),
      );
      throw new Error('Failed to allocate occupied test port.');
    }
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    try {
      await expect(
        startStudioSidecar({ appId: 'test-app', heartbeatMs: 1, port: address.port, runtime: 'node' }),
      ).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      setIntervalSpy.mockRestore();
      await new Promise<void>((resolve, reject) =>
        occupiedServer.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('moves to a new app epoch when restart lifecycle events arrive', async () => {
    const sidecar = await startTestSidecar();
    const initialEpoch = sidecar.epoch;

    const accepted = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { phase: 'scheduled', reason: 'content changed' },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'restart',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });

    expect(accepted.status).toBe(202);
    expect(sidecar.epoch).not.toBe(initialEpoch);
    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(sidecar.token)}`);
    await expect(state.json()).resolves.toMatchObject({
      epoch: sidecar.epoch,
      events: [expect.objectContaining({ epoch: sidecar.epoch, type: 'restart' })],
    });
  });

  it('honors CLI-provided restart epochs for subsequent child injection', async () => {
    const sidecar = await startTestSidecar();
    const initialEpoch = sidecar.epoch;
    const nextEpoch = 'cli-restart-epoch';

    const accepted = await fetch(`${sidecar.url}/api/runtime/events`, {
      body: JSON.stringify({
        payload: { epoch: nextEpoch, phase: 'scheduled', reason: 'content changed' },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'restart',
        version: 1,
      }),
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });

    expect(accepted.status).toBe(202);
    expect(sidecar.epoch).not.toBe(initialEpoch);
    expect(sidecar.epoch).toBe(nextEpoch);
    expect(sidecar.env.FLUO_STUDIO_EPOCH).toBe(nextEpoch);
  });

  it('settles the ingestion request when a client closes the socket after a partial body', async () => {
    const sidecar = await startTestSidecar();
    const port = sidecar.port;
    const token = sidecar.token;

    const socket = connect(port, '127.0.0.1');
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

    const partialBody = '{"payload":{"phase":"scheduled"},"source":';
    socket.write(
      `POST /api/runtime/events HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        `Authorization: Bearer ${token}\r\n` +
        `Content-Type: application/json\r\n` +
        `Content-Length: 1000\r\n` +
        `\r\n` +
        partialBody,
    );

    await new Promise<void>((resolve) => socket.end(() => resolve()));

    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(token)}`);
    const stateJson = (await state.json()) as { events: Array<{ type: string }> };
    expect(stateJson.events.some((event) => event.type === 'restart')).toBe(false);
  });

  it('settles the ingestion request when a client closes the socket before sending any body', async () => {
    const sidecar = await startTestSidecar();
    const port = sidecar.port;
    const token = sidecar.token;

    const socket = connect(port, '127.0.0.1');
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

    socket.write(
      `POST /api/runtime/events HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        `Authorization: Bearer ${token}\r\n` +
        `Content-Type: application/json\r\n` +
        `Content-Length: 1000\r\n` +
        `\r\n`,
    );

    await new Promise<void>((resolve) => socket.end(() => resolve()));

    const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(token)}`);
    const stateJson = (await state.json()) as { events: Array<{ type: string }> };
    expect(stateJson.events).toHaveLength(0);
  });

  it('settles repeated shutdown calls while an authenticated ingestion body remains incomplete', async () => {
    // Given a completed ingestion followed by an incomplete ingestion on the same authenticated socket.
    const sidecar = await startTestSidecar();
    const socket = connect(sidecar.port, '127.0.0.1');
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    const socketClosed = new Promise<void>((resolve) => socket.once('close', () => resolve()));

    try {
      const completeBody = JSON.stringify({
        payload: { ok: true },
        source: { appId: 'test-app', runtime: 'node' },
        type: 'snapshot',
        version: 1,
      });
      const partialBody = '{"payload":{"phase":"scheduled"},"source":';
      await new Promise<void>((resolve, reject) => {
        socket.write(
          `POST /api/runtime/events HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${String(sidecar.port)}\r\n` +
            `Authorization: Bearer ${sidecar.token}\r\n` +
            `Content-Type: application/json\r\n` +
            `Content-Length: ${String(completeBody.length)}\r\n` +
            `\r\n` +
            completeBody +
            `POST /api/runtime/events HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${String(sidecar.port)}\r\n` +
            `Authorization: Bearer ${sidecar.token}\r\n` +
            `Content-Type: application/json\r\n` +
            `Content-Length: 1000\r\n` +
            `\r\n` +
            partialBody,
          (error) => (error ? reject(error) : resolve()),
        );
      });
      const state = await fetch(`${sidecar.url}/api/state?token=${encodeURIComponent(sidecar.token)}`);
      await expect(state.json()).resolves.toMatchObject({ sequence: 1 });

      // When shutdown starts more than once through the public sidecar interface.
      let timeout: NodeJS.Timeout | undefined;
      const result = await Promise.race([
        Promise.all([sidecar.close(), sidecar.close()]).then(() => 'closed' as const),
        new Promise<'timed-out'>((resolve) => {
          timeout = setTimeout(() => resolve('timed-out'), SHUTDOWN_TEST_TIMEOUT_MS);
        }),
      ]).finally(() => {
        if (timeout) {
          clearTimeout(timeout);
        }
      });
      // Then the sidecar owns socket cleanup and every close call settles deterministically.
      expect(result).toBe('closed');
      socket.resume();
      await expect(socketClosed).resolves.toBeUndefined();
      await expect(sidecar.close()).resolves.toBeUndefined();
    } finally {
      socket.destroy();
    }
  });
});
