import { EventEmitter, once } from 'node:events';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';

import { GrpcMicroserviceTransport } from './grpc-transport.js';

async function bounded<T>(work: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Missing native gRPC terminal signal')), 3_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fixture(
  configure: (transport: GrpcMicroserviceTransport, events: EventEmitter) => void,
  borrowed = false,
) {
  const events = new EventEmitter();
  const servers: grpc.Server[] = [];
  let port = 0;
  let clientCloses = 0;
  let shutdowns = 0;
  class Server extends grpc.Server {
    constructor() {
      super();
      servers.push(this);
    }
    override bindAsync(
      address: string,
      credentials: grpc.ServerCredentials,
      callback: (error: Error | null, port: number) => void,
    ) {
      super.bindAsync(address, credentials, (error, bound) => {
        port = bound;
        callback(error, bound);
      });
    }
    override addService(definition: grpc.ServiceDefinition, handlers: grpc.UntypedServiceImplementation) {
      super.addService(
        definition,
        Object.fromEntries(
          Object.entries(handlers).map(([name, handler]) => [
            name,
            new Proxy(handler, {
              apply(target, receiver, args) {
                const [call] = args;
                expect(call).toBeInstanceOf(EventEmitter);
                call.on('cancelled', () => events.emit('cancelled'));
                return Reflect.apply(target, receiver, args);
              },
            }),
          ]),
        ),
      );
    }
    override tryShutdown(callback: (error?: Error) => void) {
      shutdowns++;
      super.tryShutdown(callback);
    }
  }
  const makeClient: typeof grpc.makeGenericClientConstructor = (...args) => {
    const Client = grpc.makeGenericClientConstructor(...args);
    return class extends Client {
      override close() {
        clientCloses++;
        super.close();
      }
    };
  };
  const options = {
    protoPath: fileURLToPath(
      new URL('../../../../tooling/testing/fixtures/messaging-native/probe.proto', import.meta.url),
    ),
    packageName: 'native',
    url: '127.0.0.1:0',
    ...(borrowed ? { server: new Server() } : {}),
    moduleLoader: async (specifier: string) =>
      specifier === '@grpc/grpc-js'
        ? { default: { ...grpc, Server, makeGenericClientConstructor: makeClient } }
        : await import('@grpc/proto-loader'),
  };
  const transport = new GrpcMicroserviceTransport(options);
  configure(transport, events);
  await transport.listen(async () => ({ value: 42 }));
  options.url = `127.0.0.1:${port}`;
  return {
    transport,
    events,
    options,
    ownership: () => ({ clientCloses, shutdowns }),
    async cleanup() {
      // A failing regression must still release the actual HTTP/2 listener.
      for (const server of servers) {
        server.forceShutdown();
      }
      await bounded(transport.close());
    },
  };
}

describe('gRPC native stream terminal regressions #4557', () => {
  it.each(['server', 'bidi'] as const)(
    'delivers %s producer failure as a remote status instead of hanging',
    async (mode) => {
      const cause = new Error('native status failure');
      const setup = await fixture((transport) => {
        transport.listenServerStreaming(async (_pattern, _payload, writer) => writer.error(cause));
        transport.listenBidiStreaming(async (_pattern, _reader, writer) => writer.error(cause));
      });
      const abort = new AbortController();
      try {
        const reader =
          mode === 'server'
            ? setup.transport.serverStream('Probe.Server', { value: 1 }, abort.signal)
            : setup.transport.bidiStream('Probe.Bidi', abort.signal).reader;

        await expect(bounded(reader[Symbol.asyncIterator]().next())).rejects.toMatchObject({
          code: grpc.status.INTERNAL,
          details: cause.message,
        });
        await bounded(setup.transport.close());
        expect(setup.ownership()).toEqual({ clientCloses: 1, shutdowns: 1 });
      } finally {
        abort.abort();
        await setup.cleanup();
      }
    },
  );

  it.each(['client', 'bidi'] as const)(
    'cancels the %s writer RPC and settles the peer reader with the original local cause',
    async (mode) => {
      const cause = new Error('native producer stopped');
      const setup = await fixture((transport, events) => {
        const consume = async (reader: AsyncIterable<unknown>) => {
          events.emit('entered');
          try {
            for await (const item of reader) {
              void item;
            }
          } finally {
            events.emit('drained');
          }
        };
        transport.listenClientStreaming(async (_pattern, reader) => {
          await consume(reader);
          return { value: 0 };
        });
        transport.listenBidiStreaming(async (_pattern, reader) => {
          await consume(reader);
        });
      });
      const entered = once(setup.events, 'entered');
      const cancelled = once(setup.events, 'cancelled');
      const drained = once(setup.events, 'drained');
      try {
        if (mode === 'client') {
          const { writer, result } = setup.transport.clientStream('Probe.Client');
          const rejection = expect(bounded(result)).rejects.toBe(cause);
          writer.write({ value: 1 });
          await bounded(entered);
          writer.error(cause);
          writer.error(new Error('later cause'));
          writer.end();
          await rejection;
        } else {
          const { reader, writer } = setup.transport.bidiStream('Probe.Bidi');
          const rejection = expect(bounded(reader[Symbol.asyncIterator]().next())).rejects.toBe(cause);
          writer.write({ value: 1 });
          await bounded(entered);
          writer.error(cause);
          writer.error(new Error('later cause'));
          writer.end();
          await rejection;
        }
        await bounded(cancelled);
        await bounded(drained);
        await bounded(setup.transport.close());
        expect(setup.ownership()).toEqual({ clientCloses: 1, shutdowns: 1 });
      } finally {
        await setup.cleanup();
      }
    },
  );

  it('closes cached native clients while leaving a supplied server available to its owner', async () => {
    const setup = await fixture(() => undefined, true);
    const client = new grpc.Client(setup.options.url, grpc.credentials.createInsecure());
    try {
      await expect(setup.transport.send('Probe.Unary', { value: 1 })).resolves.toEqual({ value: 42 });
      await bounded(setup.transport.close());
      expect(setup.ownership()).toEqual({ clientCloses: 1, shutdowns: 0 });
      await bounded(
        new Promise<void>((resolve, reject) => {
          client.waitForReady(Date.now() + 3_000, (error) => (error ? reject(error) : resolve()));
        }),
      );
    } finally {
      client.close();
      await setup.cleanup();
    }
  });
});
