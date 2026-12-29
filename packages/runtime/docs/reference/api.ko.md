# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `FluoFactory`: 명시적 static 접근을 제공하는 클래스 기반 런타임 부트스트랩 파사드입니다.
- `Application`: `ApplicationContext`를 확장하며 `listen()`, `dispatch()`, `state`를 포함합니다.
- `ApplicationContext`: `get<T>(token)`, `close()` 기능을 제공하며 `container`, `modules`, bootstrap diagnostics에 접근할 수 있습니다.
- `LifecycleHooks`: `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`를 묶는 편의 union 타입입니다. 새 코드는 선언 소유자인 `@fluojs/core`에서 import하세요. runtime root의 직접 재수출은 기존 type import 호환성을 유지합니다.
- `MicroserviceRuntime`: `FluoFactory.createMicroservice(...)`가 해석하는 transport 계약입니다. 구현체는 `listen()`, 선택적 `send()`/`emit()`, 선택적 `close(signal?)`을 노출합니다. 선택적 `markShutdownStarted()` hook은 소유 shell이 종료를 시작할 때 runtime receiver로 동기 호출되므로, 구현체는 어떤 awaited cleanup보다 먼저 자체 ingress gate를 닫을 수 있고, 경쟁 중인 `listen()`이 아직 settle되는 동안에도 새 `send()`/`emit()`/`listen()` 시도가 계속 reject됩니다. Shell은 동기 재진입을 포함하여 이 callback 전에 cached close operation을 공개합니다. 알림이 throw해도 close는 active listen의 settlement를 기다리고 transport close를 시도한 뒤 standalone이 소유한 context를 닫으며, 원래 signal을 그대로 전달합니다. 연결된 child는 부모 context를 닫지 않습니다. 알림만 실패한 `Error`는 identity를 유지하며, 여러 실패는 알림, transport, 소유 context 순서의 `AggregateError`가 됩니다. 동시·재진입·후속 close caller는 이 단계들을 반복하지 않고 같은 terminal result를 관찰하며, 실패해도 shell ingress는 다시 열리지 않습니다.
- `HealthModule.forRoot(options)`: bootstrap 및 shutdown 라이프사이클 전이에 맞춰 readiness marker를 관리하는 런타임 소유 `/health`, `/ready` 모듈 파사드입니다. `RuntimeHealthModule`을 반환하므로 first-party runtime-aware package가 internal runtime seam을 import하지 않고 `ReadinessCheck` function을 등록할 수 있습니다.
- `RuntimeHealthModule`: `HealthModule.forRoot(...)`가 반환하는 module class contract이며 `addReadinessCheck(...)`, `markReady()`, `markStarting()`을 포함합니다.
- `ReadinessCheck`: runtime health module이 사용하는 function type입니다. Check는 `/ready` request context를 받고 boolean 또는 promise를 반환합니다.
- `defineModule(cls, metadata)`: 프로그래밍 방식의 모듈 정의 헬퍼입니다.
- `CreateApplicationOptions`: `logger`, middleware 정책, optional host `shutdownRegistration`과 HTTP dispatcher option을 받습니다. 기존 integration용 `BootstrapApplicationOptions` type은 유지하지만 별도 생성 함수는 없습니다.
- `@fluojs/runtime/devtools`: `StudioDevtoolsRuntime`, transport contract, live Studio event contract를 위한 package-integration subpath입니다. 생성한 bridge를 application 또는 context bootstrap의 `studioDevtools`로 전달합니다.
- `bootstrapModule(...)`: 저수준 module graph bootstrap helper입니다. `BootstrapModuleOptions`에는 opt-in compile-result cache를 위한 `moduleGraphCache`와 authored module identity를 안정적으로 유지하는 testing-only module replacement compilation을 위한 `moduleReplacements` / `ModuleReplacementMap`이 포함됩니다.
- `ModuleGraphCompileCache`: Bounded caller-owned module graph compile cache입니다. `moduleGraphCache`로 instance를 전달하고 application 또는 host lifetime이 끝날 때 `dispose()`를 호출하세요.
- `createBootstrapTimingDiagnostics(...)`, `createRuntimeDiagnosticsGraph(...)`: CLI/support tooling을 위한 runtime 소유 diagnostics snapshot helper입니다. 이 helper들은 기계 읽기 가능한 데이터를 생산하며, Studio가 viewer parsing, graph presentation, Mermaid rendering을 소유합니다.
- `createRuntimeRouteInspection(...)`, `createRuntimeRouteCatalog(...)`, `createRuntimeInspectionSnapshot(...)`: HTTP route behavior를 변경하지 않고 platform snapshot에 effective compiled route diagnostics를 추가하는 runtime-owned immutable projection입니다.
- `RuntimeRouteInspection`, `RuntimeInspectionSnapshot`: serializable read-only route 및 inspect artifact contract입니다. `RuntimeRouteInspection.params`에는 parameter name만 포함되고 request value는 포함되지 않습니다.
- `PlatformShell`, `PlatformComponent`, `PlatformShellSnapshot`, `PlatformSnapshot`, `PlatformDiagnosticIssue` 및 관련 platform report 타입: runtime-aware package가 사용하는 공개 lifecycle diagnostics 및 resource-ownership 계약입니다. `RuntimePlatformShell`은 component가 제공한 ownership을 보존하고, consumer가 internal runtime token을 import하지 않아도 validation/readiness/health diagnostics를 내보냅니다.
- `PlatformLifecycleOperation`, `PlatformLifecycleConflictError`: root-exported lifecycle conflict 계약입니다. Error는 code `PLATFORM_LIFECYCLE_CONFLICT`를 사용하고 일치하는 `activeOperation` / `requestedOperation` field와 structured metadata를 노출합니다.
- `createRequestAbortContext(...)`, `trackActiveRequestTransaction(...)`, `untrackActiveRequestTransaction(...)`: runtime-aware integration이 사용하는 request abort 및 active transaction helper입니다.
- `UploadedFile`: 메모리 내 `buffer` payload를 Web 표준 `Uint8Array`로 제공하는 runtime-neutral 멀티파트 파일 descriptor입니다.
- `MultipartFieldPart`, `MultipartFilePart`, `MultipartPart`, `MultipartBodyConsumedError`: 타입화된 streaming 멀티파트 계약입니다. `MultipartFilePart.stream`은 single-consumer이며 iteration이 다음 part를 요청하기 전에 settle되어야 합니다.
