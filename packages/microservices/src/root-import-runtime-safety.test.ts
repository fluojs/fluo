import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { withWorkspaceArtifactSnapshot } from '../../../tooling/scripts/run-workspace-build-closure.mjs';

const netMockState = vi.hoisted(() => ({
  loads: 0,
}));

describe('@fluojs/microservices root import runtime safety', () => {
  it.each(['with', 'without'])('imports the emitted root %s transport modules and no broker peers', (mode) => {
    withWorkspaceArtifactSnapshot(['@fluojs/microservices'], resolve(import.meta.dirname, '../../..'), () => {
      verifyRootImport(mode === 'with');
    });
  });

  function verifyRootImport(includeTransports: boolean) {
    const sandbox = mkdtempSync(join(tmpdir(), 'fluo-microservices-root-consumer-'));
    const packageRoot = resolve(import.meta.dirname, '..');
    try {
      const scope = join(realpathSync(sandbox), 'node_modules', '@fluojs');
      const installed = join(scope, 'microservices');
      mkdirSync(installed, { recursive: true });
      cpSync(join(packageRoot, 'package.json'), join(installed, 'package.json'));
      cpSync(join(packageRoot, 'dist'), join(installed, 'dist'), {
        recursive: true,
        filter: (source) => includeTransports || source !== join(packageRoot, 'dist', 'transports'),
      });
      expect(existsSync(join(installed, 'dist', 'transports'))).toBe(includeTransports);
      for (const dependency of ['core', 'di', 'diagnostics', 'runtime']) {
        symlinkSync(resolve(packageRoot, '..', dependency), join(scope, dependency), 'dir');
      }
      execFileSync(process.execPath, ['--input-type=module', '--eval', `
        import assert from 'node:assert/strict';
        import { createRequire } from 'node:module';
        import { pathToFileURL } from 'node:url';
        const specifier = '@fluojs/microservices';
        assert.equal(import.meta.resolve(specifier), pathToFileURL(${JSON.stringify(join(installed, 'dist/index.js'))}).href);
        const requirePackage = createRequire(import.meta.resolve(specifier));
        for (const peer of ['@grpc/grpc-js', '@grpc/proto-loader', 'ioredis', 'mqtt', 'nats', 'kafkajs', 'amqplib']) {
          assert.throws(() => requirePackage.resolve(peer), { code: 'MODULE_NOT_FOUND' });
        }
        const api = await import(specifier);
        assert.equal(typeof api.MicroservicesModule, 'function');
        assert.equal('TcpMicroserviceTransport' in api, false);
      `], { cwd: sandbox, encoding: 'utf8', env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' } });
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }

  it('does not load node:net until TCP listen or outbound construction paths run', async () => {
    vi.resetModules();
    netMockState.loads = 0;
    vi.doMock('node:net', () => {
      netMockState.loads += 1;

      return {
        Socket: class MockSocket {},
        createServer: () => {
          throw new Error('node:net should be loaded lazily by TCP runtime paths only');
        },
      };
    });

    try {
      const microservices = await import('./index.js');

      expect(microservices).toHaveProperty('MicroservicesModule');
      expect(microservices).not.toHaveProperty('TcpMicroserviceTransport');
      expect(netMockState.loads).toBe(0);

      const { TcpMicroserviceTransport } = await import('./transports/tcp-transport.js');
      const transport = new TcpMicroserviceTransport({ port: 0 });

      expect(transport).toBeInstanceOf(TcpMicroserviceTransport);
      expect(netMockState.loads).toBe(0);
      await expect(transport.listen(async () => undefined)).rejects.toThrow(
        'node:net should be loaded lazily by TCP runtime paths only',
      );
      expect(netMockState.loads).toBe(1);
    } finally {
      vi.doUnmock('node:net');
    }
  });

  it('keeps outbound send rejection lazy before TCP starts listening', async () => {
    vi.resetModules();
    netMockState.loads = 0;
    vi.doMock('node:net', () => {
      netMockState.loads += 1;

      return {
        Socket: class MockSocket {},
        createServer: () => {
          throw new Error('node:net should not load for pre-listen outbound rejection');
        },
      };
    });

    try {
      const { TcpMicroserviceTransport } = await import('./transports/tcp-transport.js');
      const transport = new TcpMicroserviceTransport({ port: 0 });

      await expect(transport.send('lazy.outbound', {})).rejects.toThrow(
        'TcpMicroserviceTransport is not listening. Call listen() before send().',
      );
      expect(netMockState.loads).toBe(0);
    } finally {
      vi.doUnmock('node:net');
    }
  });

  it('keeps close() joined to an in-flight TCP listen attempt through server.listen cleanup', async () => {
    vi.resetModules();

    let listenCallback: (() => void) | undefined;
    let closeCalls = 0;
    let listenCalls = 0;

    class MockServer extends EventEmitter {
      listening = false;

      address() {
        return { address: '127.0.0.1', family: 'IPv4', port: 41234 };
      }

      close(callback: (error?: Error) => void): void {
        closeCalls += 1;
        this.listening = false;
        callback();
      }

      listen(_port: number, _host: string, callback: () => void): void {
        listenCalls += 1;
        listenCallback = () => {
          this.listening = true;
          callback();
        };
      }
    }

    vi.doMock('node:net', () => ({
      Socket: class MockSocket {},
      createServer: () => new MockServer(),
    }));

    try {
      const { TcpMicroserviceTransport } = await import('./transports/tcp-transport.js');
      const transport = new TcpMicroserviceTransport({ port: 0 });
      const listenPromise = transport.listen(async () => undefined);

      await waitForCondition(() => listenCalls === 1 && typeof listenCallback === 'function');

      const closePromise = transport.close();

      expect(closeCalls).toBe(0);
      listenCallback?.();
      await expect(listenPromise).rejects.toThrow(
        'TcpMicroserviceTransport is closing. Wait for close() to complete before listen().',
      );
      await expect(closePromise).rejects.toThrow(
        'TcpMicroserviceTransport is closing. Wait for close() to complete before listen().',
      );
      expect(closeCalls).toBe(1);
    } finally {
      vi.doUnmock('node:net');
    }
  });

  it('serializes concurrent TCP listen() calls so only one server is created and tracked', async () => {
    vi.resetModules();

    const listenCallbacks: Array<() => void> = [];
    let createServerCalls = 0;
    let listenCalls = 0;

    class MockServer extends EventEmitter {
      listening = false;

      address() {
        return { address: '127.0.0.1', family: 'IPv4', port: 41235 };
      }

      close(callback: (error?: Error) => void): void {
        this.listening = false;
        callback();
      }

      listen(_port: number, _host: string, callback: () => void): void {
        listenCalls += 1;
        listenCallbacks.push(() => {
          this.listening = true;
          callback();
        });
      }
    }

    vi.doMock('node:net', () => ({
      Socket: class MockSocket {},
      createServer: () => {
        createServerCalls += 1;
        return new MockServer();
      },
    }));

    try {
      const { TcpMicroserviceTransport } = await import('./transports/tcp-transport.js');
      const transport = new TcpMicroserviceTransport({ port: 0 });
      const firstListen = transport.listen(async () => undefined);
      const secondListen = transport.listen(async () => undefined);

      await waitForCondition(() => listenCallbacks.length === 1);

      listenCallbacks[0]?.();

      await expect(Promise.all([firstListen, secondListen])).resolves.toEqual([undefined, undefined]);
      expect(createServerCalls).toBe(1);
      expect(listenCalls).toBe(1);

      await transport.close();
    } finally {
      vi.doUnmock('node:net');
    }
  });
});

async function waitForCondition(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (condition()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  throw new Error('Timed out waiting for expected test condition.');
}
