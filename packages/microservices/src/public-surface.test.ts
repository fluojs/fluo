import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { readGovernanceText } from '../../../tooling/governance/package-documentation.mjs';
import * as microservices from './index.js';

describe('@fluojs/microservices root barrel public surface', () => {
  it('keeps registration and facade exports on the root barrel', () => {
    expect(microservices).toHaveProperty('MicroservicesModule');
    expect(microservices).not.toHaveProperty('createMicroservicesModule');
    expect(microservices).not.toHaveProperty('createMicroservicesProviders');
    expect(microservices).toHaveProperty('MessagePattern');
    expect(microservices).toHaveProperty('EventPattern');
    expect(microservices).toHaveProperty('ServerStreamPattern');
    expect(microservices).toHaveProperty('ClientStreamPattern');
    expect(microservices).toHaveProperty('BidiStreamPattern');
    expect(microservices).toHaveProperty('MicroserviceLifecycleService');
    expect(microservices).toHaveProperty('MICROSERVICE');
    expect(microservices).not.toHaveProperty('MICROSERVICE_OPTIONS');
    expect(microservices).toHaveProperty('createMicroservicePlatformStatusSnapshot');
    expect(microservices).not.toHaveProperty('defineHandlerMetadata');
    expect(microservices).not.toHaveProperty('getHandlerMetadataEntries');
    expect(microservices).not.toHaveProperty('microserviceMetadataSymbol');
    expect(Object.keys(microservices).sort()).toMatchSnapshot();
  });

  it('keeps broker dependencies on the published manifest contract', () => {
    const packageJson = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };

    expect(packageJson.peerDependencies).toMatchObject({
      '@grpc/grpc-js': '^1.14.5',
      '@grpc/proto-loader': '^0.8.0',
      ioredis: '^5.0.0',
      mqtt: '^5.0.0',
    });
    expect(packageJson.peerDependencies).not.toHaveProperty('nats');
    expect(packageJson.peerDependencies).not.toHaveProperty('kafkajs');
    expect(packageJson.peerDependencies).not.toHaveProperty('amqplib');
    expect(packageJson.peerDependenciesMeta).toEqual({
      '@grpc/grpc-js': { optional: true },
      '@grpc/proto-loader': { optional: true },
      ioredis: { optional: true },
      mqtt: { optional: true },
    });
  });

  it('keeps package README example references limited to existing sources and generated starters', () => {
    const packageRoot = resolve(import.meta.dirname, '..');
    const repoRoot = resolve(packageRoot, '../..');
    const readme = readFileSync(resolve(packageRoot, 'README.md'), 'utf8');
    const koreanReadme = readFileSync(resolve(packageRoot, 'README.ko.md'), 'utf8');

    expect(existsSync(resolve(repoRoot, 'examples/microservices-tcp'))).toBe(false);
    expect(existsSync(resolve(repoRoot, 'examples/microservices-kafka'))).toBe(false);
    for (const file of ['README.md', 'README.ko.md']) {
      const documentation = readGovernanceText(`packages/microservices/${file}`);
      expect(documentation).not.toContain('examples/microservices-tcp');
      expect(documentation).not.toContain('examples/microservices-kafka');
    }
    expect(readme).toContain(
      'Runnable starter examples are generated with `fluo new --shape microservice --transport <transport> --runtime node --platform none`',
    );
    expect(koreanReadme).toContain(
      '실행 가능한 스타터 예제는 지원되는 TCP, Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC 트랜스포트 변형에 대해 `fluo new --shape microservice --transport <transport> --runtime node --platform none`로 생성합니다.',
    );
  });

  it('documents transports and transport options as subpath-only imports in both API references', () => {
    const packageRoot = resolve(import.meta.dirname, '..');
    const documentation = readGovernanceText('packages/microservices/README.md');
    const koreanDocumentation = readGovernanceText('packages/microservices/README.ko.md');

    expect(documentation).not.toContain('available from the root barrel and the dedicated');
    expect(koreanDocumentation).not.toContain('루트 배럴과 전용');
    expect(documentation).not.toMatch(/The root barrel exports [^.\n]*TransportOptions/);
    expect(koreanDocumentation).not.toMatch(/Root barrel은 [^.\n]*TransportOptions/);
    expect(readFileSync(resolve(packageRoot, 'docs/reference/api.md'), 'utf8')).toContain(
      '`RedisStreamsMicroserviceTransport`, `RedisStreamsMicroserviceTransportOptions`, and `RedisStreamClientLike` are imported from the dedicated `@fluojs/microservices/redis-streams` subpath.',
    );
    expect(readFileSync(resolve(packageRoot, 'docs/reference/api.ko.md'), 'utf8')).toContain(
      '`RedisStreamsMicroserviceTransport`, `RedisStreamsMicroserviceTransportOptions`, `RedisStreamClientLike`는 전용 `@fluojs/microservices/redis-streams` 서브패스에서 import합니다.',
    );
  });
});
