# 서버 옵션 커스텀

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./hosting.md)

어댑터는 문서화된 Node.js transport 옵션인 host/port 바인딩, plain HTTP 또는 HTTPS 생성 설정, request body 제한, raw-body 보존, listen retry 설정, shutdown drain bound를 제공합니다.

```typescript
const adapter = NodeHttpApplicationAdapter.create({
  port: 3000,
  http: {
    maxHeaderSize: 16_384,
    joinDuplicateHeaders: true,
  },
  maxBodySize: 1_048_576,
  compression: true,
  multipart: { maxTotalSize: 2_097_152 },
});
```

`http`는 Node의 `node:http` `ServerOptions`를 받고 listener가 시작되기 전에 `createServer(options, handler)`로 전달합니다. `maxHeaderSize`, `insecureHTTPParser`, `joinDuplicateHeaders`, `highWaterMark` 같은 생성 시점 설정에 사용하세요. TLS에는 Node HTTPS server option이 담긴 `https`를 대신 제공하세요. `http`와 `https`는 동시에 사용할 수 없으며, 둘 다 제공하면 adapter가 server를 만들기 전에 throw하므로 어느 option도 조용히 무시되지 않습니다.

`maxBodySize`는 바이트 수를 나타내는 숫자만 받습니다. 이 값은 raw Node 요청 바디가 아직 스트리밍되는 동안 바로 강제되며, adapter 생성 시 `multipart.maxTotalSize`를 따로 재정의하지 않으면 같은 값이 멀티파트 전체 페이로드 한도의 기본값으로도 사용됩니다.

`NodeHttpApplicationAdapter.create()`는 기본 port로 `3000`을 사용하고 `process.env.PORT`를 무시하며, `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, adapter-level `shutdownTimeoutMs`가 잘못되면 throw합니다. 기본 request body cap은 `1 MiB`입니다.

기본값: `compression: false`, `rawBody: false`, `retryDelayMs: 150`, `retryLimit: 20`, `shutdownTimeoutMs: 10_000`입니다. `host` 생략 시 Node가 bind address를 선택합니다. Multipart는 buffered parsing을 기본으로 하고, `multipart.maxTotalSize`를 생략하면 유효 `maxBodySize`를 따릅니다(둘 다 생략하면 `1_048_576` bytes). 명시한 `0`도 보존합니다. Compression을 켜도 range 응답은 원본 representation byte와 range metadata를 유지하며 다시 압축하지 않습니다.

## 직접 애플리케이션 실행
생성은 port를 bind하거나 process signal을 등록하지 않습니다.

`FluoFactory.create(AppModule, { adapter })`로 생성하고 `app.listen()`으로 시작합니다. 아래 Node logger와 shutdown callback은 이 host boundary에서 명시적으로 선택합니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    port: 3000,
    shutdownTimeoutMs: 10_000,
  }),
  globalPrefix: 'api',
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(['SIGINT', 'SIGTERM']),
});
await app.listen();
```

Listen 전 설정이 필요하면 같은 Factory 생성 뒤 설정을 마치고 `app.listen()`을 호출하세요. Signal callback을 생략하면 host가 `app.close()`를 직접 소유합니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    port: 3000,
  }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();

// When the host requests shutdown:
await app.close();
```

`NodeHttpApplicationAdapter.create(options)`와 `FluoFactory.create(...)`로 앱을 생성한 뒤 `app.listen()`을 호출합니다. Node console logger와 `createNodeShutdownSignalRegistration()` callback을 명시적으로 선택하세요. Signal 종료의 `forceExitTimeoutMs` 초과 또는 실패는 log와 `process.exitCode`로 보고하며 최종 process 종료는 host가 소유합니다. Adapter의 `shutdownTimeoutMs`는 별도의 connection drain bound입니다.
