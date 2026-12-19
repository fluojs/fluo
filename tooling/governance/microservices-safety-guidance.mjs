import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const safetyGuidancePaths = [
  'packages/microservices/README.md',
  'packages/microservices/README.ko.md',
  'docs/guides/microservice-ingress.md',
  'docs/guides/microservice-ingress.ko.md',
  'docs/CONTEXT.md',
  'docs/CONTEXT.ko.md',
  'docs/reference/package-surface.md',
  'docs/reference/package-surface.ko.md',
];

const safetyGuidanceAnchors = [
  '1 MiB',
  '`port: 0`',
  '`close()`',
  '`send()`',
  '`emit()`',
  '`AbortSignal`',
  'abort listener',
];

const ingressGuidancePaths = [
  'packages/runtime/README.md',
  'packages/runtime/README.ko.md',
  'packages/microservices/README.md',
  'packages/microservices/README.ko.md',
  'docs/guides/microservice-ingress.md',
  'docs/guides/microservice-ingress.ko.md',
  'docs/CONTEXT.md',
  'docs/CONTEXT.ko.md',
  'docs/architecture/lifecycle-and-shutdown.md',
  'docs/architecture/lifecycle-and-shutdown.ko.md',
  'docs/reference/package-surface.md',
  'docs/reference/package-surface.ko.md',
];

const ingressGuidanceAnchors = [
  'terminal',
  '`listen()`',
  '`send()`',
  '`emit()`',
  'transport handoff',
];

const streamIngressGuidancePaths = [
  'packages/microservices/README.md',
  'packages/microservices/README.ko.md',
  'docs/guides/microservice-ingress.md',
  'docs/guides/microservice-ingress.ko.md',
  'docs/guides/grpc-streaming.md',
  'docs/guides/grpc-streaming.ko.md',
  'docs/CONTEXT.md',
  'docs/CONTEXT.ko.md',
  'docs/architecture/lifecycle-and-shutdown.md',
  'docs/architecture/lifecycle-and-shutdown.ko.md',
  'docs/reference/package-surface.md',
  'docs/reference/package-surface.ko.md',
];

const streamIngressGuidanceAnchors = [
  '`serverStream()`',
  '`clientStream()`',
  '`bidiStream()`',
];

const ingressRegressionClaims = [
  [
    'packages/runtime/src/microservice-application.lifecycle.test.ts',
    [
      'rejects send before transport admission when close races with listen',
      'rejects emit before transport admission when close races with listen',
      'notifies runtime facade of shutdown start before awaiting in-flight listen',
      'keeps send and emit rejected after a failed close attempt',
    ],
  ],
  [
    'packages/microservices/src/lifecycle-regression.test.ts',
    [
      'rejects facade send before transport admission when close races with listen',
      'rejects facade emit before transport admission when close races with listen',
      'keeps facade send and emit rejected after a failed close attempt',
      'rejects resolved lifecycle facade send and emit while shell listen is still pending',
    ],
  ],
  [
    'packages/microservices/src/stream-shutdown-regression.test.ts',
    [
      "name: 'serverStream'",
      "name: 'clientStream'",
      "name: 'bidiStream'",
      'rejects a new facade $name after close starts',
      'expect(openAfterCloseStarted).toThrow(errorMessage)',
      'expect(events).not.toContain',
    ],
  ],
];

const localizedStreamingCleanupClaims = [
  [
    'before reader iteration starts',
    [
      'packages/microservices/README.md',
      'docs/guides/microservice-ingress.md',
      'docs/CONTEXT.md',
      'docs/reference/package-surface.md',
    ],
  ],
  [
    'reader iteration 시작 전',
    [
      'packages/microservices/README.ko.md',
      'docs/guides/microservice-ingress.ko.md',
      'docs/CONTEXT.ko.md',
      'docs/reference/package-surface.ko.md',
    ],
  ],
  [
    'returns early',
    [
      'packages/microservices/README.md',
      'docs/guides/microservice-ingress.md',
      'docs/CONTEXT.md',
      'docs/reference/package-surface.md',
    ],
  ],
  [
    'early return',
    [
      'packages/microservices/README.ko.md',
      'docs/guides/microservice-ingress.ko.md',
      'docs/CONTEXT.ko.md',
      'docs/reference/package-surface.ko.md',
    ],
  ],
  [
    'only once',
    [
      'packages/microservices/README.md',
      'docs/guides/microservice-ingress.md',
      'docs/CONTEXT.md',
      'docs/reference/package-surface.md',
    ],
  ],
  [
    '한 번만',
    [
      'packages/microservices/README.ko.md',
      'docs/guides/microservice-ingress.ko.md',
      'docs/CONTEXT.ko.md',
      'docs/reference/package-surface.ko.md',
    ],
  ],
];

const grpcStreamingWriterGuidance = [
  [
    'docs/guides/grpc-streaming.md',
    [
      'writer: ServerStreamWriter,',
      'Regression coverage proves server-streaming `end()` completion, `ServerStreamWriter.error()` propagation, and server-stream outbound cancellation.',
      'Separate tests cover `AbortSignal` listener cleanup in server-, client-, and bidirectional streaming calls.',
      '`ServerStreamWriter.write()` returns `void`',
      'does not expose a backpressure or drain contract',
    ],
  ],
  [
    'docs/guides/grpc-streaming.ko.md',
    [
      'writer: ServerStreamWriter,',
      '회귀 테스트는 서버 스트리밍의 `end()` 완료, `ServerStreamWriter.error()` 전파, 서버 스트림 outbound 취소를 검증합니다.',
      '별도 테스트는 서버, 클라이언트, 양방향 스트리밍 호출의 `AbortSignal` listener cleanup을 검증합니다.',
      '`ServerStreamWriter.write()`는 `void`를 반환',
      'backpressure 또는 drain 계약을 노출하지 않습니다',
    ],
  ],
];

const overclaimedGrpcStreamingGuidance = [
  [
    'docs/guides/grpc-streaming.md',
    'Regression coverage proves `end()` completion, `error()` propagation, outbound cancellation, and `AbortSignal` listener cleanup across the three streaming modes.',
  ],
  [
    'docs/guides/grpc-streaming.ko.md',
    '회귀 테스트는 세 스트리밍 모드에서 `end()` 완료, `error()` 전파, outbound 취소, `AbortSignal` listener cleanup을 검증합니다.',
  ],
];

const grpcMixedOwnershipEvidence = [
  [
    'packages/microservices/src/transports/grpc-transport.ts',
    [
      "outboundClients: 'framework'",
      "server: this.ownsServer ? 'framework' : 'caller'",
      'service.client.close?.()',
      'if (this.resolvedServer && this.ownsServer)',
    ],
  ],
  [
    'packages/microservices/src/transports/grpc-transport.test.ts',
    [
      'does not shut down caller-supplied gRPC servers during close()',
      'expect(runtime.clientCloseCount).toBe(1)',
      "outboundClients: 'framework'",
      "server: 'caller'",
    ],
  ],
  [
    'packages/microservices/src/status.test.ts',
    [
      'reports caller-owned server and framework-owned outbound clients separately',
      'externallyManaged: true',
      'ownsResources: true',
    ],
  ],
];

const natsCleanupEvidence = [
  [
    'packages/microservices/src/transports/nats-transport.ts',
    [
      'const cleanupErrors: unknown[] = [];',
      'const retainedSubscriptions: NatsSubscriptionLike[] = [];',
      'retainedSubscriptions.push(subscription);',
      'this.subscriptions = retainedSubscriptions;',
      'throw new AggregateError(',
      'NATS subscription cleanup is incomplete. Call close() again before listen().',
    ],
  ],
  [
    'packages/microservices/src/transports/nats-transport.cleanup.test.ts',
    [
      'attempts every subscription when one cleanup fails',
      'retries only subscriptions whose cleanup failed',
      'does not resume listening while failed subscription cleanup remains',
      'aggregates evidence when multiple subscription cleanup attempts fail',
    ],
  ],
];

const natsRequestCallbackEvidence = [
  [
    'packages/microservices/src/transports/nats-transport.ts',
    [
      'private handleRequestMessageSafely(message: NatsMessageLike): void {',
      'void this.handleRequestMessage(message).catch((error: unknown) => {',
      'this.logRequestCallbackFailure(error);',
      'private logRequestCallbackFailure(error: unknown): void {',
      "logger.error('Request callback failed.', error, 'NatsMicroserviceTransport');",
      'let response: NatsTransportResponse;',
      'message.respond(this.encode(response));',
    ],
  ],
  [
    'packages/microservices/src/transports/nats-transport.request-callback.test.ts',
    [
      'contains malformed request frames and reports the decode failure through the transport logger',
      'contains throwing request responses and reports the response failure through the transport logger',
      'contains response encoding failures and reports them through the transport logger',
      'contains logger-throw regressions when the request callback boundary reports a malformed frame',
      'does not fall back to console.error when a request callback fails without a logger',
      'expect(client.closeCalled).toBe(false)',
    ],
  ],
];

const natsRequestCallbackGuidance = [
  [
    [
      'packages/microservices/README.md',
      'docs/guides/microservice-ingress.md',
      'docs/CONTEXT.md',
      'docs/architecture/lifecycle-and-shutdown.md',
      'docs/reference/package-surface.md',
    ],
    ['malformed', '`respond()`', 'transport logger', 'caller-owned NATS client'],
  ],
  [
    [
      'packages/microservices/README.ko.md',
      'docs/guides/microservice-ingress.ko.md',
      'docs/CONTEXT.ko.md',
      'docs/architecture/lifecycle-and-shutdown.ko.md',
      'docs/reference/package-surface.ko.md',
    ],
    ['malformed', '`respond()`', 'transport logger', 'caller-owned NATS client'],
  ],
];

const runtimeEvidence = [
  [
    'packages/microservices/src/types.ts',
    [
      'export interface ServerStreamWriter',
      'write(data: unknown): void;',
      'end(): void;',
      'error(err: Error): void;',
    ],
  ],
  [
    'packages/microservices/src/transports/tcp-transport.ts',
    [
      'DEFAULT_MAX_FRAME_BYTES = 1_048_576',
      'this.boundPort = this.resolveBoundPort()',
      "assertAcceptingOutbound(operation: 'emit' | 'send')",
    ],
  ],
  [
    'packages/microservices/src/service.ts',
    [
      "this.assertTransportIngressOpen('serverStream');",
      "this.assertTransportIngressOpen('clientStream');",
      "this.assertTransportIngressOpen('bidiStream');",
    ],
  ],
  [
    'packages/microservices/src/transports/grpc-transport.ts',
    [
      'return grpcReadableToAsyncIterable(stream, {',
      'const writer: ServerStreamWriter = {',
      'write(data: unknown): void {',
      'call.write(data);',
    ],
  ],
  [
    'packages/microservices/src/transports/grpc-stream.ts',
    [
      'const finish = (): boolean =>',
      'cleanupExternalAbortListener = undefined',
      'if (done) {',
      "stream.on('end', () => {",
      "stream.on('error', fail);",
      "stream.on('cancelled', () => fail(",
      'current.reject(streamError);',
      'return(): Promise<IteratorResult<unknown>> {',
      "removeEventListener('abort'",
    ],
  ],
  [
    'packages/microservices/src/transports/tcp-transport.test.ts',
    [
      'closes sockets that exceed the inbound frame buffer cap',
      'routes outbound send and emit through the OS-assigned port when configured with port 0',
      'rejects send and emit after close() stops the listener',
      'keeps the closing guard when listen() races with close()',
    ],
  ],
  [
    'packages/microservices/src/transports/grpc-transport.test.ts',
    [
      'removes unary AbortSignal listener when the response resolves',
      'serverStream() removes AbortSignal listener when the stream ends',
      'serverStream() removes AbortSignal listener when the stream errors',
      'serverStream() removes AbortSignal listener when the stream ends before reader iteration starts',
      'serverStream() removes AbortSignal listener when the stream errors before reader iteration starts',
      'serverStream() removes AbortSignal listener when iterator return() runs before the first read',
      'serverStream() removes AbortSignal listener when iterator return() cancels the call',
      'clientStream() removes AbortSignal listener when the response resolves',
      'clientStream() removes AbortSignal listener exactly once when the response errors',
      'bidiStream() removes AbortSignal listeners when the reader completes',
      'bidiStream() removes AbortSignal listeners when the stream ends before reader iteration starts',
      'bidiStream() removes AbortSignal listeners when the stream errors before reader iteration starts',
      'bidiStream() removes AbortSignal listeners exactly once when the reader returns early',
      'bidiStream() does not remove AbortSignal listeners twice when return() follows terminal end',
      'server-streaming handler end signals completion to async iterator',
      'server-stream writer.error() surfaces as an error on the client iterator',
      'serverStream() supports abort via AbortSignal',
    ],
  ],
];

function read(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

export function enforceMicroservicesSafetyGuidanceParity() {
  for (const relativePath of safetyGuidancePaths) {
    const markdown = read(relativePath);

    for (const anchor of safetyGuidanceAnchors) {
      assert(markdown.includes(anchor), `${relativePath} must keep the Microservices safety anchor ${anchor}.`);
    }
  }

  for (const relativePath of ingressGuidancePaths) {
    const markdown = read(relativePath);

    for (const anchor of ingressGuidanceAnchors) {
      assert(markdown.includes(anchor), `${relativePath} must keep the Microservices ingress anchor ${anchor}.`);
    }
  }

  for (const relativePath of streamIngressGuidancePaths) {
    const markdown = read(relativePath);

    for (const anchor of streamIngressGuidanceAnchors) {
      assert(markdown.includes(anchor), `${relativePath} must keep the Microservices stream ingress anchor ${anchor}.`);
    }
  }

  for (const [relativePath, requiredClaims] of ingressRegressionClaims) {
    const source = read(relativePath);

    for (const requiredClaim of requiredClaims) {
      assert(source.includes(requiredClaim), `${relativePath} must keep the Microservices ingress regression ${requiredClaim}.`);
    }
  }

  for (const [requiredClaim, relativePaths] of localizedStreamingCleanupClaims) {
    for (const relativePath of relativePaths) {
      assert(
        read(relativePath).includes(requiredClaim),
        `${relativePath} must keep the bounded gRPC streaming cleanup claim ${requiredClaim}.`,
      );
    }
  }

  for (const [relativePath, requiredClaims] of grpcStreamingWriterGuidance) {
    const markdown = read(relativePath);

    assert(
      !markdown.includes('ServerStreamWriter<'),
      `${relativePath} must use the public non-generic ServerStreamWriter contract.`,
    );

    for (const requiredClaim of requiredClaims) {
      assert(
        markdown.includes(requiredClaim),
        `${relativePath} must keep the source-backed gRPC streaming writer guidance ${requiredClaim}.`,
      );
    }
  }

  for (const [relativePath, overclaimedGuidance] of overclaimedGrpcStreamingGuidance) {
    assert(
      !read(relativePath).includes(overclaimedGuidance),
      `${relativePath} must not overclaim cross-mode gRPC streaming error propagation.`,
    );
  }

  for (const [relativePaths, requiredClaims] of natsRequestCallbackGuidance) {
    for (const relativePath of relativePaths) {
      const markdown = read(relativePath);

      for (const requiredClaim of requiredClaims) {
        assert(
          markdown.includes(requiredClaim),
          `${relativePath} must keep the NATS request callback guidance ${requiredClaim}.`,
        );
      }
    }
  }
}

export function enforceMicroservicesSafetyRuntimeEvidence() {
  for (const [relativePath, evidenceAnchors] of runtimeEvidence) {
    const source = read(relativePath);

    for (const anchor of evidenceAnchors) {
      assert(source.includes(anchor), `${relativePath} must keep the Microservices safety evidence ${anchor}.`);
    }
  }

  for (const [relativePath, evidenceAnchors] of grpcMixedOwnershipEvidence) {
    const source = read(relativePath);

    for (const anchor of evidenceAnchors) {
      assert(source.includes(anchor), `${relativePath} must keep the mixed gRPC ownership evidence ${anchor}.`);
    }
  }

  for (const [relativePath, evidenceAnchors] of natsCleanupEvidence) {
    const source = read(relativePath);

    for (const anchor of evidenceAnchors) {
      assert(source.includes(anchor), `${relativePath} must keep the NATS cleanup evidence ${anchor}.`);
    }
  }

  for (const [relativePath, evidenceAnchors] of natsRequestCallbackEvidence) {
    const source = read(relativePath);

    for (const anchor of evidenceAnchors) {
      assert(source.includes(anchor), `${relativePath} must keep the NATS request callback evidence ${anchor}.`);
    }
  }
}

export function enforceRedisStreamsSubpathExportEvidence() {
  const packageManifest = JSON.parse(read('packages/microservices/package.json'));

  assert.deepEqual(
    packageManifest.exports?.['./redis-streams'],
    {
      import: './dist/transports/redis-streams-transport.js',
      types: './dist/transports/redis-streams-transport.d.ts',
    },
    'packages/microservices/package.json must retain the Redis Streams subpath export.',
  );
}
