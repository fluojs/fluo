# Node 정적 에셋 source · 런타임 전용 진입점

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./entry-points.md)

## Node 정적 에셋 source

`@fluojs/http`는 portable static middleware와 representation-selection contract를 소유합니다. `@fluojs/platform-nodejs`는 Node filesystem `StaticAssetSource` 구현인 `createNodeFileSystemAssetSource(...)`를 export합니다. 이 helper는 configuration 단계에서 root directory를 검증하고 symlink 검사를 포함한 lexical 및 realpath 해석을 root 내부로 제한하며 `.br` 또는 `.gz` sibling을 선택할 수 있습니다. 선택된 각 regular-file representation은 검증된 파일을 열어 전체 파일을 immutable byte snapshot으로 즉시 복사하고 response write 전에 `FileHandle`을 닫습니다. 반환된 `source()`는 그 snapshot만 replay하며 pathname을 다시 열거나 lazy stream하지 않습니다. 따라서 애플리케이션 owner는 선택된 전체 파일 크기로 memory를 제한하고, `size`와 strong `ETag`는 정확히 그 byte를 설명합니다. Raw Node, Express, Fastify adapter는 이 portable middleware/source seam을 공유하고 adapter-specific re-encoding 대신 선택된 representation boundary를 보존합니다. 이 Node 전용 helper는 의도적으로 `@fluojs/runtime/web`에 없으며 Web 및 edge deployment는 애플리케이션이 소유한 source를 제공해야 합니다.

## 런타임 전용 진입점

Node host 책임에는 `@fluojs/platform-nodejs`를 사용하고 portable Web 표준 helper에는 `@fluojs/runtime/web`을 사용하세요. Runtime의 공개 `internal*` 서브경로는 first-party adapter와 runtime-aware package를 위한 runtime-neutral package-integration seam으로 유지됩니다.

Migration은 직접적이며 의도적으로 compatibility shim을 제공하지 않습니다.

| 제거된 import | 대체 import |
| :--- | :--- |
| `@fluojs/runtime/node` | `@fluojs/platform-nodejs` |
| `@fluojs/runtime/internal-node` | `@fluojs/platform-nodejs/internal` |

대체 entrypoint의 지원되는 Node adapter, logger, filesystem, shutdown registration export를 사용하세요. 중복 Nodejs alias와 platform bootstrap/run export는 제거됩니다.

| 서브경로 | 용도 |
| :--- | :--- |
| `@fluojs/platform-nodejs` | 로거 팩토리, concrete Node 어댑터, 종료 시그널 등록을 위한 지원되는 Node.js 전용 진입점입니다. |
| `@fluojs/runtime/web` | Bun, Deno, Cloudflare Workers를 위한 공유 Web 표준 요청/응답 유틸리티입니다. `createWebRequestResponseFactory`, `dispatchWebRequest`, `createWebFrameworkRequest`, buffered `parseMultipart`, streaming `parseMultipartStream`을 포함합니다. |
| `@fluojs/runtime/internal` | runtime wiring token, runtime-owned metadata 및 route-inspection helper와 함께 compiled runtime descriptor에 정렬되어야 하는 first-party runtime-neutral integration을 위한 `defineModule(...)`, `createRuntimeRouteInspection(...)`을 제공하는 internal package-integration seam입니다. |
| `@fluojs/platform-nodejs/internal` | adapter/runtime plumbing을 위한 Node 전용 internal seam이며, 애플리케이션 코드에서는 `@fluojs/platform-nodejs`를 우선 사용하세요. |
| `@fluojs/runtime/internal/http-adapter` | platform package를 위한 internal HTTP adapter seam입니다. |
| `@fluojs/runtime/internal/request-response-factory` | platform package를 위한 internal request/response factory seam입니다. |

### Node 전용 패키지 (`@fluojs/platform-nodejs`)

로거 팩토리, eager immutable Node/Express/Fastify 정적 에셋 snapshot용 `createNodeFileSystemAssetSource({ root, precompressed })`, 지원되는 기타 Node 전용 헬퍼는 portable runtime root에 포함되지 않습니다. Node platform package에서 가져오세요:

```typescript
import {
  createConsoleApplicationLogger,
  createJsonApplicationLogger,
  createNodeFileSystemAssetSource,
  NodeHttpApplicationAdapter,
  type NodeFileSystemAssetPrecompression,
  type NodeFileSystemAssetSourceOptions,
} from '@fluojs/platform-nodejs';
```

```typescript
const adapter = NodeHttpApplicationAdapter.create({
  port: 3000,
  maxBodySize: 1_048_576,
});
```

공개 Node 런타임 surface에서 `maxBodySize`, `retryDelayMs`, `retryLimit`, `shutdownTimeoutMs`는 숫자로 표현된 0 이상의 정수만 허용합니다. `'1mb'`, 소수 retry 횟수, 음수 shutdown timeout 같은 값은 나중에 암묵 변환되지 않고 어댑터 생성 시점에 즉시 거부됩니다. Node request context ID는 `x-request-id`를 우선 사용하며, 없으면 `x-correlation-id`를 runtime error response와 request-aware integration의 request ID fallback으로 사용합니다.

- `createConsoleApplicationLogger()`: `process.stdout`/`process.stderr`를 사용하는 컬러 콘솔 로거입니다. 기본값은 pretty 형식입니다. 더 간결한 `[fluo] LEVEL [context] message` 줄을 원하면 `{ mode: 'minimal' }`, 런타임 로거 출력을 숨기려면 `{ mode: 'silent' }`, 낮은 심각도 메시지를 걸러내려면 `{ level: 'warn' }` 같은 threshold, 결정적인 비컬러 출력을 원하면 `{ color: false }`를 전달하세요.
- `createJsonApplicationLogger()`: `process.stdout`/`process.stderr`를 사용하는 구조화된 JSON 로거.
- `createNodeFileSystemAssetSource(options)`: `@fluojs/http`의 `StaticAssetSource` contract를 구현하는 Node 전용 filesystem source입니다. `NodeFileSystemAssetSourceOptions`는 `{ root, precompressed }` 경계를 이름 붙이고 `NodeFileSystemAssetPrecompression`은 `.br` / `.gz` sibling 선택을 제어합니다. 허용된 각 representation은 안전하게 열어 immutable in-memory byte snapshot으로 즉시 복사하고 middleware response write 전에 `FileHandle`을 닫습니다. 반환된 `source()`는 그 snapshot만 replay하며 pathname을 다시 열지 않습니다. 따라서 애플리케이션 owner는 선택된 asset 크기로 memory를 제한하고, `size`와 strong `ETag`는 정확히 그 snapshot byte를 설명합니다.
- `NodeHttpApplicationAdapter.create()`: 어댑터 우선 런타임 구성을 위한 raw Node `http`/`https` 어댑터 팩토리입니다. primary Node 요청 `content-type`을 JSON/멀티파트 판별 전에 normalize하며, `maxBodySize`, `retryDelayMs`, `retryLimit`, `shutdownTimeoutMs`는 0 이상의 정수만 받습니다.
- `createNodeShutdownSignalRegistration(...)`, `defaultNodeShutdownSignals()`, `registerShutdownSignals(...)`: Node가 소유하는 signal API입니다. Registration callback을 Factory에 전달하며 저수준 host integration은 직접 등록할 수 있습니다.

런타임 애플리케이션 로깅은 CLI lifecycle reporting과 별개입니다. 애플리케이션/런타임 자체가 내는 로그를 바꾸고 싶을 때 `ApplicationLogger`를 설정하세요:

```typescript
import { createConsoleApplicationLogger, createJsonApplicationLogger } from '@fluojs/platform-nodejs';

const minimalLogger = createConsoleApplicationLogger({ mode: 'minimal', level: 'warn' });
const jsonLogger = createJsonApplicationLogger();
```

개발 명령의 raw child-process 출력이 필요하면 대신 `fluo dev --verbose` 같은 CLI reporter flag를 사용하세요.

### Node 압축 실패 마이그레이션

**호환성 깨짐:** Node response가 commit되기 전에 압축이 실패하면
`FrameworkResponse.send()`는 reject됩니다. 어댑터 integration은 이 promise를 await하고
rejection을 처리해야 하며, 압축되지 않은 성공 response가 전송되었다고 가정하거나 오류를
무시하면 안 됩니다.

dispatcher가 관리하는 request는 runtime의 JSON 500 envelope로 복구됩니다. 어댑터는 실패한
body에 자신이 추가한 `Content-Type`만 제거하므로 envelope는 `application/json`을 사용하고,
애플리케이션 코드가 명시한 `Content-Type`은 변경되지 않습니다. fulfilled `send()`나
adapter가 추가한 오래된 `text/plain` 또는 `application/octet-stream` header에 의존한
consumer는 rejection 또는 fallback을 명시적으로 처리하고 필요한 application-owned header를
직접 설정해야 합니다.

더 저수준의 Node compression internals는 공개 `@fluojs/platform-nodejs` 계약이 아니라 `@fluojs/platform-nodejs/internal` seam 뒤에 둡니다.

### Runtime cleanup callback

내부 `RUNTIME_CLEANUP_REGISTRATION` token을 받는 provider는 `void` 또는 `Promise<void>`를
반환하는 cleanup callback을 등록할 수 있습니다. Runtime close와 bootstrap-failure cleanup은
registration 순서대로 callback을 실행하고, 이후 cleanup phase로 넘어가기 전에 각각을 await합니다.
실패해도 이후 callback은 계속 실행합니다. `close()`는 현재 시도의 failure를 aggregate합니다.
명시적 close retry는 실패한 registration만 원래 순서대로 실행하며, `void`를 반환하거나 fulfill된
registration은 다시 실행하지 않습니다. 같은 함수를 두 번 등록해도 완료 상태는 application 또는
context별 개별 registration에 속합니다. 모든 registration이 성공하면 cleanup phase가 완료됩니다.
Lifecycle hook retry는 phase 전체를 다시 실행합니다. Bootstrap은 원래 failure를 보존하고
cleanup failure를 `ApplicationLogger`로 보고합니다.
