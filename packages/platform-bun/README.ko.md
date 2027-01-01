# @fluojs/platform-bun

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

네이티브 `Bun.serve()`를 기반으로 구축된 fluo 런타임용 Bun 기반 HTTP 어댑터 패키지입니다.

<a id="사용-시점"></a>

## 개요

fluo 애플리케이션을 [Bun](https://bun.sh/) 런타임에서 실행할 때 이 패키지를 사용합니다. 이 어댑터는 Bun의 고성능 `Request`/`Response` 브리지와 네이티브 `fetch` 방식의 아키텍처를 활용하여 Bun 사용자에게 원활하고 빠른 경험을 제공합니다.

애플리케이션 종료 중에는 websocket upgrade 시도를 포함한 모든 새 유입을 `503` shutdown 응답으로 중단하고, realtime binding 평가부터 HTTP 응답 또는 upgrade 결과까지 수락된 작업을 drain하기 전에 `server.stop(stopActiveConnections)`를 시작합니다. bounded timeout은 caller-facing `close()` promise만 reject합니다. 수락된 작업과 adapter state는 underlying drain이 끝날 때까지 유지됩니다. 따라서 timeout이 추가 teardown을 강제하지 않습니다. 시그널 기반 종료가 `forceExitTimeoutMs`를 넘기거나 실패하면 fluo는 그 상태를 로그와 `process.exitCode`로 보고하고, 최종 프로세스 종료는 Bun 또는 주변 호스트에 맡깁니다.

## 설치

```bash
npm install @fluojs/platform-bun
```

이 패키지는 Bun에서 실행하는 것을 전제로 합니다. 배포 manifest는 npm 메타데이터가 Bun 런타임 계약과 어긋나지 않도록 의도적으로 `engines.node`를 선언하지 않으며, 저장소의 Node.js `^24.11.0 || ^26.0.0` 요구사항은 메인테이너용 빌드/테스트 툴체인에만 적용됩니다.

## 빠른 시작

아래는 애플리케이션이 이미 선언한 `./app.module`의 `AppModule`을 사용하는 entrypoint fragment입니다. 해당 모듈 파일, 직접 import하는 `@fluojs/runtime` dependency와 standard decorator 설정이 필요합니다. 모듈 작성과 시작 순서는 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

```typescript
import { BunHttpApplicationAdapter, createBunShutdownSignalRegistration } from '@fluojs/platform-bun';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: BunHttpApplicationAdapter.create({ port: 3000, shutdownTimeoutMs: 30_000 }),
  shutdownRegistration: createBunShutdownSignalRegistration(),
});

await app.listen();
```

## 핵심 API

`BunHttpApplicationAdapter.create` · `createBunFetchHandler` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

직접 생성한 adapter의 `shutdownTimeoutMs` 기본값은 10초입니다. 위 managed starter는 이전 실행 경로의 30초 drain을 명시적으로 유지합니다. Factory의 `forceExitTimeoutMs`는 별도의 host signal 완료 제한이며 기본 30초입니다. Callback을 생략하면 host가 signal을 직접 소유합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="early-hints-미지원"></a><a id="스트리밍-멀티파트-소비"></a><a id="바이트-범위와-캐시-검증"></a><a id="filesystem-정적-에셋"></a>[HTTP 기능과 정적 에셋](./docs/guides/http.ko.md)
- <a id="수동-fetch-처리"></a><a id="네이티브-websocket-업그레이드"></a><a id="네이티브-routes-object-가속"></a>[수동 Fetch 처리](./docs/guides/hosting.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="어댑터-계약"></a><a id="안정적인-진단-코드"></a><a id="conformance-커버리지"></a>[어댑터 계약 · Conformance 커버리지](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 핵심 런타임입니다.
- `@fluojs/websockets`: 전용 서브패스 `@fluojs/websockets/bun`을 포함합니다.
- `@fluojs/socket.io`: 네이티브 Bun 엔진을 지원합니다.

<a id="예제-소스"></a>

## 예제

- `packages/platform-bun/src/adapter.test.ts`
- `packages/websockets/src/bun/bun.test.ts`
