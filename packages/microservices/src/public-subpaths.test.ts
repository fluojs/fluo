import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { emittedPackage } from '../../../tooling/testing/emitted-package.mjs';
import * as microservices from './index.js';

type ExportTarget = {
  import: string;
  types: string;
};

const transports = [
  ['grpc', 'GrpcMicroserviceTransport', 'GrpcMicroserviceTransportOptions'],
  ['kafka', 'KafkaMicroserviceTransport', 'KafkaMicroserviceTransportOptions'],
  ['mqtt', 'MqttMicroserviceTransport', 'MqttMicroserviceTransportOptions'],
  ['nats', 'NatsMicroserviceTransport', 'NatsMicroserviceTransportOptions'],
  ['redis', 'RedisPubSubMicroserviceTransport', 'RedisPubSubMicroserviceTransportOptions'],
  ['redis-streams', 'RedisStreamsMicroserviceTransport', 'RedisStreamsMicroserviceTransportOptions'],
  ['rabbitmq', 'RabbitMqMicroserviceTransport', 'RabbitMqMicroserviceTransportOptions'],
  ['tcp', 'TcpMicroserviceTransport', 'TcpMicroserviceTransportOptions'],
] as const;

describe('@fluojs/microservices transport subpath exports', () => {
  const { directory: packageRoot, consume } = emittedPackage(import.meta.url, '@fluojs/microservices');
  it('keeps documented transport subpaths aligned with emitted dist artifacts', () => {
    const packageJson = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, ExportTarget>;
    };

    expect(packageJson.exports).toMatchObject({
      './grpc': {
        import: './dist/transports/grpc-transport.js',
        types: './dist/transports/grpc-transport.d.ts',
      },
      './kafka': {
        import: './dist/transports/kafka-transport.js',
        types: './dist/transports/kafka-transport.d.ts',
      },
      './mqtt': {
        import: './dist/transports/mqtt-transport.js',
        types: './dist/transports/mqtt-transport.d.ts',
      },
      './nats': {
        import: './dist/transports/nats-transport.js',
        types: './dist/transports/nats-transport.d.ts',
      },
      './redis': {
        import: './dist/transports/redis-transport.js',
        types: './dist/transports/redis-transport.d.ts',
      },
      './redis-streams': {
        import: './dist/transports/redis-streams-transport.js',
        types: './dist/transports/redis-streams-transport.d.ts',
      },
      './rabbitmq': {
        import: './dist/transports/rabbitmq-transport.js',
        types: './dist/transports/rabbitmq-transport.d.ts',
      },
      './tcp': {
        import: './dist/transports/tcp-transport.js',
        types: './dist/transports/tcp-transport.d.ts',
      },
    });
  });

  it('resolves emitted root and each transport subpath for actual JavaScript and declaration consumers', () => {
    consume(verifyConsumers);
  }, 30_000);

  function verifyConsumers() {
    const entries = [
      ['@fluojs/microservices', 'dist/index', Object.keys(microservices).sort()],
      ...transports.map(
        ([subpath, transport]) =>
          [`@fluojs/microservices/${subpath}`, `dist/transports/${subpath}-transport`, [transport]] as const,
      ),
    ] as const;
    const fixture = resolve(packageRoot, 'public-subpaths-consumer.ts');
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      types: ['node'],
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ESNext,
    };
    const host = ts.createCompilerHost(options);
    host.getCurrentDirectory = () => packageRoot;
    for (const [specifier, target, names] of entries) {
      const output = execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          `
        const api = await import(${JSON.stringify(specifier)});
        process.stdout.write(JSON.stringify({ url: import.meta.resolve(${JSON.stringify(specifier)}), names: Object.keys(api).sort() }));
      `,
        ],
        { cwd: packageRoot, encoding: 'utf8', env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' } },
      );
      expect(JSON.parse(output)).toEqual({ url: pathToFileURL(resolve(packageRoot, `${target}.js`)).href, names });
      expect(
        ts.resolveModuleName(specifier, fixture, options, host, undefined, undefined, ts.ModuleKind.ESNext)
          .resolvedModule?.resolvedFileName,
      ).toBe(resolve(packageRoot, `${target}.d.ts`));
    }
    const source = `
      import type { Microservice, MicroserviceModuleOptions, MicroserviceModuleRegistrationOptions,
        MicroserviceTransport, Pattern, ServerStreamWriter } from '@fluojs/microservices';
      import type { RedisStreamClientLike, RedisStreamWriteOptions } from '@fluojs/microservices/redis-streams';
      type Writer = Pick<ServerStreamWriter, 'write' | 'end' | 'error'>;
      type Transport = Pick<MicroserviceTransport, 'listen' | 'send' | 'emit' | 'ownsResources' | 'resourceOwnership'>;
      type Module = Pick<MicroserviceModuleOptions, 'transport' | 'module'>;
      type Registration = Pick<MicroserviceModuleRegistrationOptions, 'additionalExports' | 'providers'>;
      type Client = RedisStreamClientLike['xreadgroup'];
      type RedisWrite = RedisStreamWriteOptions;
      ${transports
        .map(
          ([subpath, transport, option]) => `
        import { ${transport}, type ${option} } from '@fluojs/microservices/${subpath}';
        type ${transport}Consumer = [typeof ${transport}, ${option}];
        // @ts-expect-error transport must not be exposed by the root
        import { ${transport} as Root${transport} } from '@fluojs/microservices';
        // @ts-expect-error transport options must not be exposed by the root
        import type { ${option} as Root${option} } from '@fluojs/microservices';
      `,
        )
        .join('\n')}
      // @ts-expect-error stream-specific helper must not be exposed by the root
      import type { RedisStreamClientLike as RootRedisStreamClientLike } from '@fluojs/microservices';
      ${[
        'HandlerDescriptor',
        'HandlerMetadata',
        'TransportPacket',
        'TransportHandler',
        'TransportServerStreamHandler',
        'TransportClientStreamHandler',
        'TransportBidiStreamHandler',
        'KafkaTransportMessage',
        'NatsTransportMessage',
        'NatsTransportResponse',
        'RabbitMqTransportMessage',
        'RedisStreamTransportMessage',
      ]
        .map(
          (name) => `
        // @ts-expect-error internal type must not be exposed by the root
        import type { ${name} } from '@fluojs/microservices';
      `,
        )
        .join('\n')}
      type Facade = Microservice['listen'];
      type AcceptedPattern = Pattern;
    `;
    const original = host.getSourceFile;
    host.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
      path === fixture
        ? ts.createSourceFile(path, source, languageVersion, true)
        : original(path, languageVersion, onError, shouldCreateNewSourceFile);
    expect(
      ts
        .getPreEmitDiagnostics(ts.createProgram([fixture], options, host))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    ).toEqual([]);
  }
});
