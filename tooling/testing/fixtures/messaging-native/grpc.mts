import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import * as grpc from '@grpc/grpc-js';
import { Module } from '@fluojs/core';
import {
  BidiStreamPattern, ClientStreamPattern, EventPattern, MessagePattern,
  MICROSERVICE, type Microservice, MicroservicesModule, ServerStreamPattern, type ServerStreamWriter,
} from '@fluojs/microservices';
import { GrpcMicroserviceTransport } from '@fluojs/microservices/grpc';
import { FluoFactory } from '@fluojs/runtime';
import { observe, resources, within } from './support.mjs';

function value(payload: unknown): { value: number; fail?: boolean } {
  assert.ok(payload && typeof payload === 'object' && 'value' in payload && typeof payload.value === 'number');
  return { value: payload.value, fail: 'fail' in payload && payload.fail === true };
}

async function collect(reader: AsyncIterable<unknown>) {
  const result: unknown[] = [];
  for await (const item of reader) {
    result.push(item);
  }
  return result;
}

export async function grpcStreams(mode: string) {
  await resources(async defer => {
    let port = 0;
    const reservation = createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once('error', reject);
      reservation.listen(0, '127.0.0.1', resolve);
    });
    const address = reservation.address();
    await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
    assert.ok(address && typeof address !== 'string');
    let shutdown = false;
    const servers: grpc.Server[] = [];
    const cancelled = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
    const received = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
    for (const method of ['Client', 'Bidi']) {
      cancelled.set(method, Promise.withResolvers<void>());
      received.set(method, Promise.withResolvers<void>());
    }
    class Server extends grpc.Server {
      constructor(options?: grpc.ServerOptions) {
        super(options);
        servers.push(this);
      }
      override bindAsync(address: string, credentials: grpc.ServerCredentials, callback: (error: Error | null, port: number) => void) {
        super.bindAsync(address, credentials, (error, actual) => {
          port = actual;
          callback(error, actual);
        });
      }
      override addService(service: grpc.ServiceDefinition, implementation: grpc.UntypedServiceImplementation) {
        const observed: grpc.UntypedServiceImplementation = {};
        for (const [method, handler] of Object.entries(implementation)) {
          observed[method] = new Proxy(handler, {
            apply(target, receiver, args) {
              const [call] = args;
              assert.ok(call instanceof EventEmitter);
              call.on('cancelled', () => cancelled.get(method)?.resolve());
              call.on('data', () => received.get(method)?.resolve());
              return Reflect.apply(target, receiver, args);
            },
          });
        }
        super.addService(service, observed);
      }
      override tryShutdown(callback: (error?: Error) => void) {
        super.tryShutdown(error => {
          shutdown = true;
          callback(error);
        });
      }
    }
    const options = {
      protoPath: fileURLToPath(new URL('../probe.proto', import.meta.url)),
      packageName: 'native', services: ['Probe'], url: `127.0.0.1:${address.port}`,
      moduleLoader: async (specifier: string) => specifier === '@grpc/grpc-js'
        ? { default: { ...grpc, Server } } : await import('@grpc/proto-loader'),
    };
    const transport = new GrpcMicroserviceTransport(options);
    const eventEntered = Promise.withResolvers<void>();
    const eventRelease = Promise.withResolvers<void>();
    class Handler {
      @MessagePattern('Probe.Unary')
      unary(payload: unknown) {
        const input = value(payload);
        if (input.fail) {
          throw new Error('native unary failure');
        }
        return { value: input.value * 2 };
      }
      @EventPattern('Probe.Unary')
      async event() {
        eventEntered.resolve();
        await eventRelease.promise;
      }
      @ServerStreamPattern('Probe.Server')
      server(payload: unknown, writer: ServerStreamWriter) {
        const input = value(payload);
        writer.write({ value: input.value });
        if (input.fail) {
          writer.error(new Error('native producer failure'));
        } else {
          writer.end();
        }
      }
      @ClientStreamPattern('Probe.Client')
      async client(reader: AsyncIterable<unknown>) {
        let total = 0;
        for await (const item of reader) {
          const input = value(item);
          if (input.fail) {
            throw new Error('native consumer failure');
          }
          total += input.value;
        }
        return { value: total };
      }
      @BidiStreamPattern('Probe.Bidi')
      async bidi(reader: AsyncIterable<unknown>, writer: ServerStreamWriter) {
        for await (const item of reader) {
          const input = value(item);
          if (input.fail) {
            writer.error(new Error('native bidi failure'));
            return;
          }
          writer.write({ value: input.value * 2 });
        }
        writer.end();
      }
    }
    @Module({ imports: [MicroservicesModule.forRoot({ transport })], providers: [Handler] })
    class App {}
    const app = await FluoFactory.createMicroservice(App);
    defer('owned gRPC application', () => app.close());
    defer('gRPC emergency server cleanup', () => {
      if (!shutdown) {
        for (const server of servers) {
          server.forceShutdown();
        }
      }
    });
    defer('release gRPC event', () => eventRelease.resolve());
    await app.listen();
    assert.equal(port, address.port);
    const service = await app.get<Microservice>(MICROSERVICE);
    assert.ok(service.serverStream && service.clientStream && service.bidiStream);

    switch (mode) {
      case 'unary': {
        assert.deepEqual(await app.send('Probe.Unary', { value: 21 }), { value: 42 });
        await assert.rejects(app.send('Probe.Unary', { value: 21, fail: true }), /native unary failure/);
        let eventDone = false;
        const emitted = app.emit('Probe.Unary', {}).then(() => { eventDone = true; });
        await within(eventEntered.promise, 'gRPC event handler entry');
        assert.equal(eventDone, false, 'gRPC emit waits for remote unary acknowledgement');
        eventRelease.resolve();
        await within(emitted, 'gRPC event acknowledgement');
        break;
      }
      case 'server-end':
        assert.deepEqual(await within(collect(service.serverStream('Probe.Server', { value: 3 })), 'server stream EOF'), [{ value: 3 }]);
        break;
      case 'server-error': {
        const abort = new AbortController();
        try {
          await assert.rejects(within(collect(service.serverStream('Probe.Server', { value: 3, fail: true }, abort.signal)), 'server stream failure'), /native producer failure/);
        } finally {
          abort.abort();
        }
        break;
      }
      case 'client-end': {
        const stream = service.clientStream('Probe.Client');
        stream.writer.write({ value: 4 });
        stream.writer.write({ value: 5 });
        stream.writer.end();
        assert.deepEqual(await within(stream.result, 'client stream EOF'), { value: 9 });
        break;
      }
      case 'client-error': {
        const stream = service.clientStream('Probe.Client');
        const rejection = assert.rejects(within(stream.result, 'client consumer failure'), /native consumer failure/);
        stream.writer.write({ value: 1, fail: true });
        stream.writer.end();
        await rejection;
        break;
      }
      case 'bidi-end': {
        const stream = service.bidiStream('Probe.Bidi');
        const items = collect(stream.reader);
        stream.writer.write({ value: 6 });
        stream.writer.end();
        assert.deepEqual(await within(items, 'bidi EOF'), [{ value: 12 }]);
        break;
      }
      case 'bidi-error': {
        const abort = new AbortController();
        const stream = service.bidiStream('Probe.Bidi', abort.signal);
        const rejected = assert.rejects(within(collect(stream.reader), 'bidi remote failure'), /native bidi failure/);
        try {
          stream.writer.write({ value: 1, fail: true });
          stream.writer.end();
          await rejected;
        } finally {
          abort.abort();
        }
        break;
      }
      case 'client-writer-error': {
        const cause = new Error('native Client writer failure');
        const stream = service.clientStream('Probe.Client');
        const rejected = assert.rejects(within(stream.result, 'writer original error'), error => error === cause);
        stream.writer.write({ value: 11 });
        await within(received.get('Client')?.promise ?? Promise.reject(new Error('missing signal')), 'peer input');
        stream.writer.error(cause);
        await rejected;
        await within(cancelled.get('Client')?.promise ?? Promise.reject(new Error('missing signal')), 'peer cancelled RPC');
        break;
      }
      case 'bidi-writer-error': {
        const cause = new Error('native Bidi writer failure');
        const stream = service.bidiStream('Probe.Bidi');
        const rejected = assert.rejects(within(collect(stream.reader), 'writer original error'), error => error === cause);
        stream.writer.write({ value: 11 });
        await within(received.get('Bidi')?.promise ?? Promise.reject(new Error('missing signal')), 'peer input');
        stream.writer.error(cause);
        await rejected;
        await within(cancelled.get('Bidi')?.promise ?? Promise.reject(new Error('missing signal')), 'peer cancelled RPC');
        break;
      }
      default:
        throw new Error(`Unknown native gRPC scenario ${mode}`);
    }
    observe('gRPC remote terminal outcome', { mode, status: 'passed' });
    await app.close();
    assert.equal(shutdown, true);
    observe('gRPC framework ownership', { port, server: 'gracefully shut down' });
  });
}
