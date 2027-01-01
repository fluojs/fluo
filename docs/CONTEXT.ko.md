# fluo — AI Context Document

<!-- fluo:cache-http-key-strategy: default=route+query;route=query-insensitive-opt-in;full=removed -->

프레임워크의 보장은 공통 계약, 패키지 README와 연결된 패키지 주제 문서에서 정의합니다.

프레임워크 예제: [한 번만 검증하는 설정](./guides/config-bootstrap.ko.md), [Next.js 호스팅](./guides/nextjs-hosting.ko.md), [core metadata](./reference/core-metadata.ko.md).

[Config migration recipe](./getting-started/migrate-from-nestjs.ko.md#nestjs-config-registration-및-bootstrap-migration)는 모든 source를 병합하고 adapter 생성 전에 한 번 검증한 snapshot을 schema 재전달이나 파일 재독해 없이 재사용합니다. 하나의 module registration이 `ConfigService`와 `CONFIG_RELOADER`를 공급하고, 소유한 manager가 watch와 shutdown을 처리하며 reload는 service identity를 유지합니다.

Guard 입력, 응답 소유권과 취소는 [HTTP 요청](./guides/http-request.ko.md)을 참고하세요.

전용 subscriber 연결과 종료 처리는 [Redis Pub/Sub](./guides/redis-pubsub.ko.md)를 참고하세요.

Slack 및 Discord 등록과 readiness는 [채팅 알림 전송](./guides/chat-delivery.ko.md)을 참고하세요.

`rememberCacheErrors: 'throw' | 'bypass'`(기본 `'throw'`)는 [cache-manager API 원본](../packages/cache-manager/docs/guides/store-errors.ko.md#remember-저장소-오류-정책)과 [캐시 아키텍처](./architecture/caching.ko.md)를 따릅니다. Bypass는 `remember`의 store 읽기·쓰기만 격리하며 loader 오류 identity, 같은 인스턴스의 병합·무효화, 호출당 한 번의 privacy-safe error 관측을 보존합니다.

직접 전달한 ioredis cache client는 adapter나 type assertion 없이 `RedisCompatibleClient`를 만족하며 연결 lifecycle은 애플리케이션이 소유합니다. [Redis client API 계약](../packages/cache-manager/docs/guides/redis-storage.ko.md#redis-저장소-사용)과 [NestJS 마이그레이션 예제](./getting-started/migrate-from-nestjs.ko.md#cache-manager-ttl-key-visibility-store-ownership-마이그레이션)는 [consumer 회귀 테스트](../packages/cache-manager/src/redis-client.consumer.test.ts)가 실제 설치된 ioredis 타입 및 여섯 EN/KO snippet으로 검증합니다. 공개 scan seam은 reset의 MATCH/COUNT 호출을 따르며 기존 custom client 호환성을 유지합니다.

> **Deno: 제거됨.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, CLI Deno 대상을 활성 워크스페이스에서 제거했습니다([#3938](https://github.com/fluojs/fluo/issues/3938)). 공개된 `@fluojs/platform-deno` 18개 버전 전체(최종 `2.0.2`)가 deprecated입니다(2026-11-03 관측). 아래 Deno 자료는 아카이브 기록이며 유지보수되는 API가 아닙니다. [Deno 이전 가이드](./getting-started/migrate-from-deno.ko.md)를 따르세요.

공유 진단 데이터와 static/report/live reader 소유권은 [`@fluojs/diagnostics`](../packages/diagnostics/README.ko.md)에 위임합니다. Runtime/core/Studio/status 호환성, wire와 parsed route field 및 CLI ingress 경계는 [선택적 import migration](./getting-started/migrate-diagnostics.ko.md)을 참조하세요. Runtime은 lifecycle/resource를, Studio는 filter/Mermaid/UI를 소유합니다.

Runtime lifecycle 책임 지도는 [lifecycle과 shutdown 계약](./architecture/lifecycle-and-shutdown.ko.md)에 있습니다. [Factory 조립](../packages/runtime/src/bootstrap.ts)은 부분 bootstrap 자원 획득을 소유하고 반환 shell에 `RuntimeResources`를 인계합니다. [HTTP](../packages/runtime/src/internal/application.ts), [context](../packages/runtime/src/internal/application-context.ts), [microservice](../packages/runtime/src/internal/microservice-application.ts) shell은 각자의 admission/startup/close 상태를 소유합니다. [Lifecycle 조율](../packages/runtime/src/internal/lifecycle.ts)과 [runtime 자원 정리](../packages/runtime/src/internal/runtime-resources.ts)는 상태 머신을 합치지 않고 hook 순서와 phase 재시도 소유권을 유지합니다. [Provider 선언 정책](../packages/runtime/src/internal/provider-policy.ts)은 DI effective resolution이 아닌 scope/strategy 표현을 소유합니다.

[Microservice shutdown 계약](./architecture/lifecycle-and-shutdown.ko.md#실패-재시도와-자원-소유권)은 동기 `markShutdownStarted()` 알림이 throw해도 teardown을 계속합니다. Active listen을 기다린 뒤 transport를 닫고 standalone 소유 context를 닫습니다. 알림과 cleanup 실패는 하나의 cached terminal close result로 공유하며, 연결된 child는 부모 context teardown을 부모에게 남깁니다. 실행 증거는 `microservice-application.shutdown-notification.test.ts`와 `tooling/governance/runtime-shutdown-terminality.test.ts`에 있습니다.

일반 identity·인증 결과·account-linking 정책은 `@fluojs/auth`, HTTP guard·strategy·credential·refresh integration은 `@fluojs/auth-http`, crypto와 rotation/replay는 `@fluojs/jwt`, Passport.js bridge는 `@fluojs/passport`가 소유합니다. 기존 Passport 예제와 import는 compatibility 경로이며 canonical HTTP 등록은 auth-http의 `AuthModule.forRoot(...)`입니다.

Background HTTP 작업은 기존 `useForm`의 additive `mode: 'background'`와
`method: 'get' | 'post'`를 사용하며 생략하면 legacy navigation POST/busy skip을
유지합니다. [Form owner](./contracts/react-progressive-forms.ko.md)는 독립 latest-wins
상태, 실제 owner cleanup, session lease, 일반 JSON read decoder, acknowledgement가
URL/history를 바꾸지 않는 합쳐진 fresh current-page HTTP approval을 정의합니다.
navigation companion guard와 `client-navigation-payload.test.ts`가 이 경계를 검증하고
private result는 public prefetch에 들어가지 않습니다. Example과 packaged starter는
`/catalog/background`를 사용합니다.
<!-- fluo:prisma-api-unification: module-owned-registration -->

<!-- fluo:transaction-contract: explicit-target -->
공통 transaction primitive의 소유권은 `@fluojs/persistence`에 있고 core/ORM 오류와
runtime request helper는 직접 재노출을 유지합니다. [트랜잭션 owner](./architecture/transactions.ko.md),
[primitive API](../packages/persistence/README.ko.md), [선택적인 import 전환](./getting-started/migrate-persistence-contracts.ko.md)을 읽으세요.
Native 실행·observer·cleanup은 ORM에 남으며 portability는 driver 지원을 넓히지 않습니다.
<!-- fluo:transaction-compatible-copy: same-realm-owner-version, complete-consumed-surface, original-receiver, separate-rollback-after-commit-cleanup-result-identity -->

트랜잭션 데코레이터의 canonical 경로는 명시적인 target accessor입니다.
Prisma는 `@Transaction((self) => self.prisma, nativeOptions?, boundary?)`,
Drizzle은 `@Transaction((self) => self.db, nativeOptions?, boundary?)`,
Mongoose는 `@Transaction((self) => self.conn, boundary?)`를 사용하세요.
driver-native 옵션은 accessor 뒤에 오고 Fluo boundary policy는 마지막입니다.
무인자 탐색은 legacy 단일 target 호환 동작일 뿐이므로 다른 database나 ORM을
추가하기 전에 마이그레이션하세요.
호환 same-realm wrapper와 facade 사본은 non-enumerable package owner/version
capability와 complete consumed transaction surface를 함께 검증한 경우에만
허용합니다. 이 인식은 원래 receiver 호출을 보존하며 rollback confirmation,
after-commit hook, cleanup, result identity를 병합하지 않습니다.

Prisma 애플리케이션 등록은 `PrismaModule.forRoot(...)` 또는 `PrismaModule.forRootAsync(...)`가 소유하며, 직접 facade를 조립하지 말고 module이 소유한 `PrismaService` facade를 주입하세요. `PrismaService.createFacade(...)`와 `PrismaTransactionInterceptor`는 제거되었습니다. request-wide 경계는 request `AbortSignal`을 전달하는 애플리케이션 소유 `PrismaService.requestTransaction(...)` 호출로 마이그레이션하세요. 자세한 내용은 [Prisma 등록 마이그레이션](./getting-started/migrate-prisma-registration.ko.md)을 참고하세요.

OpenAPI 애플리케이션 등록은 `OpenApiModule.forRoot(...)` 또는 `OpenApiModule.forRootAsync(...)`가 소유하며, offline 문서에만 `OpenApiDocumentBuilder.build(...)`를 사용합니다. Builder는 직접 `sources`와 `descriptors`를 받고 explicit descriptor를 나중에 적용하며 `operationPathPrefix`는 operation에만 적용합니다. object-only `ApiResponse`와 명시적 `ApiBody.content`를 사용하세요. Legacy `nullable`과 boolean exclusive bound는 거부되므로 OpenAPI 3.1 null union과 finite numeric bound를 사용하세요. [OpenAPI 3 마이그레이션 가이드](./architecture/openapi-migration.ko.md)를 참고하세요.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

<!-- fluo:cron-nestjs-migration: timezone-mapping -->
<!-- fluo:cron-nestjs-migration: wait-for-completion -->
<!-- fluo:cron-nestjs-migration: unsupported-options -->
<!-- fluo:cron-nestjs-migration: absolute-time -->
<!-- fluo:cron-nestjs-migration: named-interval-timeout -->
<!-- fluo:cron-nestjs-migration: async-configuration -->
<!-- fluo:cron-nestjs-migration: global-visibility -->
<!-- fluo:cron-nestjs-migration: category-switches -->
| Migration proposition | Governed fluo rule |
| --- | --- |
| `timezone-mapping` | `timeZone`은 `timezone`으로 매핑되며 `CronTaskOptions.timezone`은 문자열입니다. |
| `wait-for-completion` | `protect: true`가 Croner 호출의 중복을 막고 `CronLifecycleService`는 작업 실행 중 tick을 거부합니다. |
| `unsupported-options` | 문서화된 fluo 옵션 외 NestJS scheduler 옵션은 지원되지 않습니다. |
| `absolute-time` | `@Cron`은 cron-expression 문자열만 받고 `Date`와 `DateTime` overload는 지원되지 않습니다. |
| `named-interval-timeout` | `@Interval(ms, options)`와 `@Timeout(ms, options)`는 millisecond와 선택적 named task option을 받습니다. |
| `async-configuration` | `CronModule.forRoot(...)`는 동기식이며 async configuration은 호출 전에 해석합니다. |
| `global-visibility` | `CronModule.forRoot(...)`는 기본적으로 local이고 필요할 때 `global: true`를 명시합니다. |
| `category-switches` | `cronJobs`, `intervals`, `timeouts` category switch는 지원되지 않습니다. |
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->

이 문서는 fluo 저장소를 위한 최우선 AI 참조 진입점이다. 프레임워크 정체성, 위반 불가 규칙, 패키지 경계, 그리고 적절한 원본 문서로 이동하는 가장 짧은 경로를 요약한다.

<!-- fluo:docs-navigation:start -->
[지식 색인](./knowledge-index.json)에서 contract ID에 대응하는 EN/KO 담당 문서와 실제 source/test 파일을 찾으세요. `operations.health-readiness`는 health와 트래픽 수용 계약을, `runtime.lifecycle-and-shutdown`은 runtime lifecycle과 cleanup을 소유합니다.

[Health and Readiness Contract](./contracts/health-and-readiness.ko.md)가 아래 health 규범 계약을 소유하며, [라이프사이클 및 종료 보장](./architecture/lifecycle-and-shutdown.ko.md)이 시작, terminal admission, cleanup, host 종료 경계를 소유합니다. 이 CONTEXT는 요약이며 독립적인 권위 문서가 아닙니다.

Docs는 AI가 사용하는 프레임워크의 규범적 계약 계층입니다. 이 CONTEXT에서 제약을 확인한 다음 [문서 지도](./README.ko.md#원본-책임)와 [패키지 선택기](./reference/package-chooser.ko.md)로 공통 계약 또는 패키지 README를 찾으세요. 패키지 세부 내용은 `./docs/README.ko.md` 링크가 있으면 색인에서 담당 주제 문서를 열고, 없으면 README의 계약을 읽으세요. 담당 문서와 구현·테스트·실행 근거를 대조하세요. [문서 권위 정책](./contracts/documentation-authority.ko.md)은 적용 범위, 입력·출력·기본값, 순서·실패·자원 소유권, 제약·공개 import·전제·근거를 간결한 Markdown으로 기록하는 형식을 정의합니다.

[짧은 HTTP 실습](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/index.mdx)과 [초기 실행 체크포인트](../integration-apps/fluo-blog/README.ko.md)는 라우팅, DI, 검증을 다룹니다. 이 색인의 웹 가이드 경로는 이 저장소가 아닌 [fluo-docs](https://github.com/fluojs/fluo-docs)를 기준으로 합니다.

담당 계약과 구현·테스트를 대조하고 영문과 한국어 문서를 함께 수정하세요. 구현에 맞추기 위해 기존 보장을 낮추지 마세요. 안정 링크와 검증용 표식은 소비자가 함께 이전할 때까지 유지합니다.

<!-- fluo:docs-navigation:end -->

NestJS 캐시의 미지원 패턴은 [cache-manager 마이그레이션 표](../packages/cache-manager/docs/guides/nestjs-migration.ko.md#nestjs-캐시-마이그레이션)와 [마이그레이션 가이드](./getting-started/migrate-from-nestjs.ko.md#cache-manager-ttl-key-visibility-store-ownership-마이그레이션)를 따른다. 두 문서는 method 전용 `@CacheTTL`/`@CacheKey`, 등록마다 단일 store를 선택하는 `stores`/Keyv 경계, `fluo migrate` 이후에도 필요한 수동 cache 코드 변환, HTTP 전용 자동 interception과 WebSocket/microservice의 명시적 `CacheService` 호출을 소유한다.

Validation DTO의 `Symbol.metadata` 사전 로드와 mapped DTO의 source 생성자·기본값
경계는 [validation README](../packages/validation/README.ko.md#빠른-시작)와
[NestJS 이전 안내](./getting-started/migrate-from-nestjs.ko.md#decorator-metadata-사전-로드-순서)를
따르세요. 기본값이 필요하면 mapped subclass에서 다시 선언하고, `PartialType`은
누락된 patch field의 `undefined` 의미를 유지합니다.

HTTP가 매칭한 React 클라이언트 이동은 [navigation payload 계약](./contracts/react-navigation-payload.ko.md)에서 시작한 다음 [React 클라이언트 탐색 가이드](../packages/react/docs/guides/client-navigation.ko.md)과 [Vite SSR 예제](../integration-apps/react-vite-ssr/README.ko.md)를 확인하세요. 공식 starter는 크기를 제한하고 escape한 HTTP 선택 초기 page를 전송한 뒤 동일한 build-produced importer map과 공통 provider/page slot을 hydration과 이후 `Link`/`useRouter()` 이동에 사용합니다. 이들은 확정된 URL·params를 history에 commit하고 back/forward도 새로 요청합니다. 생성 starter는 network/5xx, 호환되지 않는 build 및 복구 가능한 매핑된 import 실패에서 재시도·문서 이동 control과 함께 셸을 유지하며 다른 실패(없는 importer key 포함)는 전체 문서로 이동합니다. 일반 GET 및 JavaScript 비활성 GET은 streamed document를 유지합니다. 상태·cookie·오류는 HTTP가 소유합니다. 실행 근거는 `packages/react/src/navigation-payload.test.ts`, `packages/react/src/client-navigation-payload.test.ts`, `packages/react/src/client.test.ts`, `packages/cli/src/new/templates/react-vite-ssr/tests/production-hydration.spec.ts.ejs`입니다.

v2 프로덕션 navigation에서는 선택한 전체 Vite manifest와 동일 origin `/assets/`
base의 `buildId`를 `ReactModule.forRoot(...)`, 초기 transfer 및 client provider에
전달합니다. 오래된 A 탭은 B 식별자를 import 전에 거부하고 명시적 update 선택지와
함께 셸을 보존합니다. B로 전환하기 전에 B 해시 asset을 게시하고 정한 기간 동안
A를 유지하세요. [프로덕션 recipe](./guides/react-production-deployment.ko.md) 및
[v1 이주](./getting-started/migrate-react-production-assets.ko.md)를 참고하세요.

[React 풀스택 제품 계약](./contracts/react-fullstack-product.ko.md)은 향후 CRUD와 장기 주크박스 수용 게이트를 별도로 정의합니다. `router.refresh()`는 새 HTTP 승인으로 현재 page를 재검증하고 typed 결과를 반환하며 셸을 유지합니다. 확정적 문서 새로고침에는 `window.location.reload()`를 사용하세요. [소비자 migration](./getting-started/migrate-react-refresh.ko.md)을 참고하세요. Low-level 이동 실패는 기본적으로 document fallback하지만 `ReactClientRouterProvider.failurePolicy`는 일시적 network/5xx에서 셸 보존을 opt-in하고 `useNavigation().failure`, 새 HTTP `router.retry()`, 명시적 `router.openDocument()`를 제공합니다. 진행 중인 index 없는 back/forward activation을 무효화하면 browser URL과 page를 일치시키기 위해 해당 일반 문서를 불러옵니다. Vite 예제와 생성 starter는 실패·재시도 동안 실제 자원 생존을 검증합니다. Starter가 공식 기본 정책을 명시적으로 연결하며 자동 mutation/fetcher 통합은 별도입니다.
Opt-in `ReactNavigationExperience`는 공통 shell 안에서 승인 page의 pending 알림, local render
reset, matched `@PageMetadata(...)` head 갱신 및 교체 가능한 focus/scroll 기본값을
소유합니다. Page-boundary reset은 새 HTTP 승인 `router.retry()`를 대신하지 않으며
공식 복구 control은 page slot 밖의 지속 shell에 둡니다. 직접 HTTP 404/DTO/guard
거부는 성공한 React page가 아닌 HTTP response로 유지됩니다.

생성된 React starter의 개발 변경은 [개발 리로드 아키텍처](./architecture/dev-reload-architecture.ko.md)와 [CLI 스캐폴딩 가이드](../packages/cli/docs/guides/scaffolding.ko.md)를 따릅니다. Client-only React/CSS는 HMR을 사용하며 server-only 수정은 browser document를 교체하지 않고 유지되는 gateway 뒤의 app을 drain·교체합니다. 공유 graph 수정은 readiness 뒤 reload할 수 있습니다. CLI가 감시하는 `.env`/Vite config는 process를 교체하며, 이는 `ConfigModule.forRoot({ watch: true })`의 snapshot rollback과 다릅니다. 기존 생성 앱은 [이전 안내](./getting-started/migrate-react-dev-hmr.ko.md)를 따릅니다.

Optional `Link prefetch="hover" | "viewport"`에는 provider `navigationModules`,
일치하는 `navigationBuildId` 및 명시적
provider-local session generation과 결합되는 app cache label인 `prefetchScope`가 필요합니다. `ReactNavigationPage.create(page,
destination, { prefetch: 'public' })`만 credential을 생략한 identity-independent status-`200`
navigation JSON 결과에 grant를 허용합니다. HTTP는 request credential, 최종 `Set-Cookie`,
기존 `Cache-Control`/`Vary`를 검사한 뒤 `X-Fluo-Navigation-Prefetch: public`을 발급합니다.
한도가 있는 provider cache는 single-use입니다. Auth 변경은 다음 in-document navigation
전에 `router.sessionChanged`로 통지합니다. 일반 data mutation은 `router.invalidate()`를
사용하고 다른 form을 보존합니다. 선택적 provider `session` config와
`useRouterState().session`은 기존 router barrier를 공유하며 policy 전에 이전 page/head/
retained data를 철회하고 fresh 401은 signed-out, 403은 forbidden으로 처리합니다.
새 승인 전까지 초기 SSR fallback도 억제합니다. 미설정 legacy 인증 거절은 같은 barrier
뒤 일반 document exit을 사용합니다. Configured auth policy refresh는 POST 재실행 없이
fresh GET을 실행합니다. Saved form session 결과도 같은 barrier를 사용하며 binding 취소는
그 policy와 follow-up 권한을 철회합니다. 앱 resource는 기존 React subtree/effect cleanup으로 정리합니다.
[Session migration](./getting-started/migrate-react-session-composition.ko.md)을 참고하세요. 일반 credential
포함 navigation과 back/forward는 계속 HTTP 승인을 요청합니다. Eligibility, freshness,
fallback의 원본은 위 계약입니다.

원자 캐시 갱신은 [cache-manager API 원본](../packages/cache-manager/docs/guides/atomic-operations.ko.md#원자-갱신)에서 시작해 [캐시 아키텍처](./architecture/caching.ko.md#원자-갱신-조정), [update 타입](../packages/cache-manager/src/atomic-update.ts), [service admission/drain](../packages/cache-manager/src/service.ts)을 읽으세요. `update`는 고정 만료를 보존하는 순수 단일 key reducer이며 `remember` loader 합치기나 앱 도메인 정책이 아닙니다. Memory는 공유 store 인스턴스 하나를 조정하고 Redis는 cache 측 명시적 opt-in과 기존 [raw client seam](../packages/redis/docs/guides/clients.ko.md#원시-클라이언트-접근-raw-client-access)을 통한 격리 WATCH 트랜잭션이 필요합니다. TTL/오류/metadata/취소 한계와 Docker native suite를 포함한 테스트 명령은 원자 갱신 가이드에서 다루며 소스 링크는 실행 검증을 뜻하지 않습니다.

[HTTP 의존성 보안 업데이트](./reference/dependency-security-update.ko.md)는 root 및 isolated benchmark resolution과 published Fastify/Express consumer graph를 구분하고, upstream advisory 9개와 application-owned 전이 lockfile 갱신 방법을 기록합니다.

## Metrics Registry Ownership

애플리케이션은 `MetricsModule.forRoot(...)`로 등록하고 `MetricsService`를 주입합니다.
Registry 공유는 `FluoFactory.create(...)`의 `METRICS_REGISTRY` provider로만 설정하며,
직접 middleware와 meter provider 및 `Registry`는 `@fluojs/metrics/integration`에서 가져옵니다.
격리·공유와 collector 소유권은 [Metrics 레지스트리 가이드](../packages/metrics/docs/guides/registry.ko.md) 및
[관측성 아키텍처](./architecture/observability.ko.md)를 따르세요.

## JWT Application API

`JwtModule.forRoot(...)` 또는 `JwtModule.forRootAsync(...)`로 등록하고 `JwtService`를 주입하세요.
`verify(token, policy?)`는 정규화된 `JwtPrincipal`을 반환하므로 claims-only 소비자는
`claims` 필드를 읽습니다. 제거된 provider helper와 override method의 이전 방법은
[JWT API 레퍼런스](../packages/jwt/docs/reference/api.ko.md)에, application과 integration 경계는
[인증 아키텍처](./architecture/auth-and-jwt.ko.md)에 설명합니다.
`decode`는 검증하지 않는 inspection으로 유지됩니다.

## Persistence After-Commit Work

반환값 기반 rollback은 [공유 transaction owner 계약](./architecture/transactions.ko.md#반환값-기반-롤백)을 먼저 읽으세요. Prisma·Drizzle·Mongoose의 별도 `TransactionBoundaryOptions<T = unknown>.shouldRollback`은 소비자가 정의한 동기 predicate이며 전역 `Result` 형태를 만들지 않습니다. 명시적 루트 실패는 native rollback·cleanup 성공 뒤 같은 값을 반환합니다. 중첩 opt-in 실패는 원래 값을 반환하되 owner를 sticky rollback-only로 만들며, 루트도 자기 결과를 거부하지 않으면 첫 중첩 실패값을 `result: unknown`에 담은 `TransactionRollbackOnlyError`가 발생합니다. 미지원 fallback/legacy target은 callback 전에 `TransactionRollbackCapabilityError`로 거부하고 native 오류는 가리지 않습니다. rollback은 hook을 폐기하고 native callback retry는 새 owner를 사용합니다. 일반적인 잡힌 중첩 예외는 기존 commit/hook 동작을 유지하며 raw 외부 transaction·Redis `MULTI/EXEC`·savepoint·durability 확장은 지원하지 않습니다. 정확한 인자 위치와 소비자 예제는 [Prisma](../packages/prisma/docs/guides/rollback.ko.md), [Drizzle](../packages/drizzle/docs/guides/rollback.ko.md), [Mongoose](../packages/mongoose/docs/guides/rollback.ko.md)의 rollback 가이드에서 확인하세요.

Prisma·Drizzle·Mongoose의 `afterCommit`은 [트랜잭션 문맥 계약](./architecture/transactions.ko.md#커밋-후-작업)이 실행 순서·native capability·중첩/재시도·post-commit 실패·shutdown을 소유합니다. 공개 인자와 cache invalidation 사용법은 [Prisma](../packages/prisma/docs/guides/after-commit.ko.md#커밋-후-캐시-무효화), [Drizzle](../packages/drizzle/docs/guides/after-commit.ko.md#커밋-후-캐시-무효화), [Mongoose](../packages/mongoose/docs/guides/after-commit.ko.md#커밋-후-캐시-무효화) 가이드를 읽으세요. 검증 대상은 각 `packages/*/src/after-commit.test.ts`, `tooling/governance/after-commit-contract.test.ts`, native `packages/prisma/fixtures/after-commit/`이며 실제 실행 결과는 별도 receipt로 확인합니다. Redis의 commit tracking이나 DB+Redis 원자성, crash/network exactly-once 보장은 포함하지 않습니다.

## Decorator Default Audit

Core/DI 선언 통합은 [migration 목록](./getting-started/migrate-core-di-declarations.ko.md)과
[Core](../packages/core/docs/reference/api.ko.md) / [DI](../packages/di/docs/reference/api.ko.md) API 소유 문서를
따르세요. `@Module({ global: true })`, variadic `@Inject(...)`, literal scope,
`ForwardRef.create(...)`, `Optional.create(...)`를 사용합니다. Own/effective metadata
reader의 audience와 의미 구분은 유지됩니다. 기존 165개 factory 조사 이후 #3738에서
`Global`을 제거해 164개가 되었으며 legacy array injection도 제거했습니다.

[Public Decorator Defaults](./reference/decorator-defaults.ko.md)는 원래 조사한 공개 factory 165개를
안전한 기본값 추가 15개와 나머지 계약 150개로 대조합니다. HTTP 빈 상대 경로, `Module()` 등록,
OpenAPI 빈 write, React options 부재, 필수 `UseAuth(strategyName)`의 시작점입니다.
공개 declaration 검증은 `tooling/governance/decorator-defaults-public-types.test.ts`이며
runtime 증거는 각 소유 패키지에 있습니다.

## CLI Published Dependency Ranges

[CLI 릴리스 레퍼런스](../packages/cli/docs/reference/releases.ko.md)와 [Node 24 release migration guide](./getting-started/migrate-node24.ko.md)는
published starter의 패키지별 range를 문서화합니다. CLI build는 Changesets 이후 versioned
manifest를 읽고 생성 metadata를 `dist`에 포함하여 monorepo 없이도 독립 major와 React의
`0.x`를 보존합니다. Local tarball override는 계속 우선합니다. CLI published/standalone
artifact 회귀와 `tooling/release/cli-published-dependencies.test.ts`가 release input 경계를 검증합니다.

## Runtime cleanup settlement

`RUNTIME_CLEANUP_REGISTRATION` callback은 동기 또는 비동기일 수 있습니다. Runtime close와
bootstrap-failure cleanup은 각 registration을 순서대로 await하고 failure 뒤에도 계속 실행합니다.
명시적 close retry는 실패한 registration만 실행하며 해당 application 또는 context에서 성공한
registration은 다시 실행하지 않습니다. Lifecycle hook retry는 phase 전체를 다시 실행합니다.
Bootstrap은 cleanup failure를 보고하면서 원래 bootstrap failure를 보존합니다. 자세한 내용은
[Lifecycle & Shutdown Guarantees](./architecture/lifecycle-and-shutdown.ko.md)와
[`@fluojs/runtime` 수명주기 계약](../packages/runtime/docs/concepts/lifecycle.ko.md)을 참고하세요.

## Cron Runtime 3 호환성

발행된 `@fluojs/cron` 3.0.0은 `@fluojs/runtime` 3이 필요했고 `engines.node`에
`>=24.0.0 <27`을 선언했습니다. 출시 예정인 Cron 4는 Runtime 4를 사용하고
`engines.node`를 생략하지만 Node.js `^24.11.0 || ^26.0.0`만 지원합니다.
업그레이드 전에 Node.js 24.0~24.10과 25를 지원 버전으로 교체하세요.
[`@fluojs/cron` README](../packages/cron/README.ko.md)와
[package surface](./reference/package-surface.ko.md)를 참고하세요.

## Drizzle 이름 있는 client 계약

`@fluojs/drizzle` 이름 있는 등록은 non-global이며 각각 독립 transaction ALS, shutdown drain,
disposal, status를 소유합니다. Consumer는 일치하는 package-owned 이름 있는 token을 export하는
module을 import해야 하며, 이름이 runtime container를 분리하지는 않습니다. 해당 helper와 명시적
`@Transaction((self) => self.client)` accessor를 사용하세요. [Transaction Context](./architecture/transactions.ko.md)와
[Drizzle 등록 가이드](../packages/drizzle/docs/guides/registration.ko.md)를 참고하세요.

## Cloudflare Worker close 소유권

`@fluojs/platform-cloudflare-workers` lifecycle contract는 [수명주기 개요](../packages/platform-cloudflare-workers/docs/concepts/lifecycle.ko.md)와 [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)에 문서화합니다. 직접 Worker application은 `CloudflareWorkerHttpApplicationAdapter.create(...)`, `FluoFactory.create(...)`, no-socket `app.listen()`을 사용하며, `CloudflareWorkerApplicationHost.create(...)`는 lazy bootstrap, 첫 environment 재사용, retry, generation 교체, drain recovery를 별도로 소유합니다. Worker `fetch` handler에는 host가 호출하는 shutdown callback이 없으므로 애플리케이션이 close trigger를 소유합니다. `worker.fetch` 밖의 trigger는 `await worker.close()`를 직접 호출할 수 있지만, 그 fetch 안의 management route는 현재 response를 반환한 뒤 `executionContext.waitUntil(worker.close())` 또는 동등한 non-self-awaiting mechanism으로 close를 관찰해야 합니다. 성공한 host close는 재시작 가능합니다. 이후의 `fetch(...)`는 새 application을 bootstrap하고 bootstrap lifecycle hook을 다시 실행하며 application singleton provider를 다시 생성합니다.

## CQRS Status snapshot

`@fluojs/cqrs`는 platform diagnostic을 위해 `CqrsEventBusService.createPlatformStatusSnapshot()`을 공개합니다. `details`에는 Command/Query/Event handler/saga discovery와 lifecycle state, 현재 saga execution, bounded shutdown-drain diagnostic, 위임된 `event-bus.default` dependency를 담고, readiness와 health는 event/saga runtime이 정의합니다. 전체 field와 lifecycle 계약은 [CQRS 계약](./architecture/cqrs.ko.md)에, public package 사용 개요는 [CQRS README](../packages/cqrs/README.ko.md)에 있습니다.

## GraphQL NestJS 마이그레이션 경계

NestJS GraphQL 마이그레이션에서는 [GraphQL 마이그레이션 경계](./getting-started/migrate-from-nestjs.ko.md#graphql-마이그레이션-경계)를 application-owned 인가, 생성 SDL nullability 검사, operation 범위 resolver disposal, 고정 `/graphql` endpoint, public-instance decorator target, application-owned `AsyncIterable` subscription의 canonical 마이그레이션 계약으로 사용합니다. Root `@Query`, `@Mutation`, `@Subscription` 반환값은 기본 `String`을 포함해 기본적으로 nullable이며, 필수 root 반환값마다 `nullable: false`를 지정해도 list item이나 argument nullability는 바뀌지 않습니다. Decorator option은 [GraphQL 리졸버 가이드](../packages/graphql/docs/guides/resolvers.ko.md), 이행 검사는 마이그레이션 계약을 참고하세요.

## Terminus NestJS 마이그레이션

<!-- fluo-terminus-contract: registration=application-owned-TerminusModule.forRoot;health=aggregated-diagnostics;ready-admission=binary;ready-body=ready|starting|unavailable;default-liveness=absent;unhealthy-status=503;route-protection=path-scoped-external-boundary;indicator-readiness=opt-out;readiness-checks=additive -->

`@fluojs/terminus`는 NestJS `@HealthCheck()` decorator의 치환물이 아니라 애플리케이션이 소유하는 health composition입니다. 작성한 module에 `TerminusModule.forRoot(...)`를 등록하고 runtime이 `/health`, `/ready`를 노출하게 하세요. `/health`는 집계된 `HealthCheckReport` 진단을 반환합니다. `/ready`는 binary traffic-admission 결정을 내립니다. HTTP `200`은 트래픽을 수용하고 HTTP `503`은 인스턴스를 rotation에서 제외하며, body status는 `ready`, `starting`, `unavailable` 중 하나입니다. Indicator는 기본적으로 readiness를 차단하며, `readiness: false`는 해당 indicator를 `/health`에 유지하면서 트래픽을 차단하지 않게 하고 `readinessChecks`는 조건만 추가합니다. Terminus는 기본 process-only liveness route를 만들지 않으며 runtime-owned route는 controller `@UseGuards()` metadata를 거부합니다. 보호는 path-scoped application 또는 adapter middleware, network policy, deployment-owned probe boundary에 두세요. [indicator 등록](../packages/terminus/docs/guides/indicators.ko.md)과 [failure semantics](../packages/terminus/docs/concepts/failures.ko.md) 문서에서 운영 기준을 확인하세요. [NestJS 마이그레이션 맵](./getting-started/migrate-from-nestjs.ko.md)은 마이그레이션 경계를 설명합니다.

## 정적 에셋 제공

정적 제공은 [HTTP Runtime Contract](./architecture/http-runtime.ko.md)에 문서화한 portable `@fluojs/http` middleware 계약입니다. 애플리케이션은 `createStaticAssetsMiddleware(...)`에 명시적 `StaticAssetSource`를 전달하므로 fetch-style 및 edge host에 암묵적 filesystem claim이 제공되지 않습니다. `@fluojs/platform-nodejs`는 Node, Express, Fastify deployment용 `createNodeFileSystemAssetSource(...)`를 소유하며 lexical 및 realpath 해석을 구성된 root에 제한하고 precompressed sibling을 선택할 수 있습니다. API 예제와 deployment configuration은 [HTTP 정적 자산](../packages/http/docs/guides/static-assets.ko.md)과 [runtime 진입점 문서](../packages/runtime/docs/reference/entry-points.ko.md)를 사용하세요.

## Node.js 지원

다음 릴리스 준비와 Node → 패키지 → import 순서는 [Node 이전 가이드](./getting-started/migrate-node24.ko.md)를 따릅니다. 공개 패키지 46개 중 13개는 `engines.node`를 선언하고 33개는 생략합니다. Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며 `.nvmrc`의 `26.10.0`은 발행이 아닌 개발용입니다. [stable lane](./contracts/release-governance.ko.md#release-metadata-contract)은 Node engine을 생략한 패키지까지 포함해 영향을 받는 Official 패키지 39개에 새 major와 이관 안내를 요구합니다. 0.x 5개는 minor, 네이티브 어댑터 2개는 문서 patch입니다. 공개는 maintainer가 수행하며 #3169는 출시까지 umbrella로 유지합니다.

Compiler/runtime floor, portable omission, migration은 [Node.js Support](./reference/node-support.ko.md)에서 확인합니다. 공통 Linux/arm64 manifest는 17개 task 정의를 유지하며 full PR은 25개 실행 task/28개 job, extended는 17개 실행 task/20개 job으로 확장됩니다. Job 수에는 `plan`, `host`, `Verify`가 포함되며 scoped PR 수량은 선택에 따라 달라집니다. CI에서 `plan`이 끝나면 `host`는 빌드 및 호환성 검사와 병렬로 실행할 수 있습니다. `Verify`는 `host`의 성공과 같은 검증 계획에 대한 Docker 통합 검사 증거를 모두 요구합니다.

Full PR은 고정 primary Node 24 전체 검증, exact `24.11.0` 및 고정 Node 26의 runtime별 package 4개 shard와 starter smoke task 1개를 포함하는 compatibility build, native/docs/packed gate, Babel 없는 exact `24.11.0` built-runtime 검증을 유지합니다. Scoped PR은 선택된 composite compatibility task를 유지하며 `react-product`가 tooling-domain 제품 capture를 소유합니다. 보조 버전의 전체 검증은 정기 및 exact-release-source `extended` profile에서 실행합니다. `pnpm verify:local`은 같은 PR profile을 실행하고 환경에 바인딩된 receipt를 기록하며 host-native v1 receipt로 대체할 수 없습니다. `tooling/ci/node-verification-workflow.test.ts`와 runner test는 topology, provenance, fail-closed 집계를 검증합니다. Node support classification과 집중 명령 `pnpm test:node-floor`는 지원 경계 검사이며 canonical 검증을 대신하지 않습니다.

`@fluojs/cqrs`는 패키지 자체의 지원 계약에 따라 Node.js `^24.11.0 || ^26.0.0`을 요구합니다. 이는 검증된 Node listener 지원 창으로 Node.js 24.11.0 미만, Node.js 25, 사전 릴리스 및 Node.js 27+는 제외됩니다. consumer 계약은 [`packages/cqrs/README.ko.md`](../packages/cqrs/README.ko.md) 및 [Package Surface](./reference/package-surface.ko.md)를 참조하세요.

## Next.js 호스팅

Canonical import는 [Next 공개 API와 migration 소유 문서](../packages/platform-nextjs/docs/guides/migration.ko.md#api-migration)에서 시작하세요.
Root의 `NextHttpApplicationAdapter.create(options)`와 `defineNextApplication`,
`/app-router`와 `/pages-router`의 lazy bridge, `/next-config`의 compiler로 나뉩니다.
Adapter method 별칭은 제거하지만 Next route export는 유지합니다.
공개 declaration/JavaScript 소유권은
`packages/platform-nextjs/src/head-routing-public-types.test.ts`, 실제 App/Pages
build/start/request는 package E2E가 검증합니다. Code fence의 import 검사는
`tooling/governance/nextjs-public-imports.mjs`와 해당 회귀 suite로 실행합니다.

[`@fluojs/platform-nextjs`](../packages/platform-nextjs/README.ko.md#설치)는
Node.js `^24.11.0 || ^26.0.0`의 Next.js 16.x App Router와 Pages Router에서
Fluo를 호스팅하며 패키지에 포함된 Turbopack 데코레이터 로더를 사용합니다.
현재 체크아웃에서 어댑터 2.0.0을 패킹하면 `@fluojs/runtime` peer는 `^3.1.3`입니다.
출시 예정인 어댑터 3.x에는 Runtime 4.x가 필요합니다. 두 peer 조건과 직접 의존성의
버전이 이미 맞는 경우가 아니라면 발행 후 어댑터와 Runtime, 직접 사용하는 Fluo
패키지를 함께 업그레이드하세요. 백엔드는 서버 번들마다 지연 부트스트랩하고 Next.js가 서버와 프로세스
수명주기를 소유합니다. Edge Runtime, webpack 통합, raw WebSocket upgrade는
지원하지 않습니다. [패키지 목록](./reference/package-surface.ko.md)과
[릴리스 배포 목록](./contracts/release-governance.ko.md#intended-publish-surface)에
이 어댑터가 포함됩니다.

[Next.js Options](../packages/platform-nextjs/docs/reference/options.ko.md#options)이
공개 어댑터 옵션 계약을 소유합니다. 생성자와 `NextHttpApplicationAdapter.create()`는
`headRouting`에 `undefined` 또는 `'explicit-or-get'`만, `rawBody`에
`undefined` 또는 원시 boolean만 허용합니다. 잘못된 값은 root에서 export하는
`InvalidNextAdapterOptionError`로 동기 실패합니다.

[Pages Router 본문 규칙](../packages/platform-nextjs/docs/guides/pages-router.ko.md#pages-router)은
본문을 허용하는 메서드에서 `Content-Length`와 `Transfer-Encoding`이 모두 없는
본문 부재를 `Content-Length: 0` 또는 종료 chunk만 있는 명시적 0바이트
스트림과 구분합니다.
본문은 필요할 때만 읽으며, 남은 업로드는 응답 완료 후에만 drain합니다.
소켓은 계속 Next.js가 소유합니다. 실제 HTTP 검증은
[`pages-bridge.test.ts`](../packages/platform-nextjs/src/pages-bridge.test.ts)를 참조하세요.

본문이 있는 `text/event-stream` 응답에서 Pages Router는 초기 이벤트나
heartbeat 없이 첫 SSE 프레임 전에 확정된 응답 헤더를 전송합니다.
[Pages Router 계약](../packages/platform-nextjs/docs/guides/pages-router.ko.md#pages-router)과
[네이티브 transport 회귀 테스트](../packages/platform-nextjs/src/pages-bridge.test.ts)를 참조하세요.

[Pages 응답 전달 계약](../packages/platform-nextjs/docs/guides/pages-router.ko.md#pages-router)은
Web 본문 취소와 원래 전달 오류 보존을 다룹니다.
[`pages-bridge.test.ts`](../packages/platform-nextjs/src/pages-bridge.test.ts)는
헤더 복사와 본문 쓰기 실패, 그리고 본문 취소까지 실패하는 경우를 검증합니다.

Opt-in `defineNextApplication({ key, load })`는 같은 JS global에서 key별
application Promise와 실패를 보존하며 HMR 교체나 자동 재시도를 하지 않습니다.
Process/worker/serverless 사이의 공유가 아니며 request/actor/session은 전역
cache에 넣지 않습니다. [`publicToken<T>`](../packages/core/docs/guides/tokens.ko.md)과
명시적 `useExisting`/module exports는 [DI provider 가이드](../packages/di/docs/guides/providers.ko.md)를
유지합니다. 공개 API는 [Next API 레퍼런스](../packages/platform-nextjs/docs/reference/api.ko.md)에서 확인하세요. 실행 근거는
`packages/platform-nextjs/src/application-accessor.test.ts`,
`packages/platform-nextjs/src/application-public-types.test.ts`,
`packages/platform-nextjs/e2e/next.test.mjs`입니다.

GET-only Fluo route에서 application wrapper 없이 Next auto-HEAD와 직접 HEAD를
지원하려면 [`headRouting: 'explicit-or-get'`](../packages/platform-nextjs/docs/reference/head.ko.md#head-routing)을
명시적으로 선택합니다.
[공통 HTTP 매칭 계약](./architecture/http-runtime.ko.md#opt-in-head-route-selection)은
HEAD method를 유지하며 handler가 반환한 404를 재시도하지 않습니다.
Opt-in HEAD는 활성 response stream을 취소한 뒤 dispatch lifecycle, iterator cleanup,
request-scope disposal을 기다립니다. Stream source는 cancellation에 협력하고
iterator `return()`을 완료해야 합니다.
검증 근거는 `packages/http/src/head-routing.test.ts`,
`packages/platform-nextjs/src/head-routing.test.ts`, packaged
`packages/platform-nextjs/e2e/next.test.mjs`에 있습니다.

Compiler scope와 SSR module path 보존의 opt-in 계약은
[Next.js Decorator compiler 연결](../packages/platform-nextjs/docs/guides/decorators.ko.md#decorator-compiler-연결)가
소유합니다. `withFluoNextBackend`의 `include`/`exclude`와
`preserveModulePaths`는 기존 기본 동작을 바꾸지 않습니다. 실행 근거는
[helper 회귀](../packages/platform-nextjs/src/next-config.test.ts)와
[실제 Next fixture](../packages/platform-nextjs/e2e/README.ko.md)에서 확인하세요.

## Bounded Body Parser Policy

Content-Type 변경 없는 text/custom 파싱은
[HTTP 정책과 adapter matrix](../packages/http/docs/reference/body-parser.ko.md#bounded-body-parser-policy) 및
[HTTP materialization 경계](./architecture/http-runtime.ko.md#body-parser-boundary)에서 시작하세요.
Runtime Web helper가 정책을 구현하고 Next와 Workers adapter가 노출합니다.
[Next 사용 안내](../packages/platform-nextjs/docs/reference/body-parser.ko.md#bounded-body-parsing)는 경로별
default 위임과 Request 재구성 제거를 설명합니다. 읽기와 byte limit은 여전히
middleware/guard보다 먼저이며 이후 앱의 JSON 해석보다 인증을 우선하려면 명시적으로
구성해야 합니다. 근거는 runtime, Next, Workers의 `body-parser.test.ts`
(runtime은 `web-body-parser.test.ts`), cold Next declaration 테스트, 실제 Next E2E입니다.

## 라이프사이클 및 multi-provider 순서

[라이프사이클 및 종료 보장](./architecture/lifecycle-and-shutdown.ko.md)은 application 및 testing module bootstrap hook의 SSOT입니다. 적격 singleton `multi: true` contribution은 별도 lifecycle instance로 남으며 singleton provider와 interleave해도 declared provider order로 실행됩니다. Framework integration은 owning DI container를 통해 각 contribution을 resolve하며 internal resolver registrar는 container-private으로 남습니다.

`Application.close()`는 direct application admission을 동기적으로 닫습니다. 이후 `Application.dispatch()`는 HTTP dispatcher 전에 reject되고, close 전에 admission된 dispatch는 dispatcher-owned drain semantics를 유지합니다. 이 admission gate는 close가 pending, failed, successful 상태인 모든 경우 terminal입니다.

## Identity

fluo는 TC39 표준 데코레이터, 명시적 의존성 경계, 메타데이터 없는 런타임 구성을 기반으로 하는 standard-first TypeScript 백엔드 프레임워크다. legacy 데코레이터 컴파일 모드를 거부하며, behavioral contract, 플랫폼 parity, 패키지 표면의 명확성을 핵심 설계 제약으로 둔다.

## Observability와 HTTP Discoverability

Structured HTTP access logging은 `@fluojs/http`의 `createAccessLogObserver(...)`에서 시작한다. Record는 immutable application-owned value이며 dispatcher가 설정한 request/correlation ID와 application-owned `AccessLogSink`를 사용한다. `clientIdentity`는 direct transport peer만 opt-in하고 forwarded identity는 명시적 `trustProxy` policy가 있을 때만 사용할 수 있다. Bun은 eligible native route를 등록하지만 handoff는 observer-compatible dispatcher fallback으로 보낸다.

## Migration Reference

NestJS 마이그레이션은 [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)에서 시작한다. i18n handoff는 `Accept-Language` 해석을 정규 `createAcceptLanguageLocalePolicyResolver(...)`로, custom resolver를 `HttpLocaleResolver`로 매핑하고, application-owned `Middleware` 하나를 `FluoFactory.create(AppModule, { middleware })`로 등록하며, 선택된 locale은 현재 `RequestContext`에만 저장한다. global locale fallback은 없다.

NestJS `app.enableShutdownHooks()`를 Node의 `SIGINT`/`SIGTERM` 종료로 이전하려면 `@fluojs/platform-nodejs`의 `createNodeShutdownSignalRegistration()`을 Factory의 `shutdownRegistration`으로 명시적으로 전달하세요. `FluoFactory.create(...)`는 Node signal을 암묵적으로 선택하지 않습니다. Bun은 자체 host callback을 사용하고, Cloudflare Workers 같은 host는 자체 shutdown event에서 `app.close(signal?)`를 호출합니다. Portable runtime에 Node process-signal wiring을 넣지 않습니다. Fluo lifecycle hook은 `adapter.close(signal?)`보다 먼저 완료되므로 listener close 또는 완료된 drain이 필요한 작업은 adapter나 host shutdown boundary에 둡니다.

Queue producer idempotency는 [Queue 발송 계약](../packages/queue/docs/reference/dispatch.ko.md)에 문서화되어 있다. 공개 Queue facade는 호출자 소유 `deduplicationKey`를 받고 이를 BullMQ에 유효한 job id로 결정적으로 매핑하므로, 콜론을 포함하거나 숫자만으로 이루어진 notification identity도 deduplicate할 수 있다.

NestJS HTTP pipeline migration에서 portable bootstrap `middleware`는 `handle(MiddlewareContext, next)`를 구현하며, Express `(req, res, next)` handler는 `ExpressHttpApplicationAdapter.create({ nativeMiddleware: [...] })`를 사용하는 Express adapter boundary에 둔다.

NestJS migration에서 `fluo migrate`는 `--platform express`를 명시하고 대응하는 `app.listen(...)`이 정확히 하나의 numeric literal port를 가질 때만 `NestFactory.create(AppModule)` bootstrap을 재작성한다. `--platform express` 없는 기본 호출과 그 밖의 지원하지 않는 모든 bootstrap form은 diagnostic과 함께 변경하지 않으며, 명시적으로 선택한 adapter-independent transform도 bootstrap을 변경하지 않는다.

Queue 중복 worker 마이그레이션 탐색은 [`packages/queue/docs/guides/nestjs-migration.ko.md`](../packages/queue/docs/guides/nestjs-migration.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에 나뉘어 있다. 각 job class와 실제 `jobName`은 singleton worker owner 하나만 가지며, 중복은 discovery 순서와 무관하게 BullMQ resource를 만들기 전 bootstrap을 실패시킨다. 마이그레이션하는 NestJS `@Process(...)` handler마다 별도 job class와 `jobName`을 부여하거나, handler를 worker 하나의 `handle(job)` 뒤로 통합한다.

NestJS metrics migration boundary는 [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)에 문서화되어 있으며, [NestJS parity map](./contracts/nestjs-parity-gaps.ko.md)은 구현된 metrics coverage와 migration boundary를 기록한다.

NestJS microservices migration boundary는 [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)에 문서화되어 있다. Public decorated handler를 compiled module에 명시적으로 등록하고 `MicroservicesModule.forRoot(...)`로 concrete adapter를 구성하며 `MICROSERVICE` lifecycle facade를 주입한다. 이 map은 Redis Pub/Sub event delivery와 Redis Streams request/reply를 구분하고, streaming handler에는 `protoPath`, `packageName`, `url`을 갖춘 `GrpcMicroserviceTransport`를 요구한다.

NestJS Mongoose 마이그레이션과 트랜잭션 의미론은 [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)과 [Transaction Context Contract](./architecture/transactions.ko.md)에 문서화되어 있다. 애플리케이션이 소유하는 마이그레이션은 connection을 만들고 그 connection에서 model을 compile한 뒤 `MongooseModule`에 등록한다. 지원되는 `MongooseConnection.model(...)` facade 작업은 기존 option을 버리지 않고 ambient session을 병합한다. `strictTransactions: false`의 fail-open은 connection에 `connection.transaction(...)`과 `startSession()`이 모두 없을 때만 가능하며 rollback 원자성이 없다. multi-connection service에서는 모호한 decorator 대상 해석에 의존하지 말고 `@Transaction((self) => self.analytics.conn)`처럼 명시적인 accessor를 사용한다.

NestJS OpenAPI migration map은 생성 문서의 세 가지 차이를 보존한다. fluo는 명시적으로 선언한 응답을 제외하고 `400`, `401`, `403`, `404`, `500` 응답과 `ErrorResponse`를 추가하며 legacy client에는 `defaultErrorResponsesPolicy: 'omit'`을 사용한다. 생성된 `operationId`가 legacy name과 달라 client가 이를 요구하면 `documentTransform`을 사용한다. `OpenApiModule.forRootAsync(...)`에서는 이미 등록한 route를 factory-returned path로 다시 구성할 수 없으므로 `documentPath`와 `uiPath`를 `inject`, `useFactory(...)`와 같은 바깥 registration object에 둔다.

NestJS Prisma migration map에서는 migrated flow에 rollback 원자성이 필요하면 `strictTransactions: true`를 설정해야 합니다. Interactive `$transaction(...)` client가 없으면 기본 fail-open 경로가 callback을 직접 실행합니다. `PrismaModule.forRootAsync(...)`는 `inject` / `useFactory` factory strategy만 지원하지만 top-level `name`, `global` option은 유지하므로, option을 resolve하기 전에 global module export 또는 bootstrap runtime provider를 통해 각 의존성을 노출하고 NestJS `imports`, `useClass`, `useExisting` configuration은 호환 field로 취급하지 말고 bootstrap에서 해석하세요.

## Hard Constraints

- NEVER use `experimentalDecorators`.
- NEVER use `emitDecoratorMetadata`.
- NEVER access `process.env` directly inside packages, use `@fluojs/config` at the application boundary.
- Platform packages MUST implement the repository policy seam named `PlatformAdapter`; current HTTP adapters satisfy it through `HttpApplicationAdapter` from `@fluojs/http`.
- All public exports MUST have TSDoc.
- Breaking changes in `1.0+` MUST trigger a major version bump.

## Contribution Quickstart

전체 contributor workflow는 [`CONTRIBUTING.ko.md`](../CONTRIBUTING.ko.md)를 읽고, PR을 준비할 때는 [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md)를 사용한다.

- Codex나 Claude 같은 도구로 만든 AI-assisted PR도 원래 컨텍스트를 보존한다면 환영한다.
- 논의가 필요한 문제에는 이슈를 권장하지만, 범위가 명확한 수정, 문서 업데이트, 작은 개선에는 이슈가 필수는 아니다. 이슈가 없다면 PR에 문제와 의도한 결과를 요약한다.
- PR은 `main`을 대상으로 하고, 가능하면 PR을 열거나 업데이트하기 전에 `pnpm verify`를 실행한다.
- `packages/*/src` 아래 public export 변경은 source TSDoc을 포함해야 하며 `pnpm lint`를 통해 `pnpm verify:public-export-tsdoc`를 통과해야 한다.
- 공개 `@fluojs/*` 패키지의 behavior, API surface, package contents, release metadata에 소비자에게 보이는 변경이 있으면 committed `.changeset/*.md` 파일이 필요하다. Docs-only, test-only, internal-only 변경에는 보통 필요하지 않다.
- Runtime behavior 또는 API 변경은 affected package README, governed docs, regression test를 [`docs/contracts/behavioral-contract-policy.ko.md`](./contracts/behavioral-contract-policy.ko.md)에 맞춰 함께 유지해야 한다.
- PlatformShell lifecycle exclusivity는 `@fluojs/testing/platform-shell-lifecycle-conformance`의 `PlatformShellLifecycleConformanceHarness.create(...)`로 검증하며, active lifecycle overlap 전체는 `PlatformLifecycleConflictError`로 reject되어야 한다.

## 릴리스 거버넌스 탐색

`pnpm changeset --empty`를 선택하기 전에 [릴리스 메타데이터 계약](./contracts/release-governance.ko.md#release-metadata-contract)을 확인합니다. 빈 선언은 배포되는 변경의 버전 선언을 대신하지 않습니다.

pnpm을 올릴 때는 [배포 입력](../tooling/governance/package-production-inputs.json)의 `workspace-build` 소비자를 확인합니다. `pnpm-lock.yaml`의 패키지 매니저 문서와 의존성 문서를 나누어 검토하세요. 로컬 부분 검증과 CI 고정 버전의 차이는 [기여 가이드](../CONTRIBUTING.ko.md)를 참고하세요.

`engines.node` 변경 시 비공개 `fluo` 루트와 비배포로 명시한 비공개 통합 앱에만 허용되는 단방향 전환 문자열을 위 계약에서 확인합니다. [회귀 검사](../.agents/skills/execute-lane/scripts/changeset-policy.test.mjs)에서 두 Git 리비전의 판정 조건을 확인할 수 있습니다. 공개 패키지와 명시적인 생산 입력이 여전히 우선합니다.

Changesets 소비, 생성된 패키지 version delta, Official Node.js 지원 변경, 소비자 runtime migration guidance는 [`docs/contracts/release-governance.ko.md`](./contracts/release-governance.ko.md)에서 시작한다. Release workflow는 stable lane gate와 Changesets action 전에 checkout된 `main` commit에서 `pnpm verify:release-readiness`를 실행한다. 준비 검사와 확장 검증은 병렬로 실행하며, 두 검사가 모두 통과하고 같은 실행의 빌드를 검증해야 배포할 수 있다. Stable lane gate는 `tooling/release/verify-changeset-release-lane.mjs`이며, Changesets가 pending metadata를 소비한 뒤의 생성 결과를 허용하고 Official 패키지가 Node.js 지원을 제거하면 `Migration:` guidance 또는 구조화된 upgrade guide를 요구한다.

배포 입력과 비배포 판정은 [Production Input Declarations](./contracts/release-governance.ko.md#production-input-declarations)가 소유한다. 중앙 선언은 `tooling/governance/package-production-inputs.json`, 공유 검증과 타입은 `package-production-inputs.mjs` / `.d.mts`다. package/build 소유자는 reader·동적 검색·전이 입력의 완전성을 검토하고 명령·producer/config 변경 시 freshness 근거를 유지한다. 선언된 생산 입력과 packed payload는 테스트·fixture 이름이나 비배포 규칙보다 우선하며, 없는 old-base 선언이나 stale 근거로 면제하지 않는다. `node tooling/governance/package-production-inputs.mjs`와 기존 `pnpm verify:platform-consistency-governance`가 검증하며, 실제 근거는 `tooling/governance/package-production-inputs.test.ts`, `tooling/governance/verify-platform-consistency-governance.test.ts`, `.agents/skills/execute-lane/scripts/guard.test.mjs`다. 내부 선언 도입 자체에 public package bump는 필요하지 않다.

## Package Families

NestJS codemod import-safety discoverability는 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), `packages/cli/src/transforms/nestjs-migrate.ts`, 해당 regression test에 나뉘어 있습니다. Migration이 `Module` 같은 runtime decorator를 기존 type-only target import로 옮길 때 기존 type specifier를 보존하면서 runtime clause를 출력합니다(예: `import { type Existing, Module } from '@fluojs/core'`). Codemod는 NestJS runtime import가 전혀 남지 않는다고 주장하지 않고 `Optional` 같은 변환되지 않은 NestJS value binding을 수동 검토용으로 유지합니다.

| Family | Purpose | Representative packages |
| --- | --- | --- |
| Core | 데코레이터, DI, 설정, i18n, 런타임 오케스트레이션 | `@fluojs/core`, `@fluojs/di`, `@fluojs/config`, `@fluojs/i18n`, `@fluojs/runtime` |
| HTTP | 요청 실행, 공개 API 표면, 안전한 structured access logging | `@fluojs/http`, `@fluojs/graphql`, `@fluojs/validation`, `@fluojs/serialization`, `@fluojs/openapi` |
| Auth | 인증과 인가 | `@fluojs/jwt`, `@fluojs/passport` |
| Platform | 런타임 어댑터 | `@fluojs/platform-fastify`, `@fluojs/platform-nodejs`, `@fluojs/platform-express`, `@fluojs/platform-bun`, `@fluojs/platform-cloudflare-workers` |
| Realtime | 양방향 전송 | `@fluojs/websockets`, `@fluojs/socket.io` |
| Persistence | 데이터베이스와 캐시 통합 | `@fluojs/prisma`, `@fluojs/drizzle`, `@fluojs/mongoose`, `@fluojs/redis`, `@fluojs/cache-manager` |
| Patterns | 메시징과 오케스트레이션 패턴 | `@fluojs/microservices`, `@fluojs/cqrs`, `@fluojs/event-bus`, `@fluojs/cron`, `@fluojs/queue`, `@fluojs/notifications`, `@fluojs/email`, `@fluojs/slack`, `@fluojs/discord` |
| Operations | 헬스, 메트릭, 스로틀링 | `@fluojs/metrics`, `@fluojs/terminus`, `@fluojs/throttler` |
| UI | React 통합 | `@fluojs/react` |
| Tooling | CLI, 진단 도구, Vite 빌드 통합 | `@fluojs/cli`, `@fluojs/studio`, `@fluojs/testing`, `@fluojs/vite` |

Redis 등록 ownership은 [`packages/redis/docs/concepts/lifecycle.ko.md`](../packages/redis/docs/concepts/lifecycle.ko.md)에 정의되어 있습니다. bootstrap은 client를 만들기 전에 중복된 이름 없는 기본 등록 또는 trim한 이름이 같은 등록을 거부하므로, 추가 `RedisModule.forRoot(...)` 등록마다 서로 다른 `name`이 필요합니다.

중복 사본 공유 symbol의 discoverability는 [Runtime](../packages/runtime/docs/concepts/lifecycle.ko.md), [Redis](../packages/redis/docs/concepts/lifecycle.ko.md), [Queue](../packages/queue/docs/guides/registration.ko.md), [Config](../packages/config/docs/concepts/reload.ko.md), [HTTP](../packages/http/docs/reference/api.ko.md), [WebSocket](../packages/websockets/docs/guides/gateways.ko.md), [React](../packages/react/docs/guides/client-navigation.ko.md) 패키지 문서가 소유합니다. 호환되는 same-realm 사본은 framework-owned public/integration token, metadata, registration marker만 공유하며 application/container/name/scope ownership, private per-registration state, service constructor-token 정책은 바뀌지 않습니다. React의 compatible-copy client context identity는 navigation store를 공유하지 않고 SSR diagnostic marker는 request-local이며 one-shot입니다.

JWT refresh-policy discoverability는 [`packages/jwt/docs/guides/refresh.ko.md`](../packages/jwt/docs/guides/refresh.ko.md)와 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에 나뉜다. `RefreshTokenOptions.algorithms`는 refresh-token 서명과 검증에만 사용되는 선택적 HMAC 전용 allowlist다. 기존 derivation을 유지하려면 설정하지 않고, HMAC refresh token을 구성하기 위해 좁은 비대칭 access-token policy를 넓히지 않는다.

Fastify 네이티브 확장 마이그레이션은 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)와 [`packages/platform-fastify/docs/guides/native.ko.md`](../packages/platform-fastify/docs/guides/native.ko.md)에 문서화되어 있다. 기본적으로 이식 가능한 fluo middleware를 사용하고, fluo가 internal registration을 소유하기 전에 유지해야 하는 Fastify 전용 plugin, hook 또는 instance customisation에만 한 번 실행되는 `configureFastify` construction hook을 사용한다.

CQRS dispatch context discoverability는 [`@fluojs/cqrs` 문서](../packages/cqrs/docs/README.ko.md), [`docs/architecture/cqrs.ko.md`](./architecture/cqrs.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [NestJS migration map](./getting-started/migrate-from-nestjs.ko.md)로 나뉜다. `CqrsModule.forRoot(...)`가 정식 모듈 등록 경로이고 decorated handler와 saga는 업무 module `providers`에 직접 등록하며, 호출자는 레거시 심볼 토큰 대신 `CommandBusLifecycleService`, `QueryBusLifecycleService`, `CqrsEventBusService`를 직접 주입하고, `CqrsDispatchContext`는 신뢰하는 topology, continuation, shutdown-drain state를 비공개로 유지하는 opaque, frozen fieldless runtime-agnostic pass-through 값이며, event handler와 saga fan-out identity는 singleton provider token을 따르고 low-level provider assembly helper는 내부 구현에 머문다. Saga execution은 singleton provider token마다 하나의 owner를 가지며, 활성 token의 다른 route로 향하는 context-preserving nested publication은 deadlock-safe FIFO continuation이 되고, 이미 활성 상태인 provider-token/event route로 다시 진입하면 `SagaTopologyError`가 발생한다. CQRS local handler는 saga와 위임 `@fluojs/event-bus` 발행보다 먼저 완료되고, `publishAll(...)`은 각 event마다 이 전체 pipeline을 기다린다. Migration map의 CQRS checklist는 class-based saga rewrite, opaque context propagation, 격리된 event clone, bounded shutdown drain을 다룬다.

Core request-pipeline metadata seam discoverability는 [`packages/core/docs/guides/metadata.ko.md`](../packages/core/docs/guides/metadata.ko.md)와 [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)로 나뉜다. `@fluojs/core/request-pipeline`은 `@fluojs/validation`, `@fluojs/serialization`, `@fluojs/openapi` 같은 first-party request-pipeline 패키지가 `@fluojs/core/internal`을 직접 import하지 않고 DTO validation, binding, 표준 데코레이터 metadata bag 접근을 공유하기 위한 문서화된 package-integration seam이다. 애플리케이션 코드는 package-integration 계약이 명시적으로 적용되는 경우가 아니라면 계속 root `@fluojs/core` 데코레이터와 공개 helper를 사용해야 한다.

Core DI 및 NestJS migration discoverability는 [`@fluojs/core` 문서](../packages/core/docs/README.ko.md), [`packages/di/README.ko.md`](../packages/di/README.ko.md) → [DI 마이그레이션 가이드](../packages/di/docs/guides/nestjs-migration.ko.md), [`packages/runtime/docs/guides/modules.ko.md`](../packages/runtime/docs/guides/modules.ko.md), [`docs/architecture/di-and-modules.ko.md`](./architecture/di-and-modules.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)로 나뉜다. `@Inject(...)`는 속성 또는 매개변수 데코레이터가 아니라 생성자 토큰을 매개변수 순서대로 선언하는 클래스 데코레이터다. Provider는 명시적으로 등록하므로 `@Injectable()`에 대응하는 fluo 기능은 없다. `@Scope('request')`와 `@Scope('transient')`는 Provider lifecycle을 정의하며, request-scoped resolution에는 `createRequestScope()`가 필요하고 captive singleton dependency는 `ScopeMismatchError`로 거부된다. `@Optional()`은 class-level `@Inject(...)` 또는 Provider `inject` 목록의 `Optional.create(TOKEN)`으로 옮기며, 없는 Provider는 `undefined`로 해석한다. Module Graph compilation은 순환 Module import를 거부하므로 shared Provider를 별도 Module 또는 package로 추출해야 하며, `ForwardRef.create(...)`는 class-level `@Inject(...)` 또는 Provider `inject` 내부에서 하나의 dependency Token lookup만 늦출 뿐 Module cycle이나 실제 constructor cycle을 해소하지 않는다. 또한 `context.metadata`를 읽는 사용자 정의 표준 데코레이터는 static import가 bootstrap module body보다 먼저 평가되므로, preload entrypoint에서 `ensureMetadataSymbol()`을 실행한 뒤 decorated application graph를 dynamic import해야 한다.

Runtime lifecycle 및 NestJS migration discoverability는 [`packages/core/docs/concepts/lifecycle.ko.md`](../packages/core/docs/concepts/lifecycle.ko.md), [`packages/runtime/docs/guides/lifecycle-migration.ko.md`](../packages/runtime/docs/guides/lifecycle-migration.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [`docs/architecture/lifecycle-and-shutdown.ko.md`](./architecture/lifecycle-and-shutdown.ko.md)로 나뉜다. 다섯 hook 타입 선언 (`OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`, `LifecycleHooks`)은 `@fluojs/core`가 소유하므로 새 코드는 core에서 import한다. `@fluojs/runtime`은 기존 type import를 호환 재수출하며 hook 실행을 소유한다. 공개된 네 hook 계약은 startup에서 `onModuleInit()` 다음 `onApplicationBootstrap()`을 실행하고, shutdown에서 lifecycle instance 역순으로 `onModuleDestroy()` 다음 `onApplicationShutdown(signal?)`을 실행한다. NestJS `beforeApplicationShutdown`은 지원하지 않으며 준비 작업은 문서화된 두 shutdown phase 중 하나로 옮겨야 한다. Fluo는 compatibility shim, alias, fallback 또는 추가 runtime hook을 제공하지 않는다.

Validation package-surface discoverability는 [`@fluojs/validation` 문서](../packages/validation/docs/README.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [`docs/contracts/nestjs-parity-gaps.ko.md`](./contracts/nestjs-parity-gaps.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)로 나뉜다. `@fluojs/validation`은 표준 데코레이터 기반 입력 검증, DTO 실체화, 호출자 속성을 대체하지 않고 plain nested 값을 임시로 실체화할 수 있는 validation-only check, mapped DTO helper, 그리고 `@fluojs/validation/mapped-types` helper subpath를 담당한다. `@ValidateNested(...)`는 `each: true` 없이 array, `Set`, `Map` member를 재귀적으로 검증하고 실체화한다. NestJS `@ValidateNested()`와 class-transformer `@Type(() => ChildDto)` 조합은 명시적인 fluo `@ValidateNested(() => ChildDto)`로 바꿔야 하며, fluo는 class-transformer 또는 reflected design metadata를 소비하지 않는다. 일반 field validator는 `null`과 `undefined`를 건너뛰고, `@IsDefined()`가 필수 여부를 담당하며, plain 객체 materialization은 안전한 own enumerable 추가 속성을 기본적으로 유지하고 `{ undeclaredProperties: 'reject' }`로 명시적인 재귀 거부를 지원하며, class-validator 스타일 `groups` / `always` 실행은 지원하지 않는다. 이는 NestJS `ValidationPipe`와 일대일로 호환되는 동작이 아니라 fluo 고유 계약이다. Mapped DTO helper는 `@fluojs/validation` 또는 mapped-types subpath에서 가져온다. Subset 및 partial helper는 class-level validator를 복사하지 않고 field-level metadata를 보존하는 반면, `IntersectionType`은 모든 input DTO의 class-level rule을 보존한다. 릴리스 안정성은 이러한 migration behavior 격차와 별개입니다. 공개 `1.0+` 패키지는 Official이고 breaking change에는 major version bump가 필요하며, `@fluojs/validation`은 이 Official tier 안정성 계약을 따릅니다. Parity map에서는 더 넓은 생태계 성숙도를 별도 격차로 유지합니다.
OpenAPI package-surface discoverability는 [`@fluojs/openapi` 문서](../packages/openapi/docs/README.ko.md), [`docs/architecture/openapi.ko.md`](./architecture/openapi.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [`docs/contracts/nestjs-parity-gaps.ko.md`](./contracts/nestjs-parity-gaps.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)로 나뉜다. `@fluojs/openapi`는 descriptor-driven OpenAPI 3.1.0 문서 생성, `OpenApiModule.forRoot(...)` 또는 `forRootAsync(...)`를 통한 명시적 `sources`/`descriptors` 등록, discovered source 뒤에 explicit descriptor를 합성하는 later-descriptor operation 우선순위, 기본값을 보존하며 여러 document instance의 정규화된 HTTP collision을 fail-fast 처리하는 설정 가능한 `documentPath`/`uiPath` runtime route, 설정 가능한 `swaggerUiAssets`를 갖춘 `ui: true` opt-in Swagger UI 제공, 추론된 path/query/header/cookie/body 문서를 대체하는 request decorator override, handler return shape 추론 대신 명시적인 response content metadata, legacy `nullable` 및 boolean exclusive bound를 거부하고 OpenAPI 3.1 null union과 finite numeric bound를 요구하는 동작, 기본 error response policy 처리, 그리고 문서가 제공 및 정규화되기 전의 `documentTransform` hook을 담당한다. 이 패키지는 package-wide `engines.node` 제약 없이 Node.js `^24.11.0 || ^26.0.0`을 지원하며 portable `@fluojs/runtime`에는 package-wide Node engine이 없다.

GraphQL package-surface discoverability는 [`@fluojs/graphql` 문서](../packages/graphql/docs/README.ko.md), [`integration-apps/graphql/README.ko.md`](../integration-apps/graphql/README.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)로 나뉜다. `@fluojs/graphql`은 모든 decorated root 또는 object-field resolver class가 compiled module의 provider로 등록된 뒤에만 이를 discovery한다. 선택적 `GraphqlModule.forRoot({ resolvers })` list는 이 discovery에 allowlist filter로 적용되며, 생략하거나 빈 list를 전달하면 등록된 candidate를 모두 허용한다. `OperationScopedDataLoader.create(batch, options)`는 canonical operation 범위 loader accessor 경로이며, package는 `createDataLoader`를 export하거나 upstream `DataLoader` constructor를 재export하지 않는다. `GraphqlModule.forRootAsync({ inject, useFactory })`는 GraphQL lifecycle이 시작되기 전에 application context마다 GraphQL option을 한 번 해석하고, 명시적인 `inject` token과 `useFactory`만 지원하며, NestJS 스타일의 `imports`, `useClass`, `useExisting`, 암시적 discovery는 거부한다. 제한된 code-first resolver surface에는 두 category가 있다. Root operation은 `@Query`, `@Mutation`, `@Subscription`을 사용하고, object field resolver는 `@Resolver('TypeName')`과 `@FieldResolver(...)`로 연결하며, decorator field name은 문자열 shorthand 대신 `{ fieldName }` option object를 사용한다. 표준 데코레이터에는 parameter decorator가 없으므로 TC39 표준 `@Args(...)`, `@Parent(...)`, `@Context(...)` method decorator가 explicit positional argument를 바인딩한다. Field target은 code-first root output에서 도달 가능해야 하고 중복 `TypeName.fieldName` 등록은 실패하며, field argument DTO binding은 `@FieldResolver({ input: InputDto, argTypes? })`와 `@Args(index?)`로 지원한다. `input`과 `@Args()`는 서로 필요하고 binding index는 고유해야 하며 이 binding은 root operation에서 유효하지 않다. Schema-first field-resolver attachment는 계속 지원하지 않는다. `@Subscription({ topics })` 계약도 제공하지 않는다. TypeScript 반환 타입은 GraphQL schema를 정의하지 않는다. Operation output type을 생략하면 GraphQL `String`을 사용하고, object 결과에는 `outputType`, array에는 `outputType: listOf(ItemType)`이 필요하다. Package는 자체적으로 검증한 지원 계약으로 Node.js `^24.11.0 || ^26.0.0`을 선언한다. Portable `@fluojs/runtime`과 `@fluojs/config`에는 package-wide `engines.node`가 없으며 config의 Node 전용 env-file 및 watch 기능은 실행 시점에 보호된다. HTTP와 SSE는 이 지원 runtime 경계 안에서 Web-standard HTTP seam을 사용하며, 선택적 WebSocket subscription에는 upgrade listener를 제공하는 server-backed Node HTTP/S adapter도 필요하다. Dependency metadata 정렬과 native runtime 검증이 없는 Bun, Deno, Cloudflare Workers는 지원되는 GraphQL package runtime이 아니다.

React package discoverability는 [`@fluojs/react` 문서](../packages/react/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [`docs/contracts/release-governance.ko.md`](./contracts/release-governance.ko.md), `integration-apps/react-stable-ssr/README.ko.md`, `integration-apps/react-vite-ssr/README.ko.md`로 나뉜다. Runtime-neutral root는 `ReactServerEntry`, `createReactServerEntry(...)`, `renderReactResponse(...)`를 노출하고, lazy `react-dom/server` `renderToReadableStream(...)`을 통해 stream하며, 명시적인 `bootstrapScripts`, `bootstrapModules`, trusted `bootstrapScriptContent`, `assetMap` hydration metadata를 받는다. `@fluojs/react/vite`는 이미 로드한 Vite manifest를 파싱하고, `@fluojs/react/client`는 request-scoped route snapshot을 사용하는 progressive real-anchor full-document navigation을 제공한다. 명시적으로 불안정한 `@fluojs/react/experimental/rsc` subpath는 root와 stable client에서 분리되고, React, React DOM, 선택한 Flight renderer를 정확히 `19.2.6`으로 고정하며, Web Streams/build capability를 검증하고, `createReactRscManifest(...)`로 client-reference 및 server-to-client module map을 snapshot하고, `createReactFlightResponse(...)`로 application-encoded Flight payload를 반환하며, `createReactServerFunctionRegistry(...)`와 `createReactServerFunctionClient(...)`로 signed Server Function reference 및 bounded JSON action transport를 prototype한다. Flight와 action은 모두 일반 fluo HTTP dispatch를 사용한다. Server Functions에는 explicit POST endpoint, exact origin allowlist, non-simple request marker, application-owned Web Crypto와 32 byte 이상의 secret, serialization/body/result limit, action 또는 guard authorization이 필요하다. 자동 Vite manifest discovery, 임의 inline serialization, 자동 `"use server"` transform/export discovery, built-in renderer/build plugin, file route, client route grammar, SPA document swapping, 일반 client data cache, automatic prefetch, Next.js/TanStack/Angular router compatibility는 제공하지 않는다. 명시적 public-only prefetch와 HTTP-approved soft navigation은 [navigation 계약](./contracts/react-navigation-payload.ko.md)을 따른다.

React page catalog 및 route diagnostics discoverability는 [`@fluojs/react` 문서](../packages/react/docs/README.ko.md), [`packages/runtime/docs/concepts/lifecycle.ko.md`](../packages/runtime/docs/concepts/lifecycle.ko.md), [`@fluojs/cli` 문서](../packages/cli/docs/README.ko.md), [`packages/studio/docs/guides/reports.ko.md`](../packages/studio/docs/guides/reports.ko.md), [`docs/contracts/testing-guide.ko.md`](./contracts/testing-guide.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/toolchain-contract-matrix.ko.md`](./reference/toolchain-contract-matrix.ko.md)로 나뉜다. `@Path(...)`는 runtime-neutral `react-page` marker를 기록하고, runtime은 authoritative compiled `HandlerDescriptor` 값을 immutable route inspection entry로 투영하며, `createReactPageCatalog(...)`는 HTTP matching, conflict detection, dispatch에 참여하지 않고 marker가 있는 React page만 노출한다. Stable `@fluojs/react/typegen` subpath와 기존 CLI는 이 catalog와 하나의 frozen compiler graph로 path/query wire helper, module props, native form contract를 생성한다. Unversioned 및 provenance-backed URI href를 지원하고 header/media/custom 또는 version provenance 누락은 실패한다. 실제 tsconfig/options, type-only `HttpWire`, limited JSON, generated registry와 공통 initial/soft decoder는 [end-to-end 타입 owner](./contracts/react-end-to-end-types.ko.md)와 [이주](./getting-started/migrate-react-typegen.ko.md)를 따른다. `useForm`은 generated fields/decodeSaved를 소비하며 generated GET decoder는 제공하지 않는다. `fluo typegen --check`는 stable status code를 가진 exact non-mutating CI comparison을 제공하고 bounded `--watch` generation은 coalesced module-directory 및 compiler-graph dependency/config change를 serialize하며 마지막 valid atomic artifact를 보존한다. Artifact version 2 freshness에는 type-only/config/compiler input이 포함되며 일반 typecheck/build는 기존 `--check`를 먼저 실행하고 잘못된 output을 조용히 재생성하지 않는다. Canonical consumer testing loop는 React-specific testing runtime을 추가하지 않고 render-policy unit, real `Test.createApp(...)` dispatch, generated-route compile fixture, hydration mismatch reporting, JavaScript-disabled native form coverage를 결합한다. Adapterless `fluo inspect`는 같은 compiled route를 직렬화하고, Studio는 live/static artifact 양쪽에서 `kind`와 parameter name만 담는 `params` field를 검증하고 표시하며 legacy entry는 일반 HTTP diagnostics로 기본 처리한다.

Serialization response-ownership discoverability는 [`@fluojs/serialization` 문서](../packages/serialization/docs/README.ko.md), [`packages/runtime/docs/guides/http-features.ko.md`](../packages/runtime/docs/guides/http-features.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), package-local `packages/serialization/src/serializer-interceptor.test.ts` unit coverage, 그리고 `packages/runtime/src/application.test.ts`의 runtime request-pipeline coverage로 나뉜다. `@fluojs/serialization`은 decorator-aware response serialization, `excludeExtraneous` 같은 class-level `Expose(...)` option을 표현하는 `ExposeClassOptions`, `TransformFunction`, `serialize(value)`, HTTP `SerializerInterceptor` response-boundary 통합을 담당한다. Runtime은 commit되지 않은 framework-managed 결과를 소유하므로 success response를 쓰기 전에 `SerializerInterceptor`가 이를 shaping할 수 있다. Handler 또는 runtime response helper가 `RequestContext.response`를 commit한 뒤에는 `SerializerInterceptor`가 serialization을 우회하고 `next.handle()`에서 받은 값을 그대로 반환한다. 다른 interceptor는 chain 결과를 계속 변환할 수 있다. 이와 별개로 dispatcher는 commit된 response를 확인하고 두 번째 success-response write를 건너뛴다. Request-facing interceptor behavior는 serialization-to-testing workspace dependency edge를 추가하지 않고 `FluoFactory.create(...)`과 `app.dispatch(...)`를 쓰는 runtime request pipeline에서 계속 검증해야 한다.

정식 패키지 및 런타임 범위는 [`docs/reference/package-surface.md`](./reference/package-surface.md)에 있으며, `@fluojs/core`에만 의존하고 Node.js engine floor가 없으며 `I18nModule.forRoot(...)`로 `I18nService`를 기본 global provider로 등록하되 `global: false`를 module-local opt-out으로 제공하는 fluo-native `@fluojs/i18n` root package boundary, plural/select localization을 위한 `@fluojs/i18n/icu` ICU MessageFormat subpath, `@fluojs/i18n/http` HTTP locale helper 및 opt-in `Accept-Language` policy helper, opt-in non-HTTP locale resolution과 header policy helper를 위한 `@fluojs/i18n/adapters` subpath, `@fluojs/i18n/validation` validation localization, opt-in remote cache wrapper를 포함한 `@fluojs/i18n/loaders/fs` 및 `@fluojs/i18n/loaders/remote` catalog loader, `@fluojs/i18n/typegen` catalog key 및 typed translation helper declaration generation 같은 core 추가 항목, portable `@fluojs/runtime` root와 `@fluojs/runtime/web`, Node-owned `@fluojs/platform-nodejs` root 및 internal seam, runtime-neutral `@fluojs/runtime/internal*` package-integration seam 경계, `@fluojs/serialization`의 decorator-aware response serialization, output DTO shaping, HTTP `SerializerInterceptor` response-boundary 통합 같은 request-pipeline 책임, TCP, Redis Pub/Sub, Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC를 지원하는 `@fluojs/microservices` messaging 책임, bootstrap-time handler discovery를 갖춘 `@fluojs/cqrs` command/query bus, saga orchestration 및 event-bus delegation, optional Redis Pub/Sub transport, inherited event channel fan-out, bounded publish cancellation/timeout, local publish와 inbound transport callback 모두에 대한 shutdown drain semantic을 갖춘 `@fluojs/event-bus` in-process domain event fan-out, `@fluojs/mongoose`의 ALS/session transaction 책임 같은 persistence 책임도 포함한다. 작업 기반 패키지 발견성은 [`docs/reference/package-chooser.md`](./reference/package-chooser.md)에 있으며, `@fluojs/i18n`과 그 ICU, HTTP locale policy, adapters header policy, validation, loader/cache, typegen subpath를 위한 localization/i18n 선택 guidance, `@fluojs/serialization`을 위한 response serialization 및 output DTO shaping 선택 guidance, `@fluojs/event-bus/redis` 및 `@fluojs/redis`를 함께 쓰는 optional cross-process `@fluojs/event-bus` fan-out 선택 guidance, `@fluojs/terminus`, Node memory/disk indicator용 `@fluojs/terminus/node` subpath, Redis indicator용 `@fluojs/terminus/redis` subpath, `execution.indicatorTimeoutMs` slow-indicator timeout guardrail을 위한 operations guidance도 포함한다. NestJS i18n, i18next, next-intl, request/validation convenience glue에 대한 ecosystem bridge compatibility decision은 [`docs/reference/i18n-ecosystem-bridges.ko.md`](./reference/i18n-ecosystem-bridges.ko.md)에 있다.

NestJS i18n migration discoverability는 [`@fluojs/i18n` 문서](../packages/i18n/docs/README.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [`docs/reference/i18n-ecosystem-bridges.ko.md`](./reference/i18n-ecosystem-bridges.ko.md)로 나뉜다. NestJS runtime bridge를 추가하거나 framework-agnostic root contract를 바꾸지 않고, 비동기 catalog 또는 configuration loading을 application-owned bootstrap boundary에서 완료한 뒤 동기 `I18nModule.forRoot(...)` registration을 수행한다. Standalone service 및 catalog loader 인스턴스는 정규 정적 create 메서드(`I18nService.create(...)`, `IcuI18nService.create(...)`, `FileSystemI18nLoader.create(...)`, `RemoteI18nLoader.create(...)`, `CachedRemoteI18nLoader.create(...)`)로 구성하며 생성자는 DI를 위해 public으로 유지된다. Migration guide의 namespace-preserving catalog aggregation과 명시적 fallback conversion을 사용한다. Application-owned request boundary에서는 정규 `createAcceptLanguageLocalePolicyResolver(...)`로 `Accept-Language` 헤더 정책을 처리하며 ordered `resolveHttpLocale(...)` resolver chain을 실행하고, `getHttpLocale(...)`로 해당 `RequestContext`의 선택된 locale을 읽어 translation 또는 `localizeDtoValidationError(...)`에 명시적으로 전달한다. Validation helper는 transport-agnostic 상태를 유지하며 request 또는 global locale state를 암묵적으로 읽지 않는다.

Microservices discoverability는 [`@fluojs/microservices` 문서](../packages/microservices/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), root/subpath export 테스트, transport regression suite로 나뉜다. 애플리케이션 등록은 `MicroservicesModule.forRoot(...)`에 남고, `MICROSERVICE`는 raw transport instance가 아니라 programmatic `Microservice` facade를 노출한다. `send()`는 상관관계가 유지된 원격 응답에서 settle하고, `emit()`은 원격 handler 완료가 아니라 outbound transport publication이 완료될 때 settle한다. Kafka와 RabbitMQ는 별도로 handler 실행과 response publication이 끝날 때까지 inbound consumer callback을 pending 상태로 유지한다. `Microservice.close(signal?: string)`은 shutdown signal을 `MicroserviceLifecycleService.close(signal)`로 전달하지만, 설정된 transport는 signal-aware shutdown을 문서화하지 않는 한 `close(): Promise<void>`를 유지하며, caller-owned NATS, Kafka, RabbitMQ collaborator는 facade shutdown 뒤 애플리케이션이 close 또는 drain해야 한다. Transport-specific subpath는 TCP, Redis Pub/Sub, Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC를 노출한다. 각 transport class와 option은 전용 subpath에서만 import하고 `create(...)` factory를 canonical construction path로 사용한다. Root barrel은 registration, lifecycle, decorator, status, shared type만 export한다. Root TCP import는 listen 또는 outbound socket construction 경로 전까지 `node:net`을 lazy하게 유지하고, request/reply 및 event payload는 handler dispatch 전에 clone되며, TCP `port: 0`은 outbound 호출을 OS가 할당한 listener port로 라우팅한다. Internally-created gRPC server는 transport가 shutdown하고, supplied gRPC server는 caller-owned로 유지되는 반면 cached outbound client는 shutdown과 status diagnostics에서 framework-owned로 유지되며, internally-created MQTT client는 listen setup 실패 또는 실패한 in-flight listen을 close가 unwinding하는 경로에서 닫히고, 직접 `@fluojs/core/internal` import는 애플리케이션-facing surface가 아니라 metadata/clone helper를 위한 first-party package-integration seam으로 취급한다.

Microservices transport safety guidance는 [`packages/microservices/docs/reference/transports.ko.md`](../packages/microservices/docs/reference/transports.ko.md), [`docs/architecture/lifecycle-and-shutdown.ko.md`](./architecture/lifecycle-and-shutdown.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에 동일하게 반영된다. Facade ingress evidence는 `packages/runtime/src/microservice-application.lifecycle.test.ts`, `packages/microservices/src/lifecycle-regression.test.ts`, `packages/microservices/src/stream-shutdown-regression.test.ts`에 있고, transport evidence는 `nats-transport.cleanup.test.ts`, `nats-transport.request-callback.test.ts`, `tcp-transport.test.ts`, `tcp-transport.utf8-framing.test.ts`, `grpc-transport.test.ts`에 남는다. `close()` 시작은 `listen()`이 pending 상태여도 새 `send()`, `emit()`, `serverStream()`, `clientStream()`, `bidiStream()` 호출을 transport handoff 전에 거부하는 terminal facade gate를 설정하며, runtime shell은 terminal gate를 `send()`와 `emit()`에 적용한다. Transport는 자체 shutdown guard를 유지한다. NATS는 소유한 모든 subscription cleanup을 시도하고, 여러 실패를 aggregate하며, 실패한 subscription만 listen을 다시 시작하기 전 재시도를 위해 유지한다. NATS request subscription callback boundary는 malformed frame, response encoding 실패, 예외를 던지는 `respond()` callback을 격리하고 raw console fallback 없이 설정된 transport logger로 보고하며 caller-owned NATS client를 열린 상태로 유지한다. TCP는 불완전한 newline-delimited frame을 완성된 각 프레임을 UTF-8로 한 번 디코딩할 수 있을 때까지 byte 상태로 유지하고, frame을 1 MiB로 제한하며, `port: 0` outbound 작업을 OS가 할당한 listener로 라우팅하고, 동시에 또는 반복해서 호출된 `close()`가 첫 shutdown promise를 공유해 listener와 socket teardown을 한 번만 수행한다. gRPC는 unary call이 settle한 뒤, streaming call이 reader iteration 시작 전이라도 end/error로 끝난 뒤, 또는 reader가 early return한 뒤 각 `AbortSignal` abort listener를 제거하며, terminal 경로가 겹쳐도 cleanup은 한 번만 수행한다.

`@MessagePattern`과 `@EventPattern`은 NestJS provider metadata, `reflect-metadata`, `experimentalDecorators`, `emitDecoratorMetadata` 없이 TC39 표준 method-decorator context를 사용하고, 소유 class는 compiled module의 `providers` 또는 `controllers`에 명시적으로 등록해야 하며, discovery는 private 또는 static target이 아닌 decorated public instance method를 호출한다.

Event-bus package-surface discoverability는 [`@fluojs/event-bus` 문서](../packages/event-bus/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)로 나뉜다. `EventBusModule.forRoot({ global? })`는 event-bus provider를 기본적으로 global로 노출하고 `global: false`를 module-local opt-out으로 제공하며, optional `@fluojs/event-bus/redis` 서브패스는 Redis Pub/Sub fan-out을 담당하고 애플리케이션이 `ioredis` peer를 설치하도록 요구하며, caller는 transport 전용 `publishClient`와 `subscribeClient`를 서로 다른 instance로 제공하고 transport teardown 후에도 소유한다. 직접 선언한 `static eventKey` 값은 distributed routing을 안정적으로 유지한다. Shutdown은 transport를 닫기 전 또는 구성된 drain timeout까지 하나의 absolute deadline 아래에서 awaited 작업과 `waitForHandlers: false` background handler/transport 작업을 live-set quiescence까지 drain한다. Listener failure isolation은 publisher completion보다 좁은 계약이다. 일치하는 local listener 실패는 log되고 격리되며, 다른 matching listener는 계속 실행된다. Local listener 실패만으로 `publish(...)`를 reject하지 않는다. Inbound transport listener에는 같은 isolation 규칙이 적용되므로 inbound callback completion은 격리된 listener 실패를 외부로 드러내지 않는다. Publisher completion은 모든 listener가 성공했음을 증명하지 않는다. Timeout, cancellation, transport publication, bootstrap 및 그 밖의 publisher 실패는 이 listener-failure 계약의 범위 밖에 있다. 해당 실패는 각각 별도로 문서화된 동작을 유지한다. Regression coverage는 Redis peer/client guidance, per-call publish timeout, shared explicit `eventKey` subscription dedupe, late background/inbound shutdown drain path, app teardown, handler failure isolation을 실행 가능한 테스트로 유지해야 한다.

[발행 결과 가이드](../packages/event-bus/docs/guides/publish-results.ko.md)는 `EventBusService.publish(event, options?): Promise<EventPublishResult>`를 유일한 event-bus 발행 API로 정의한다. 각 결과는 로컬 handler와 outbound transport outcome을 보고하며 discovery/preparation 실패는 promise를 reject하고 lifecycle 거부는 `{ status: 'rejected', reason }`로 resolve한다. `background` 작업은 shutdown 추적에 남고 호출자의 제한된 관측보다 오래 실행될 수 있으며, timeout과 cancellation은 관측만 끝내고 시작된 작업을 취소하지 않는다. 시작 전 cancellation은 해당 작업을 건너뛴다. Shutdown은 구성된 deadline 안에서 awaited 작업과 background 작업을 drain한다. 로깅은 outbound에만 적용되는 안전한 로깅으로 target/status 정보만 기록하고 raw handler/transport error와 handler 반환값은 기록하지 않으며, 애플리케이션 소유 로그는 애플리케이션의 책임이다.

소비자 정책은 [인증 후 last-used bookkeeping과 필수 결과 검사](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/messaging-workflows.mdx), 실행 근거는 [publish-results 예제](../packages/event-bus/examples/publish-results.ts)와 [결과](../packages/event-bus/src/publish-result.test.ts)·[bound](../packages/event-bus/src/publish-result-bounds.test.ts)·[lifecycle](../packages/event-bus/src/publish-result-lifecycle.test.ts) 테스트를 따른다. 인증은 이미 성공한 상태이며 이벤트에는 credential이 아닌 token record ID만 담는다. 소유자 검증 명령은 `pnpm --dir packages/event-bus test`와 `pnpm --filter '@fluojs/event-bus...' build`다.

Event-bus runtime compatibility에는 패키지 자체의 지원 계약으로 Node.js `^24.11.0 || ^26.0.0`이 필요하다. Handler discovery는 normalized effective singleton registration을 읽으므로 duplicate loser를 발견하지 않고 factory-provider scope도 DI normalization을 따른다. `@OnEvent(...)`는 public instance 메서드만 받을 수 있으며, transport와 handler 실패는 log되는 fail-soft publish outcome으로 유지되지만 transport close 실패는 shutdown을 reject하여 runtime이 retry ownership을 유지한다.

Config runtime-boundary discoverability는 [`@fluojs/config` 문서](../packages/config/docs/README.ko.md), governed package-surface docs, package folder-structure rule로 나뉜다. `@fluojs/config`는 package-wide Node engine을 선언하지 않으며 root import, `ConfigService`, 명시적 in-memory `ConfigModule.load({ envFilePaths: [], ... })` 입력은 `process.cwd()`, 기본 `.env`, Node filesystem/path/crypto builtin을 해석하지 않는다. Env-file, 기본 `.env`, watch 경로는 Node 전용 기능이며 `process.getBuiltinModule(...)`을 lazy하게 요구하고 사용할 수 없으면 remediation guidance와 함께 `CONFIG_RUNTIME_UNAVAILABLE`을 던진다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 이 root-import 계약을 기록하고, [`docs/reference/package-folder-structure.ko.md`](./reference/package-folder-structure.ko.md)는 runtime-specific Node builtin에 대한 root-entrypoint 제약을 기록한다.

`@nestjs/config` migration-boundary discoverability는 [`packages/config/docs/guides/nestjs-migration.ko.md`](../packages/config/docs/guides/nestjs-migration.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)로 나뉜다. `ConfigModule.forRoot(...)`는 동기 방식이며 명시적 `processEnv` snapshot과 동기 Standard Schema `schema`를 받고, `global: false`를 local visibility opt-out으로 두면서 하나의 등록에서 `ConfigService`와 `CONFIG_RELOADER`를 기본적으로 global로 노출한다. Standalone reload에는 `ConfigReloadManager.create(...)`를 사용한다. 명시적인 `envFilePaths` 목록이 우선하며 낮은 우선순위에서 높은 우선순위 순으로 적용된다. `[]`는 항상 파일 로드를 해제한다. 목록을 생략하면 `cwd`를 명시했거나, `watch: true`이거나, `defaults`, `processEnv`, `runtimeOverrides`를 모두 전달하지 않았을 때만 `<cwd>/.env`를 읽는다. NestJS `forRootAsync(...)`와 `load` factory는 module registration 전에 application bootstrap boundary에서 resolve하되 nested result는 plain-object deep merge와 dot-path `ConfigService` access를 위해 그대로 유지한다. `FluoFactory.create(AppModule)`과 `FluoFactory.createApplicationContext(AppModule)`은 HTTP adapter 없이도 configuration을 bootstrap할 수 있고 명시적 adapter requirement는 `listen()`에만 적용된다. `port` 같은 adapter input과 injected config snapshot은 HTTP를 시작하는 `FluoFactory.create(AppModule, { adapter })` 전에 같은 validated source에서 가져와야 한다. `ConfigModule` 자체는 외부 secret Provider에서 값을 읽지 않으며, 그 값은 registration 전에 애플리케이션 entrypoint가 resolve한다. `ConfigService.get(key)`와 `getOrThrow(key)`는 key 하나만 받고 NestJS default-value 또는 options overload를 노출하지 않으므로, 기본값은 `defaults` 또는 `schema` output이 소유하거나 call-site `??` fallback으로 명시적으로 표현한다.

Vite tooling discoverability는 `packages/vite/README.ko.md`, [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [`docs/reference/toolchain-contract-matrix.ko.md`](./reference/toolchain-contract-matrix.ko.md)로 나뉩니다. Node.js `^24.11.0 || ^26.0.0` Vite 프로젝트가 TC39 표준 데코레이터가 포함된 TypeScript를 Babel의 `@babel/plugin-proposal-decorators` `{ version: '2023-11' }` transform 및 `@babel/preset-typescript`로 빌드해야 하고 fluo의 Vite 파일 경계 skip을 유지해야 할 때 `@fluojs/vite`를 사용합니다. 생성된 non-Deno starter는 두 config 파일 모두에서 `@fluojs/vite`를 사용합니다. `vite.config.ts`는 애플리케이션 파일에 `fluoDecoratorsPlugin()`을 사용하고, `vitest.config.ts`는 test/spec module과 그 애플리케이션 import에 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`를 사용합니다. decorator가 있는 모든 변환 module은 선언을 평가하기 전에 `@fluojs/core/metadata-preload`를 preload하며, Vite `>=6.2.0`과 `@babel/core`, `@babel/plugin-proposal-decorators`, `@babel/preset-typescript`의 lazy transform-hook 진단은 이 단일 public transform에 적용됩니다. 워크스페이스 suite는 Vite 8.2.2/Rolldown에서 실행되고, `packages/vite/src/vite8-rolldown.test.ts`는 `enforce: 'pre'` 순서를 고정하면서 field-decorator metadata를 빌드하고 실행한다.

[toolchain contract matrix](./reference/toolchain-contract-matrix.ko.md)가 Vite, 배포된 Next, 생성된 CLI config, workspace tooling, FluoBlog의 Babel 8 데코레이터 호환성 계약을 소유합니다. Workspace와 배포된 Next의 dependency 기준선은 Babel 8이고 제거된 `allowDeclareFields` 옵션은 더 이상 전달되지 않으며, decorators `{ version: '2023-11' }`로 데코레이터가 있는 TypeScript 필드를 보존합니다.

Generated starter tooling은 [`docs/reference/fluo-new-support-matrix.ko.md`](./reference/fluo-new-support-matrix.ko.md)와 [`docs/reference/toolchain-contract-matrix.ko.md`](./reference/toolchain-contract-matrix.ko.md)가 정의한다. Non-Deno starter는 Vite `^8.2.2`, Vitest와 `@vitest/coverage-v8` `^4.1.11`, ESM `build.rolldownOptions`를 사용하며 application/test Babel decorator boundary를 유지한다. `pnpm --dir packages/cli sandbox:matrix`는 React SSR, Node HTTP, TCP microservice, mixed matrix에서 생성 프로젝트의 install, build, test와 실행 가능한 HTTP DTO field binding을 검증하고, microservice scenario는 non-HTTP message-routing test를 유지한다. 생성된 Node 프로젝트와 Workers 프로젝트는 Node.js `^24.11.0 || ^26.0.0`을 선언한다. Workers에서는 이 요구사항이 로컬 CLI와 Wrangler에만 적용되며 배포된 isolate에는 적용되지 않는다. Bun 스타터는 자체 엔진을 유지한다.

Testing package discoverability는 [`@fluojs/testing` 문서](../packages/testing/docs/README.ko.md), [`docs/contracts/testing-guide.ko.md`](./contracts/testing-guide.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)로 나뉜다. [Node 지원 정책](./reference/node-support.ko.md)은 설치 조건과 실행 기능을 구분한다. `@fluojs/testing`은 Node 리스너 검사에 Node.js `^24.11.0 || ^26.0.0`, `@fluojs/testing/mock`에 Vitest가 필요하며 가상 요청에는 둘 다 필요하지 않다. 앱 헬퍼는 명시적인 `rootModule` 그래프를 요구한다. request-facing guard/interceptor override는 dispatch 또는 `Test.createApp(...)`으로 검증하고, `Test.createApp()` cleanup은 `finally`에 두며, request-level helper는 `app.request(...).send()`와 `TestingModuleRef.dispatch(...)` 양쪽에서 isolated request-scoped DI를 보존하고, `@fluojs/testing/http`는 문서화된 request helper subpath이며, portability harness는 setup/assertion cleanup failure를 보존하고 지원 런타임의 실제 리스너를 통해 본문이 있는 RFC `QUERY`를 실행하며, `ShallowMocked<T>`는 문서화된 Vitest-compatible root/types/mock boundary의 비재귀 mock type이다. `@fluojs/testing/mock`은 shallow proxy mock을 위한 `ShallowMock.create(...)`와 prototype-method spy를 위한 `PrototypeMock.create(Type)`을 노출한다. `mockToken(token, value)`는 tuple이 아닌 공개 `ValueProvider` descriptor 헬퍼로 유지되며 override에는 descriptor 대신 값을 사용한다. Non-mock 생성은 root/module entrypoint의 `Test`와 harness subpath에 둔다.

HTTP runtime discoverability는 [`@fluojs/http` 문서](../packages/http/docs/README.ko.md), [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md), NestJS migration docs로 나뉜다. 패키지 문서는 DTO field-level binding decorator, 동기 callback 반환/throw 동작을 보존하면서 promise continuation을 격리하는 lazy `RequestContext` storage resolution, managed SSE `AsyncIterable` 지원, `FrameworkRequest.signal`과 `FrameworkRequest.isAborted()` cancellation surface를 모두 보존하는 dispatcher 동작을 문서화한다. [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md)는 정식 request lifecycle 및 abort check ordering을 담고, request observer는 module-level 및 application-level middleware가 `await next()` 이후 작업까지 모두 settle한 뒤에만 성공한 request를 관찰하며, `next()` 이후 middleware failure는 앞선 `onRequestSuccess` 없이 `onRequestError`를 발생시키고, `onRequestFinish`는 어느 outcome에서든 그 뒤에 실행된다. 수동 SSE는 명시적 또는 raw stream close에서 성공으로 완료되어 `onRequestSuccess`, `onRequestFinish`, request-scope disposal 순서로 진행하며, request abort는 completion 뒤 cancellation을 다시 검사해 success를 건너뛴 뒤 finish와 disposal을 수행한다. [`packages/platform-express/docs/concepts/lifecycle.ko.md`](../packages/platform-express/docs/concepts/lifecycle.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 Express host compatibility boundary를 담는다. 즉 Express는 platform engine으로 남고, application middleware는 fluo `Middleware`이며, native Express/Connect `(req, res, next)` function은 portable fluo middleware가 아니고, `getServer()` / `getListenTarget()` / `getRealtimeCapability()`는 infrastructure-boundary helper에 머물며, 시작된 adapter에 대한 중복 `listen()` 호출은 live dispatcher를 보존하는 idempotent 동작이다.

Raw Node, Express, Fastify의 버전 요구사항은 [이 체크아웃의 Node 지원 정책](./reference/node-support.ko.md)을 기준으로 삼고, 예제는 [웹사이트의 런타임 어댑터 가이드](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/runtime-adapters.mdx)를 참고한다. [`packages/platform-nodejs/docs/concepts/lifecycle.ko.md`](../packages/platform-nodejs/docs/concepts/lifecycle.ko.md)와 [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 raw Node.js adapter boundary를 담는다. 즉 `@fluojs/platform-nodejs`는 `engines.node ^24.11.0 || ^26.0.0`을 선언하는 Node.js 패키지이며, concrete `NodeHttpApplicationAdapter`와 `NodeHttpAdapterOptions`, 직접 Node `http`/`https` listener ownership, 지원 런타임에서 검증한 RFC `QUERY` 요청 수신, retry/body-limit/shutdown 계약, `x-correlation-id` error fallback coverage, 명시적 `multipart.maxTotalSize` override coverage, non-racy `port: 0` signal-shutdown regression coverage를 함께 문서화한다. 같은 migration surface는 `SseResponse`, `AsyncIterable`, 지원되지 않는 Observable return conversion의 SSE migration/learning-path 구분과 함께 NestJS Pipe/`ValidationPipe` 가정을 `@RequestDto(...)`, field-level `@From*` decorator, `@Convert(...)`, DTO materialization 이후 validation으로 옮기는 DTO binding boundary도 담는다.

Express SSE handler는 [runtime adapter 가이드](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/runtime-adapters.mdx)에 문서화되어 있습니다. `@Sse('events')`를 사용하고 `(_input: undefined, context: RequestContext)`를 받아 그 context로 `SseResponse`를 생성하세요. NestJS 스타일 `@Res()` parameter injection은 지원하지 않습니다.

HTTP byte-range contract discoverability는 [`packages/http/docs/guides/byte-ranges.ko.md`](../packages/http/docs/guides/byte-ranges.ko.md), [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md), 기존 package regression test에 나뉜다. Conditional-request 평가가 handler 실행을 허용한 뒤 유효한 일반 status가 200인 GET에만 범위를 선택하며 route `successStatus`는 handler status보다 우선한다. 유효 member는 `206`, 충족 불가능한 member는 body 없는 `416`을 만들고 malformed 및 multi-range field는 전체 응답을 유지한다. 지나치게 큰 십진수 end offset과 suffix length는 정밀도 손실 없이 제한하며 non-200 응답은 status와 전체 body를 유지한다. `If-Range`는 선택된 cache validator를 재사용하고 resolver를 다시 실행하지 않는다. Migration: HEAD는 이제 Range를 무시하고 전체 representation metadata를 반환한다. 정상적인 6 byte 응답은 200, Content-Length: 6을 유지하며 Content-Range, body, stream factory 호출이 없다. Conditional 및 bodyless status 결정은 유지한다. Compression boundary는 partial Node response에 identity encoding을 사용하므로 `Content-Range`와 `Content-Length`가 전송 representation byte를 나타내고 portable `FrameworkResponse` facade는 adapter 전반에서 동일한 response semantic을 보존한다. Cache-validator와 range 탐색은 [조건부 요청](../packages/http/docs/guides/conditional-requests.ko.md) 및 [바이트 범위](../packages/http/docs/guides/byte-ranges.ko.md)에서 시작한 뒤 HTTP runtime contract로 lifecycle ordering을 확인하세요.

Byte-range contract는 유효 status가 200인 `GET` 응답에만 적용되며 자동 byte, 명시적 writer, 선택된 정적 encoded representation을 포함합니다. `HEAD`, `POST`, unsafe, custom method는 `Range`를 무시합니다. `@fluojs/http`는 range policy를 소유하지만 애플리케이션이 소유한 filesystem resource를 열거나, stat, seek, size 계산, close하지 않으며 multi-range construction은 의도적으로 public helper 범위 밖에 둡니다. [`packages/testing/docs/reference/api.ko.md`](../packages/testing/docs/reference/api.ko.md), [Node 어댑터 수명주기 계약](../packages/platform-nodejs/docs/concepts/lifecycle.ko.md), 공용 `http-adapter-portability` 및 `web-runtime-adapter-portability` suite는 bounded, suffix, open-ended, oversized, malformed, multi-range, unsatisfiable, non-200, full HEAD, POST range case의 canonical adapter conformance assertion을 담습니다.

스트리밍 멀티파트 discoverability는 [`packages/runtime/docs/guides/http-features.ko.md`](../packages/runtime/docs/guides/http-features.ko.md)와 [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에 나뉜다. `@fluojs/runtime/web`은 요청 body마다 buffered `parseMultipart(...)`와 streaming `parseMultipartStream(...)`을 서로 배타적으로 유지하고, single-consumer file `ReadableStream`을 가진 typed field/file part를 노출하며, Node.js, Express, Fastify, Bun, Cloudflare Workers에서 같은 limit, abort, cancellation, parser-failure cleanup을 보존한다.

HTTP custom-method discoverability는 [`packages/http/docs/guides/routing.ko.md`](../packages/http/docs/guides/routing.ko.md), [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md), [`packages/testing/docs/reference/api.ko.md`](../packages/testing/docs/reference/api.ko.md), [Fastify](../packages/platform-fastify/docs/guides/native.ko.md) 및 [Bun](../packages/platform-bun/docs/concepts/lifecycle.ko.md) 어댑터 가이드에서 동기화한다. `@Query(path)`는 RFC `QUERY`를 등록하고 `@Route(method, path)`는 HTTP token을 검증해 uppercase로 canonicalize하며 framework-reserved `ALL` sentinel을 거부한다. Exact method는 `@All(...)`보다 먼저 매칭되고 custom method는 일반 versioning, DTO binding/validation, 기본 `200` behavior를 유지하며 shared portability harness는 body-bearing `QUERY`와 `PURGE`를 real listener 또는 fetch dispatch seam으로 실행한다. Fastify는 wildcard fallback이 custom method를 받을 수 있도록 method 이름만 등록하고 Bun은 native `routes` 가속에서 제외하며, `CONNECT`는 일반 routing conformance 범위 밖에 남고 custom method가 자동으로 OpenAPI Path Item operation이 되지는 않는다.

HTTP fast-path scope identity는 [`packages/http/docs/concepts/fast-path.ko.md`](../packages/http/docs/concepts/fast-path.ko.md), [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md)에서 동기화한다. Dispatcher-local fast-path cache는 handler method metadata만 소유하고, 매 dispatch가 active DI container를 통해 controller를 resolve하므로 singleton 공유는 container가 계속 소유하며 transient controller 또는 dependency는 resolution마다 새로운 identity를 유지한다.

HTTP trusted connection identity는 [`packages/http/docs/guides/proxies.ko.md`](../packages/http/docs/guides/proxies.ko.md), [`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md), NestJS migration map에서 동기화한다. adapter는 제공 가능한 경우 direct transport peer와 protocol을 `FrameworkRequest.connection`에 snapshot하고, `resolveHttpConnection(request, { trustProxy })`는 선택된 immutable client address, direct remote address, trusted proxy chain, protocol, security, host identity를 노출한다. Forwarding metadata는 direct peer가 명시적인 hop-count, CIDR/address-list 또는 predicate `trustProxy` boundary를 만족한 뒤에만 이 identity에 영향을 줄 수 있고, malformed forwarding data는 direct transport identity로 fail-closed 된다. fetch-style HTTPS `Request`는 Node transport parity가 아니다. adapter가 제공한 `connection` snapshot이나 명시적 header가 없으면 peer, host, port가 없고 `resolveHttpConnection(...)`은 URL에서 HTTPS, `secure`, host, port를 추론하지 않는다. `trustProxyHeaders: true`는 광범위한 legacy full-chain compatibility 전용이며 새 deployment에는 권장하지 않는다.

HTTP cancellation 및 request-context isolation evidence는 `packages/http/src/dispatch/dispatcher-cancellation.test.ts`, `packages/http/src/dispatch/dispatcher-sse-backpressure-cancellation.test.ts`, `packages/http/src/context/request-context-isolation.test.ts`, package의 기존 dispatcher/context suite에 있다. Dispatcher는 `FrameworkRequest.signal`과 `FrameworkRequest.isAborted()`를 독립된 cancellation surface로 취급하고 어느 한쪽이라도 abort를 보고하면 중단한다. Managed SSE는 request abort와 response-stream close를 settle되지 않은 `waitForDrain()` backpressure wait에도 적용하고, iterator를 정확히 한 번 닫으며, stream write 또는 drain error를 대체하지 않은 채 request-scope disposal 전에 cleanup을 기다린다. Runtime-specific Node와 Bun root entry는 helper를 노출하기 전에 host async storage를 등록하므로 promise를 반환하는 non-async callback은 동기 호출/반환/throw 동작을 유지하고 요청이 겹쳐도 각 continuation을 request-local하게 보존한다. Portable entry는 Node built-in import 없이 유지되고, request-context helper는 `Promise.prototype`을 patch하지 않으며 관련 없는 continuation은 request context를 관찰하지 않는다.

Express native middleware seam은 construction-time에 제공하는 platform-specific `nativeMiddleware` adapter 옵션입니다. Adapter가 Express application을 직접 생성하고 소유하므로 기존 Express application을 채택하거나 재사용하는 방식은 지원하지 않습니다. Express/Connect request 및 error handler를 Express Router와 fluo dispatch보다 먼저 배열 순서대로 mount하며, `next()`는 fluo로 계속 진행하고 native response는 dispatch 전에 종료되며 native error는 Express error chain에 남고 native handler가 캡처한 resource는 애플리케이션이 소유합니다. bootstrap 이후 `use(...)`로 native stack에 middleware를 추가하는 방식은 지원하지 않습니다. 이식 가능한 동작은 fluo `Middleware`로 재작성하는 방식을 우선하세요.

Express runtime 및 NestJS migration boundary discoverability는 [`@fluojs/platform-express` 문서](../packages/platform-express/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)를 참고한다. 이 체크아웃의 `@fluojs/platform-express`는 `engines.node ^24.11.0 || ^26.0.0`을 선언한다. HTTP host 교체는 NestJS legacy decorator 또는 reflection metadata semantics를 보존하지 않으므로 controller와 provider는 먼저 TC39 표준 데코레이터, class-level `@Inject(...)`, 명시적 DI/module wiring으로 이동해야 한다. `getListenTarget()`은 `getServer()`, `getRealtimeCapability()`와 함께 infrastructure-boundary helper로 유지된다.

HTTP 요청 처리 기준은 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)가 담당한다. Request context는 host가 async-context primitive를 제공할 때만 비동기로 유지되고 그 외에는 synchronous-only fallback을 사용하며, dispatch abort check는 임의의 application work를 자동 취소하는 기능이 아니라 문서화된 boundary이고, dispatcher는 승격된 request scope를 dispose하지만 임의의 app-owned file이나 stream은 닫지 않는다. Custom adapter 예제는 완전한 `FrameworkRequest` / `FrameworkResponse` shape를 만족하고 `setStatus(...)`를 사용해야 하며, route hierarchy는 nested Controller가 아니라 route path에 직접 표현하고, NestJS controller parameter decorator는 DTO field binding과 low-level 접근이 필요할 때의 명시적 `RequestContext` parameter로 마이그레이션한다.

Fastify adapter discoverability는 [`@fluojs/platform-fastify` 문서](../packages/platform-fastify/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), [웹사이트의 런타임 어댑터 예제](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/runtime-adapters.mdx)를 참고한다. `@fluojs/platform-fastify`는 기본 고성능 Node.js 어댑터로 `engines.node ^24.11.0 || ^26.0.0`을 선언한다. [이 체크아웃의 지원 정책](./reference/node-support.ko.md)은 Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상을 제외한다. 리스너 테스트는 지원 런타임에서 RFC `QUERY` 요청 수신을 검증한다. 어댑터는 Fastify 기반 Node `http`/`https` 리스너를 소유한다. 로컬에서는 일반 HTTP로 시작한다. 프로덕션에서는 인프라에서 TLS를 종료하거나 `FastifyHttpApplicationAdapter.create(...)`에 Node.js `https` 서버 옵션을 전달해 직접 종료한다. 인증서는 애플리케이션 설정이나 시크릿 관리 시스템에서 불러온다.

Realtime Socket.IO discoverability는 [`packages/socket.io/README.ko.md`](../packages/socket.io/README.ko.md) → [패키지 문서](../packages/socket.io/docs/README.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md), NestJS migration docs로 나뉜다. 패키지 문서는 `SocketIoModule.forRoot(...)`, runtime-neutral `SocketIoHandshakeRequest` root type, `true` / `undefined` / return 없음은 허용하고 `false` / `SocketIoGuardRejection`은 거부하는 guard 계약, deny-by-default CORS, positive-integer numeric option validation, Node-backed path와 Bun engine path의 일관된 configured-transport enforcement, Node.js `^24.11.0 || ^26.0.0` server-backed 및 공식 Bun engine runtime limit, Bun static CORS와 모든 runtime의 no-`serverBacked` gateway caveat, namespace와 Engine.IO path mapping 및 singleton-only gateway discovery, Deno/Workers unsupported status, shutdown 중 adapter-owned/shared HTTP listener ownership, bounded accepted-work drain과 force-disconnect/retry semantic, Socket.IO gateway return value가 무시되므로 필요한 명시적 ACK callback 처리, native multi-room/volatile emit을 위한 raw `SOCKETIO_SERVER` migration seam, `@fluojs/websockets` companion decorator 요구사항을 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 정식 `@fluojs/socket.io` runtime limitation 요약을 담는다.

Room helper의 namespace 선택은 소유 문서의 [Room 관리 계약](../packages/socket.io/docs/guides/rooms.ko.md#room-관리)을 따른다. `broadcastToRoom`에는 명시 경로나 handler namespace가 필요하고, `joinRoom`과 `leaveRoom`은 둘 다 없으면 ID로 소켓을 찾을 수 있다. `getRooms(socketId)`는 namespace 인자 없이 registry snapshot을 반환하며 미등록 ID에는 빈 집합을 반환한다.

Realtime WebSockets discoverability는 [`packages/websockets/README.ko.md`](../packages/websockets/README.ko.md) → [패키지 문서](../packages/websockets/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md)로 나뉜다. 패키지 문서는 runtime-neutral 루트 `@fluojs/websockets` authoring surface와 `@fluojs/websockets/node`의 `NodeWebSocketModule.forRoot(...)` 및 token-only `NodeWebSocketGatewayLifecycleService`를 사용하는 Node registration, 런타임별 서브패스 `@fluojs/websockets/node`, `@fluojs/websockets/bun`, `@fluojs/websockets/cloudflare-workers`(제거된 `@fluojs/websockets/deno` 서브패스는 WebSockets 2.x까지 존재), 루트만 소유하는 공유 gateway decorator와 metadata authoring primitive 및 runtime subpath가 소유하는 registration과 runtime-specific projection, runtime lifecycle service가 구현하고 `@Inject(...)`로 `@fluojs/websockets/node`의 `NodeWebSocketGatewayLifecycleService`, 또는 다른 runtime subpath의 해당 `*WebSocketGatewayLifecycleService` token을 주입하는 type-only contract `WebSocketRoomService` 기반 room 관리, Node.js 기반 adapter만 적용하고 fetch-style runtime은 room broadcast에 backpressure policy를 적용하지 않는 room broadcast backpressure, positional `(payload, socket, request, socketId)` message input을 포함한 text/binary payload normalization, upgrade context/guard/rejection 및 gateway descriptor typed runtime seam, platform package가 소유하는 native host/socket/binding type, Node `IncomingMessage`와 fetch-style `Request` upgrade guard typing 차이, boolean, structured rejection object 또는 throw된 HTTP exception을 통한 rejected pre-upgrade guard outcome, raw WebSocket handler return value가 기본적으로 무시되며 reply는 socket send로 명시하거나 `replies: { mode: 'event-envelope' }`를 통해 `{ event, data? }` reply를 opt-in할 수 있다는 점, upgrade accept 직전에 다시 확인하는 terminal Node shutdown admission, shutdown 전후에 queue된 disconnect cleanup을 bounded drain 안에 유지하는 connection별 lifecycle state retention을 문서화한다.

Redis 통합의 discoverability는 책임별로 나뉜다. [`@fluojs/redis` 문서](../packages/redis/docs/README.ko.md)는 동기 `RedisModule.forRoot(...)` registration, `getRedisClientToken(name)`을 통한 named client token, `RedisModule.forRoot({ lifecycle })`의 connect/quit timeout guardrail, platform health/readiness status snapshot helper 책임, Pub/Sub subscriber에 전용 Redis 연결이 필요하다는 raw-client 규칙을 문서화한다. 각 `RedisModule.forRoot(...)` 등록은 최종 option으로 새 client를 생성하고 외부 client를 채택하지 않으며, 애플리케이션이 소유한 raw publisher와 duplicate subscriber client는 애플리케이션이 닫아야 한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 정식 `@fluojs/redis` surface 요약을 담고, 전송 가이드는 Redis Pub/Sub과 Redis Streams의 차이를 설명하며 공유 command client를 subscribed Pub/Sub connection으로 재사용하면 안 되는 이유와 named subscriber registration으로 fluo가 subscriber lifecycle timeout을 소유하게 하는 방법을 포함한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 NestJS Redis async-module 가정을 애플리케이션 경계로 옮긴 뒤 최종 option을 fluo의 동기 Redis module registration에 전달해야 한다고 기록한다. 또한 named token consumer는 importing module의 `providers`에 나열하기 전에 명시적으로 선언해야 하며, `@Inject(...)`는 constructor token만 선언하고 provider를 등록하지 않는다.

Observability discoverability는 metrics와 health 패키지로 나뉜다. [`@fluojs/metrics` 문서](../packages/metrics/docs/README.ko.md), [`docs/architecture/observability.ko.md`](./architecture/observability.ko.md)는 Node.js `^24.11.0 || ^26.0.0` `@fluojs/metrics` 경계, `MetricsModule.forRoot(...)`, isolated/shared registry ownership, `MetricsService.getRegistry()`, re-exported `Registry` type, low-level `METER_PROVIDER` / `PrometheusMeterProvider`, `MeterProvider`, `MeterCounter`, `MeterGauge`, `MeterHistogram` 같은 meter abstraction type, shared-registry path-label compatibility check를 포함한 opt-in HTTP request collector, endpoint-scoped `endpointMiddleware`, 별도의 module-level `middleware`, built-in `/metrics` controller와 advanced `MetricsService.getRegistry().metrics()` caller 양쪽의 active-registry scrape refresh, Registry-scoped platform telemetry stale-series cleanup을 문서화한다. [`docs/contracts/deployment.ko.md`](./contracts/deployment.ko.md)는 metrics route를 안전하게 노출하기 위한 deployment expectation을 기록하고, `integration-apps/ops-metrics-terminus/README.ko.md`는 현재 health/readiness/metrics project structure를 보여준다. [`@fluojs/terminus` 문서](../packages/terminus/docs/README.ko.md)는 `TerminusModule.forRoot(...)`, indicator/provider registration, exported indicator/provider DI token, execution timeout, service-scoped in-flight indicator serialization, Prisma/Drizzle lifecycle-aware diagnostics, `@fluojs/terminus/redis`를 통한 Redis lifecycle-aware diagnostics를 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 metrics package manifest `engines.node ^24.11.0 || ^26.0.0` range를 포함해 두 패키지의 정식 responsibility boundary를 담는다.

Terminus runtime-boundary discoverability도 패키지 문서, governed package-surface docs로 나뉜다. [`@fluojs/terminus` 문서](../packages/terminus/docs/README.ko.md)는 root-safe `TerminusModule.forRoot(...)` 등록, `indicatorProviders`, 반복 등록 가능한 provider factory, exported indicator/provider DI token, root optional-peer safety를 보존하는 Prisma named service/client provider seam 및 Drizzle provider seam, service-scoped in-flight indicator serialization, Redis/Drizzle lifecycle-aware diagnostics, Node 전용 `@fluojs/terminus/node` indicator helper, disk check를 위한 lazy filesystem access를 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 health/readiness aggregation, optional-peer subpath, runtime-safe indicator composition에 대한 정식 `@fluojs/terminus` responsibility boundary를 기록한다.

Cache-manager discoverability는 패키지 문서, governed package-surface docs, cache contract로 나뉜다. [`@fluojs/cache-manager` 문서](../packages/cache-manager/docs/README.ko.md)는 동기 `CacheModule.forRoot(options)`, injected-factory `CacheModule.forRootAsync({ inject, useFactory, global? })`, store selection, DI로 주입받은 `CacheService`, cache decorator, low-level metadata helper export, platform status/diagnostic helper를 문서화하며 정규화 configuration type은 private provider-assembly 세부사항이다. Redis-backed caching은 optional `@fluojs/redis` integration에서 기본 또는 named raw client를 해석하거나 더 높은 우선순위의 `redis.client`로 애플리케이션 소유 `RedisCompatibleClient`를 받을 수 있고, top-level `keyPrefix`가 Redis key/reset namespace를 소유한다. `@CacheEvict(...)`는 일반 service-method interception 계약이 아니라 non-GET controller handler에서 `CacheInterceptor`가 소비하는 HTTP route metadata다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 Node.js `^24.11.0 || ^26.0.0` 지원과 package-wide Node 설치 제약 생략을 포함해 정식 `@fluojs/cache-manager` responsibility boundary를 기록하고, [`docs/architecture/caching.ko.md`](./architecture/caching.ko.md)는 현재 cache behavior contract를 기록한다. NestJS cache migration boundary는 [`packages/cache-manager/docs/guides/nestjs-migration.ko.md`](../packages/cache-manager/docs/guides/nestjs-migration.ko.md)와 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에서 미러링한다. `ttl`은 초 단위이고 memory 경로 기본값은 `300`초, 나머지 store는 `0`이며, `ttl: 0`은 만료 없음을 뜻하고 음수나 유한하지 않은 값은 cache 읽기와 쓰기를 모두 건너뛰며, `@CacheTTL(...)`은 정적 숫자만 받고, `httpKeyStrategy`의 기본값은 query-aware `route+query`이며 `route`, function strategy 또는 `@CacheKey(...)`가 의도적인 대안이다. NestJS `isGlobal`은 module-local 기본값 `false`를 가진 `global`로 바뀌고, injected factory는 bootstrap runtime provider 또는 globally visible export가 필요하며 NestJS `imports`, `useClass`, `useExisting`은 지원하지 않는다. NestJS store adapter는 먼저 Fluo `CacheStore` 계약에 맞게 적응해야 하고 adapted custom store shutdown은 `close()`를 우선하며 `dispose()` 전용 store도 호환되고, 직접 전달한 `redis.client`는 애플리케이션 소유로 남는다.

Throttler discoverability는 패키지 문서와 governed package-surface docs로 나뉜다. [`@fluojs/throttler` 문서](../packages/throttler/docs/README.ko.md)는 `ThrottlerModule.forRoot(options)`, 명시적 `ThrottlerGuard` 활성화, route/class throttling decorator, memory 및 Redis/custom store 계약, proxy-aware client identity control, 공유 route/client bucket semantic, authoritative backing-store clock을 위한 custom-store `retryAfterMs` 지원, status input/output type, platform status/diagnostic helper를 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 request rate limiting, backing-store readiness, ownership, local/distributed operation visibility에 대한 정식 `@fluojs/throttler` responsibility boundary를 기록한다.

Queue lifecycle 및 migration discoverability도 패키지 문서와 governed docs로 나뉜다. [`@fluojs/queue` 문서](../packages/queue/docs/README.ko.md)는 package manifest에 선언된 Node.js `^24.11.0 || ^26.0.0` runtime range, `QueueModule.forRoot(...)`, `global: false` worker/Redis reachability를 포함하는 `QueueModuleOptions.global` module-scope control, DI 전용 `clientName`이 아닌 application-supplied `ownershipNamespace`에 기반한 cross-scope worker ownership을 문서화한다. namespace가 없으면 같은 `jobName` backend를 공유할 가능성이 있다고 보수적으로 처리하며, 명시적으로 다른 namespace만 isolation을 확립하고 `ownershipEnforcement: 'reject'`는 compatible collision을 BullMQ resource 생성 전에 실패시킨다. 이 문서는 NestJS/Bull processor metadata에서 명시적 singleton `@QueueWorker(JobClass)`로 옮기는 migration, bootstrap-ready worker processor handoff, `workerShutdownTimeoutMs` bounded shutdown, dead-letter access, lifecycle status snapshot도 문서화한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 NestJS Bull/BullMQ가 하나의 `queueName` 아래 여러 named job 값을 영속화할 수 있지만 fluo는 `jobName`을 queue name과 named job 양쪽에 사용하므로 `jobName`만으로 해당 topology나 영속 payload 및 metadata compatibility를 보존할 수 없다는 점을 기록한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 정식 Queue responsibility 및 runtime boundary를 기록한다. [`docs/contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md)는 readiness 및 shutdown ordering을 구현, 문서, regression test가 함께 바뀌어야 하는 behavioral contract로 다루며, [`docs/contracts/testing-guide.md`](./contracts/testing-guide.md)는 queue lifecycle behavior 변경 시 실행할 가까운 package test와 governance command를 안내한다. 영속 작업의 payload 또는 metadata가 호환되지 않으면 기존 queue를 drain하거나, payload를 변환해 다시 enqueue하거나, 별도 queue로 전환한다.

Notifications discoverability도 패키지 문서, governed package-surface docs, NestJS migration docs로 나뉜다. [`packages/notifications/README.ko.md`](../packages/notifications/README.ko.md) → [패키지 문서](../packages/notifications/docs/README.ko.md)는 `NotificationsModule.forRoot(...)` / `forRootAsync({ inject, useFactory, global? })`, `channels`로 전달되는 명시적인 `NotificationChannel` 값, `global: false` local opt-out을 포함한 기본 global provider visibility, 직접 `dispatch(...)`, batch `dispatchMany(...)`, `queue: true`가 `bulkThreshold`와 무관하게 queue delivery를 명시적으로 강제하는 optional queue-backed delivery, lifecycle event publication, operation mode, dependencies, queue threshold, queue configuration, event-publisher configuration을 `details` 아래에 담는 `NotificationsService.createPlatformStatusSnapshot()` 및 `createNotificationsPlatformStatusSnapshot(...)` 기반 platform status snapshot, recursive opaque-payload 계약이 아니라 plain envelope용 best-effort fallback인 deterministic generated queue/fallback delivery ID, concrete queue/event-bus ownership에 대한 intentional limitation을 문서화한다. 이 status snapshot은 publisher wiring을 `details.eventPublisherConfigured`로, 실제 publication 여부를 `details.eventPublicationEnabled`로 분리해 보고하며, enablement만 event-backed operation mode, active dependency, external ownership을 결정하므로 configured-but-disabled publisher는 inactive 상태로 남는다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 concrete queue와 event-bus 구현이 foundation 패키지 밖에 남고 cross-release delivery identity가 중요할 때 caller-provided `notification.id`가 durable identity contract라는 점을 포함해 정식 `@fluojs/notifications` responsibility boundary를 기록한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 NestJS provider discovery/decorator metadata에서 explicit channel registration, 애플리케이션 소유 queue/event publisher resource, 기본 global service/token visibility로 옮기는 migration boundary를 기록한다.

Cron scheduling discoverability도 패키지 문서, governed package-surface docs, package chooser, lifecycle docs, NestJS migration docs로 나뉜다. [`packages/cron/README.ko.md`](../packages/cron/README.ko.md) → [패키지 문서](../packages/cron/docs/README.ko.md)는 `CronModule.forRoot(...)`, five-field 및 six-field cron expression 지원, public instance method decorator target, immutable descriptor snapshot, dynamic blank-name rejection, rollback-safe cron expression 및 interval cadence update를 포함한 descriptor 기반 `SCHEDULING_REGISTRY` control, decorator와 dynamic registry startup behavior, Redis distributed locking, bounded shutdown, public scheduling/status type, status snapshot을 문서화하며, Redis peer loading 및 resolution은 distributed-only이고 `distributed.enabled`가 `true`일 때만 발생한다는 경계도 명시한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 scheduling, rollback-safe runtime cadence change, distributed lock, shutdown, health/readiness visibility, Redis I/O 전 enabled distributed TTL validation 및 동일한 distributed-only Redis peer boundary에 대한 `@fluojs/cron` responsibility boundary를 기록한다. [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md)는 Cron distributed lock을 활성화할 때만 `@fluojs/redis`를 추가하라고 안내한다. [`docs/architecture/lifecycle-and-shutdown.ko.md`](./architecture/lifecycle-and-shutdown.ko.md)는 Cron scheduler ownership, active-task drain, distributed lock release/shutdown semantic을 기록하며, shutdown 중 Redis owned-lock release I/O가 `shutdown.timeoutMs`로 제한되고 release I/O timeout 시 local ownership이 보존된다는 경계도 포함한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 `@nestjs/schedule` migration boundary를 `SchedulerRegistry`/`CronJob` handle에서 public-method decorator와 read-only descriptor로 옮기는 방향으로 기록한다. [스케줄링 가이드](./guides/scheduling.ko.md)는 dynamic-start lifecycle guarantee, TTL 검증, 잠금 해제 기한과 Redis 분산 잠금의 선택 조건을 설명한다.

Persistence transaction discoverability는 패키지 문서, governed transaction architecture docs, package-surface docs, package chooser docs, NestJS migration docs로 나뉜다. [`@fluojs/prisma` 문서](../packages/prisma/docs/README.ko.md), [`@fluojs/drizzle` 문서](../packages/drizzle/docs/README.ko.md), [`@fluojs/mongoose` 문서](../packages/mongoose/docs/README.ko.md)는 패키지별 표준 `@Transaction()` 데코레이터를 기본 서비스 계층 트랜잭션 경계로 문서화하며, `transaction(...)`, `requestTransaction(...)`, `current()`, `currentSession()`은 명시적 low-level escape hatch로 유지된다. [Drizzle README](../packages/drizzle/README.ko.md)는 루트 `@fluojs/drizzle` 계약을 요약한다. Node.js `^24.11.0 || ^26.0.0`에서 `node:async_hooks`로 트랜잭션을 지원하며 manifest는 `engines.node`를 생략한다. Bun 1.4는 `drizzle-orm/libsql`처럼 callback을 commit 또는 rollback까지 await하는 비동기 드라이버에서 조건부 지원한다. 동기 `drizzle-orm/bun-sqlite`는 지원하지 않는다. ALS `current()` 선택은 rollback 증거가 아니며 `strictTransactions: true`는 transaction method 유무만 확인하고 callback await 여부는 판별하지 못한다. Bun 검증은 예외 기반 transaction에 한정되고 Node 범위의 Result rollback 또는 after-commit 보장으로 확대되지 않는다. [Drizzle API 레퍼런스](../packages/drizzle/docs/reference/api.ko.md)와 관련 가이드는 Deno, Cloudflare Workers, 검증되지 않은 다른 host와 wrapper에 맞지 않는 드라이버를 위한 raw Drizzle provider guidance, `database.transaction(...)`이 없고 `strictTransactions`가 `false`일 때의 fail-open direct execution, host-object heuristic 대상 선택(`this.db`, 직접 property, 중첩 `.db`), 여러 Drizzle client에 대한 `@Transaction((self) => self.ordersDb)` 명시적 accessor, controller/request-wide `requestTransaction(...)` boundary, `DrizzleModule.forRoot(...)` / `forRootAsync(...)` 등록을 안내한다. [`docs/architecture/transactions.ko.md`](./architecture/transactions.ko.md)는 cross-package boundary semantic, deprecated `PrismaTransactionInterceptor` 및 `MongooseTransactionInterceptor` 호환성 export, Drizzle fail-open vs strict transaction 동작, Drizzle decorator 대상 선택 및 Mongoose auto-session facade method를 소유한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 migration 지침을 담고, [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)와 [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md)는 Bun 조건부 선택, 미지원 동기 드라이버, 미지원 host용 raw-provider fallback 및 공개 API 이름을 요약한다.

Drizzle transaction drain discoverability는 특히 [`packages/drizzle/docs/concepts/shutdown.ko.md`](../packages/drizzle/docs/concepts/shutdown.ko.md), [`docs/architecture/transactions.ko.md`](./architecture/transactions.ko.md)에 실린다. fail-open callback은 root handle을 ALS에 유지하므로 중첩 request 작업이 원자성을 얻지 않으면서 ambient abort와 shutdown-drain 소유권을 상속하고, 모든 직접 fallback 실행은 `dispose(database)` 전에 settle되어야 한다. Controller-level `@Transaction()`은 호환성 경로로만 문서화되며 명시적 `requestTransaction(...)`이 더 명확한 request-wide boundary로 남는다.

Drizzle transaction 대상 선택은 `this.db`, 직접 host property, 중첩 `.db` 후보가 `transaction(...)`을 노출하지 않을 때 데코레이터가 붙은 인스턴스 자체로 fallback한다. 가능한 Drizzle client가 둘 이상인 서비스는 계속 `@Transaction((self) => self.ordersDb)` 같은 명시적 accessor를 사용해야 한다.

`DrizzleDatabase.requestTransaction(...)`은 명시적 request-wide boundary입니다. `RequestContext.request.signal`을 전달하며, [Drizzle 요청 트랜잭션 가이드](../packages/drizzle/docs/guides/request-transactions.ko.md), transaction architecture contract, NestJS migration map에서 기본 서비스 boundary 지침과 함께 문서화됩니다.

Prisma transaction boundary discoverability는 특히 [`@fluojs/prisma` 문서](../packages/prisma/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에 실린다. `@fluojs/prisma`는 host `AsyncLocalStorage` 기반 Node.js `^24.11.0 || ^26.0.0` Prisma 통합 경로이고, 서비스 `@Transaction()`이 기본 business boundary이며, 명시적 request-wide `requestTransaction(...)` 호출은 `RequestContext.request.signal`을 전달해야 한다. `PrismaService<TClient>`는 lifecycle/transaction wrapper method를 소유하고 `PrismaServiceFacade<TClient>`는 생성된 delegate를 전달한다. 기본 `@Transaction()` 해석은 branded Prisma service/facade host만 선택하고 모호한 host는 명시적 accessor를 전달해야 하며, `$transaction(...)` 미지원은 `strictTransactions`를 활성화하지 않으면 rollback 원자성 없이 fallback한다. ALS host lookup을 사용할 수 없거나 lookup이 throw하면 `transactionContext: 'unavailable'`로 fail closed하고, shutdown은 `$disconnect()` 전에 활성 request 및 service/manual transaction boundary를 drain한다. 자동 primary/read-replica routing, 내장 transaction metric, ALS가 제공하는 공개 transaction ID는 package contract가 아니다.

Mongoose integration discoverability도 패키지 문서와 governed package-surface docs로 나뉜다. [`@fluojs/mongoose` 문서](../packages/mongoose/docs/README.ko.md)는 root `@fluojs/mongoose`의 Node.js `^24.11.0 || ^26.0.0` runtime boundary(`node:async_hooks`, `engines.node ^24.11.0 || ^26.0.0`), `MongooseModule.forRoot(...)` / `forRootAsync(...)`, 애플리케이션이 소유하는 concrete connection requirement와 `dispose(connection)` ownership, `MongooseAsyncModuleOptions<TConnection>` 및 `MongoosePlatformStatusSnapshotInput` 같은 exported option/status input type, lifecycle/session behavior, 서비스 `@Transaction()` session facade behavior, `create`, `find`, `findOne`, `aggregate`, `bulkWrite`를 위한 `MongooseConnection.model(...)` auto-session 지원, 지원되지 않는 `doc.save()` / raw model method의 `currentSession()` escape hatch, delegated `connection.transaction(...)` semantics, `strictTransactions`가 활성화되지 않았고 transaction API가 없을 때의 fail-open direct execution, `dispose(connection)` 전 fail-open 수동 `transaction(...)` callback drain, `MongooseConnection.createPlatformStatusSnapshot()` / `createMongoosePlatformStatusSnapshot(...)` diagnostics, `createMongooseProviders(...)`의 compatibility-only 역할을 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 애플리케이션 등록을 `MongooseModule.forRoot(...)` / `forRootAsync(...)`에 두고 provider helper는 수동 composition compatibility 용도로 남기는 namespace-facade policy 및 동일한 Node-only root-wrapper boundary를 담는다. [`docs/reference/package-chooser.ko.md`](./reference/package-chooser.ko.md)는 runtime-specific transaction-context adapter가 문서화되기 전까지 비 Node 런타임에서 애플리케이션 소유 raw Mongoose-compatible provider를 사용하도록 안내한다. [`docs/contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md)는 transaction lifecycle, readiness, shutdown 문서 parity를 관리한다.

JWT auth 및 NestJS migration discoverability는 패키지 문서, governed package-surface docs, migration map로 나뉜다. [`@fluojs/jwt` 문서](../packages/jwt/docs/README.ko.md)는 `JwtModule`, signing 및 verification provider, refresh-token storage/rotation 계약, optional `RefreshTokenStore.revokeByFamily(...)` 재사용 처리와 호환 가능한 `revokeBySubject(...)` fallback, root-import safety, `JwtPlatformStatusSnapshot`, `JwtStatusAdapterInput`, `createJwtPlatformStatusSnapshot(...)`, `createJwtPlatformDiagnosticIssues(...)` 같은 status/diagnostic export를 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 정식 `@fluojs/jwt` package responsibility 요약을 담고, [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 async-registration migration boundary를 기록한다. 지원되는 계약은 `JwtModule.forRootAsync({ inject, useFactory, global? })`입니다. `JwtModule.forRootAsync(...)`의 `inject`에 지정한 의존성은 JWT options provider가 resolve되기 전에 application module graph에 먼저 등록해야 하며, `useFactory`는 최종 `JwtVerifierOptions`를 반환합니다. 최상위 `global?`은 반환된 module의 가시성을 제어하며, `useFactory`가 반환하는 최종 `JwtVerifierOptions`와는 별개입니다. `JwtModule.forRootAsync(...)`는 NestJS dynamic-module `imports`, `useClass`, `useExisting`를 지원하지 않습니다. 이 field들은 받아서 무시하는 compatibility option이 아니라 options shape에 포함되지 않는 field입니다. `JwtModule.forRootAsync(...)`는 암묵적 module 또는 provider discovery를 지원하지 않습니다. Refresh-token learning path는 durable `rotate(...)`, consume-only 호환성, family-scoped replay 대응과 함께 `RefreshTokenService.issueRefreshToken(...)` 및 `RefreshTokenService.rotateRefreshToken(...)`가 storage-backed lifecycle을 완성하기 전에 `JwtModule` `refreshToken` 옵션과 durable `RefreshTokenStore`를 요구한다는 점을 포함한다.

Passport auth 및 NestJS migration discoverability는 [`@fluojs/passport` 문서](../packages/passport/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [cookie preset migration](./getting-started/migrate-passport-cookie-preset.ko.md)로 나뉜다. 패키지 문서는 `PassportModule.forRoot(...)` strategy registry wiring, `AuthGuard`, optional auth/scope decorator, Passport.js strategy bridge provider bundle, 하나의 registry를 소유하는 완성된 `CookieAuthModule.forRoot(...)` cookie preset recipe, 별도로 소유하는 writer용 `CookieManager.create(...)`, refresh-token preset, account-linking helper, 공개 auth metadata helper, `createPassportPlatformStatusSnapshot(...)`를 문서화하고, governed package surface는 `createPassportJsStrategyBridge(...)`를 namespace-facade 예외로 기록한다. migration companion은 명시적 `bridge.providers`, named `bridge.strategy` registration, `requestContext.principal`로 향하는 `mapPrincipal(...)` mapping을 요구한다. Bridge는 full NestJS Passport compatibility, middleware, sessions, serializers/deserializers, automatic strategy discovery를 제공하지 않고 implicit guards, principal mapping을 넘어서는 request augmentation, host middleware ownership도 추가하지 않는다. Session, serializer/deserializer, host 책임은 application-owned 상태로 남는다.

Email discoverability도 패키지 문서, governed package-surface docs, NestJS migration docs로 나뉜다. [`packages/email/README.ko.md`](../packages/email/README.ko.md) → [패키지 문서](../packages/email/docs/README.ko.md)는 `EmailModule.forRoot(...)` / `forRootAsync({ inject, useFactory, global? })`, `EmailService`, `EmailChannel`, `EMAIL_CHANNEL` provider의 기본 global visibility, 명시적인 `global: false` local-visibility opt-out, 지원하지 않는 NestJS `imports` / `useClass` / `useExisting` async-registration 형태, 직접 `EmailService` 전달, `@fluojs/notifications` channel 통합, queue-backed worker 등록, `stopping`/`stopped`/`failed` 상태에서 항상 적용되는 `EmailLifecycleError` 거부, `created`/`starting` 전달이 성공적인 bootstrap 검증을 기다리게 하는 opt-in `verifyOnModuleInit` gate와 이 옵션이 없으면 전달이 진행될 수 있다는 경계, caller-owned transport shutdown boundary, notification email field forwarding, 그리고 caller가 queue detail을 명시적으로 제공할 때만 queue metadata가 포함되는 platform status snapshot을 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 정식 `@fluojs/email` responsibility boundary를 기록한다. [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 애플리케이션이 소유한 이식 가능한 `EmailTransport`, factory가 소유하는 Node SMTP transport, 기존 호출자 소유 Nodemailer transporter를 구분하고, pre-rendered `EmailService.send(...)` 전달과 `payload.templateData`를 사용하는 renderer-backed `sendNotification(...)` 전달을 별도로 매핑한다.

Slack discoverability도 패키지 문서, governed package-surface docs, NestJS migration docs로 나뉜다. [`packages/slack/README.ko.md`](../packages/slack/README.ko.md) → [패키지 문서](../packages/slack/docs/README.ko.md)는 `SlackModule.forRoot(...)` / `forRootAsync(...)`, `inject`와 `useFactory`를 사용하는 injected-factory-only async registration, `global: false` local opt-out을 포함한 기본 global provider visibility, 직접 `SlackService` 전달, 명시적인 `SLACK_CHANNEL` notifications 통합, 여러 Slack client를 위한 app-owned composition, abort-signal 전파, lifecycle-gated send, optional `verify()`를 노출하는 transport를 위한 `verifyOnModuleInit` bootstrap 검증, `SlackTemplateRenderer` notification template rendering, platform status snapshot을 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 webhook-first Slack delivery에 대한 정식 `@fluojs/slack` responsibility boundary를 기록하고, [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 NestJS `imports` / `useClass` / `useExisting`, multi-client assumption, `isGlobal`에서 Slack injected factory, application graph 의존성 등록, 직접 `SlackService` 전달, `SLACK_CHANNEL`, `global?: boolean`으로 옮기는 migration boundary를 기록한다.

Discord discoverability도 패키지 문서, governed package-surface docs, NestJS migration docs로 나뉜다. [`packages/discord/README.ko.md`](../packages/discord/README.ko.md) → [패키지 문서](../packages/discord/docs/README.ko.md)는 `DiscordModule.forRoot(...)` / `forRootAsync({ inject, useFactory, global? })`, `global: false` local opt-out을 포함한 기본 global provider visibility, `DISCORD_CHANNEL` token, 의도적으로 private인 내부 provider helper/token, 직접 `DiscordService` 전달, `DISCORD_CHANNEL`을 통한 `@fluojs/notifications` channel 통합, lifecycle-gated send, factory-owned와 app-owned transport resource ownership, optional `verify()`를 노출하는 transport를 위한 `verifyOnModuleInit` bootstrap 검증, `DiscordTemplateRenderer` notification template rendering, webhook-first transport boundary, 그리고 `DiscordService.createPlatformStatusSnapshot()`과 `createDiscordPlatformStatusSnapshot(...)` 양쪽을 통한 status snapshot을 문서화한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 직접 `process.env`를 읽지 않는 webhook-first, transport-agnostic Discord delivery에 대한 정식 `@fluojs/discord` responsibility boundary를 기록하고, [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)는 NestJS async module/custom-provider assumption 및 `isGlobal`에서 Discord injected factory와 `global?: boolean`로 옮기는 migration boundary를 기록한다.

PlatformShell lifecycle exclusivity는 [`packages/runtime/docs/concepts/lifecycle.ko.md`](../packages/runtime/docs/concepts/lifecycle.ko.md), [`docs/architecture/platform-consistency-design.ko.md`](./architecture/platform-consistency-design.ko.md), [`docs/contracts/third-party-extension-contract.ko.md`](./contracts/third-party-extension-contract.ko.md), [`docs/contracts/platform-conformance-authoring-checklist.ko.md`](./contracts/platform-conformance-authoring-checklist.ko.md)에 동기화되어 있다. 정확히 하나의 `start()` 또는 `stop()` transition만 active일 수 있고 모든 overlap은 root-exported `PlatformLifecycleConflictError`와 `PLATFORM_LIFECYCLE_CONFLICT` metadata로 즉시 reject된다. Callback reentry도 임의의 await 이후 동일한 계약을 따르며 caller는 lifecycle work를 공유하거나 queue하지 말고 settlement 이후 명시적 retry를 조정해야 한다.

Application shutdown terminality는 [`packages/runtime/docs/concepts/lifecycle.ko.md`](../packages/runtime/docs/concepts/lifecycle.ko.md)와 [`docs/architecture/lifecycle-and-shutdown.ko.md`](./architecture/lifecycle-and-shutdown.ko.md)에 동기화되어 있다. 공개 `Application.state` 계약은 `bootstrapped`, `ready`, `closed`를 유지한다. `Application.close()`가 시작되면 성공한 teardown 전까지 기존 공개 lifecycle state를 유지하면서 `Application.get()`, `ApplicationContext.get()`, `Application.listen()`, `connectMicroservice()`, `startAllMicroservices()`를 위한 별도의 terminal operation gate를 동기적으로 닫는다. 실패한 close 시도는 이 gate를 다시 열지 않으며, 이후 close 호출은 완료된 runtime teardown phase를 건너뛰면서 adapter와 lifecycle-stage retry ownership을 보존한다. Container-managed `onDestroy()` hook은 terminal best-effort cleanup이다. 첫 disposal에서 materialize된 hook을 모두 시도하고, 실패한 hook만 이후 명시적 application 또는 context close에서 재시도하며, 성공한 hook은 다시 실행하지 않는다.

HTTP adapter raw-body portability discoverability도 testing package와 governed platform docs로 나뉜다. [`packages/testing/docs/guides/conformance.ko.md`](../packages/testing/docs/guides/conformance.ko.md)는 byte-sensitive payload를 위한 `HttpAdapterPortabilityHarness.create(...)`와 `assertPreservesExactRawBodyBytesForByteSensitivePayloads()`를 문서화한다. [`docs/contracts/platform-conformance-authoring-checklist.ko.md`](./contracts/platform-conformance-authoring-checklist.ko.md)는 HTTP adapter가 Unicode replacement, newline normalization, re-encoding 없이 정확한 `rawBody` byte를 보존해야 한다고 요구하며, [`docs/contracts/testing-guide.ko.md`](./contracts/testing-guide.ko.md)는 HTTP adapter byte preservation behavior가 바뀔 때 실행할 platform portability test와 governance command를 안내한다.

Bun adapter lifecycle 및 migration discoverability는 [`@fluojs/platform-bun` 문서](../packages/platform-bun/docs/README.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), website runtime/realtime guide로 나뉜다. 패키지 문서는 duplicate `listen()` idempotency, pre-listen realtime binding requirement, byte-exact raw-body 및 stale native handoff regression coverage, log/`process.exitCode`를 통한 signal-driven shutdown reporting, 동기 `createBunFetchHandler(...)` 사용법을 문서화한다. NestJS migration docs는 Bun fetch-style hosting이 late host mutation 또는 reflection metadata 가정을 되살리지 않는다고 기록하며, website guide는 `createBunFetchHandler(...)`가 동기임을 유지하면서 adapter-owned shutdown, raw fetch, `server.upgrade(...)` 제어가 realtime binding seam 밖에 남는다는 점을 맞춘다.

Deno adapter 자료는 아카이브입니다. `@fluojs/platform-deno`는 활성 워크스페이스에서 제거되었고 공개 버전 전체(18개, 최종 `2.0.2`)가 deprecated이며 이전 구현은 Git history와 npm tarball에 남습니다. 아카이브는 `packages/platform-deno/README.ko.md`, [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), website runtime adapter guide로 나뉜다. 기존 Deno 애플리케이션은 [Deno 이전 가이드](./getting-started/migrate-from-deno.ko.md)로 이전하세요. 아카이브 계약: Managed `listen()`은 `Deno.serve(...)`, bounded adapter close/drain, configured websocket upgrade를 소유한다. Factory는 명시적인 `shutdownRegistration`으로 받은 `createDenoShutdownSignalRegistration(...)` Deno signal callback을 설치하고 해제한다. 동기 `createDenoFetchHandler(...)`는 이미 bootstrap된 `app.dispatcher`를 받아 shared Web request parsing과 SSE framing을 보존하고 server를 시작하지 않으며 shutdown, signal, websocket upgrade를 주변 host에 남긴다. Managed startup은 `deno run --allow-net main.ts`를 사용하며 signal listener 등록에는 별도의 Deno permission이 필요하지 않다. Adapter 자체에는 environment 접근 권한이 필요하지 않으므로 `--allow-env=<keys>`는 애플리케이션 코드가 읽는 key로만 제한한다. Process signal을 소유하는 host는 host-owned lifecycle coordination을 선택하기 위해 `shutdownRegistration`을 생략하고 애플리케이션 shutdown을 조율해야 한다.

Cloudflare Workers adapter lifecycle 및 migration discoverability는 [`packages/platform-cloudflare-workers/README.ko.md`](../packages/platform-cloudflare-workers/README.ko.md) → [패키지 문서](../packages/platform-cloudflare-workers/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), website runtime/realtime guide로 나뉜다. 이 surface들은 직접 Factory adapter 경로, socket을 열지 않는 `listen()` dispatcher binding, Worker `fetch(request, env, ctx)` 및 `executionContext.waitUntil(...)` request/SSE/WebSocket tracking, frozen first-listen binding 전의 완전한 `CloudflareWorkersWebSocketModule` 등록, bounded `close()` drain behavior, drain 중 또는 close 이후 새 HTTP 및 WebSocket ingress에 대한 JSON `503` shutdown response, timed-out close가 나중에 settle된 뒤 lazy host가 recover되는 동작을 함께 맞춘다. Fetch-time `env` boundary는 [환경 가이드](../packages/platform-cloudflare-workers/docs/guides/environment.ko.md), NestJS migration map, website runtime guide에 명시적으로 반영됩니다. 별도로 사용할 수 있는 pre-registration 값은 `{ fromEnv }`로 bootstrap을 구성할 수 있지만, request-bound binding은 application-shaped 값이 provider method에 전달되기 전에 검증하고 좁혀야 합니다.

Release lane discoverability는 [`docs/contracts/release-governance.ko.md`](./contracts/release-governance.ko.md)가 관리한다. Stable patch, minor, major release는 `main`을 통해 흐르고, `tooling/release/verify-changeset-release-lane.mjs`는 PR CI와 release automation에서 stable Changesets metadata를 검증하며, canonical `pnpm verify:release-readiness`는 분리된 각 Vitest project를 `--maxWorkers=1`로 실행하고, README에 문서화되는 공개 CLI command/flag/starter/inspect/programmatic 추가에는 patch가 아니라 `minor` metadata가 필요하며, major changeset은 explicit maintainer approval과 consumer-facing migration note가 필요하다.

CLI와 Studio diagnostics discoverability는 CLI 패키지, Studio 패키지, governed tooling docs로 나뉜다. [`packages/cli/README.ko.md`](../packages/cli/README.ko.md) → [패키지 문서](../packages/cli/docs/README.ko.md)는 `@fluojs/cli`의 Node.js `^24.11.0 || ^26.0.0` compiler toolchain range, Node 20과 Node 22 upgrade path 및 지원하지 않는 Node 21/23/24.0–24.10/25/27+ line, monorepo-local starter dependency override를 제외하는 public `NewCommandRuntimeOptions` 경계, application-owned Vite manifest loading과 warning-free production hydration evidence를 포함하는 `--starter react-vite-ssr` Node.js + Fastify HTTP starter, `fluo inspect`의 기본 JSON 출력, `--timing` snapshot-plus-timing envelope, `--report` support artifact, `--mermaid` Studio delegation, `--output <path>` artifact write를 문서화한다. [`@fluojs/studio` 문서](../packages/studio/docs/README.ko.md)는 CLI-owned `fluo dev --studio` sidecar/viewer workflow, `@fluojs/studio`의 Node.js `^24.11.0 || ^26.0.0` tooling package range, Node dev-runner live MVP, Bun/Deno/Cloudflare Workers용 static/report fallback guidance, development-only 설치와 runtime dependency 설치 기대치, 패키징된 viewer fallback의 Node package-resolution, `body`, `headers`, `payload`, `rawBody`, `requestBody`, `responseBody`를 포함한 body-like payload field를 거부하는 live request event privacy validation, deterministic filtered Mermaid rendering, 기존 node ID를 변경하지 않고 Runtime이 내보내며 저장된 legacy artifact에만 parser fallback을 제공하는 명시적 `graphNodeId` route-to-graph correlation, 그리고 `isStudioLiveEvent(value)`, `StudioLiveEvent`, `StudioLiveSnapshot`, `StudioRequestTrace`를 포함한 public helper/type을 문서화한다. [`docs/reference/toolchain-contract-matrix.ko.md`](./reference/toolchain-contract-matrix.ko.md)는 named starter plan output을 포함한 정식 CLI scaffolding 및 inspect artifact output contract를 담고, 명시적 output mode가 없을 때 `--timing`이 JSON을 기본값으로 삼는다는 계약도 포함한다. [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)는 CLI Node.js runtime floor, inspect/timing/report ownership, Node-resolved packaged viewer asset, legacy standalone timing diagnostics 지원을 포함해 `@fluojs/cli` artifact emission과 `@fluojs/studio` live devtool/artifact viewing/rendering 사이의 package responsibility split을 기록한다.
`fluo inspect --report`는 bootstrap을 완료해야 하며, bootstrap이 실패하거나 멈추면 report artifact를 만들지 않는다.

Studio sidecar teardown ownership은 [`packages/cli/docs/guides/diagnostics.ko.md`](../packages/cli/docs/guides/diagnostics.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에서 동기화된다. 반복되거나 동시에 호출된 `StudioSidecar.close()`는 하나의 결정적인 shutdown을 공유하고, 추적 중인 SSE response는 기존의 명시적 종료 동작을 유지하며, active authenticated runtime ingestion을 처리하는 socket만 닫기 때문에 client가 incomplete body를 열어 두어도 CLI shutdown이 대기 상태로 남지 않는다. 완료된 일반 요청은 이 ingestion ownership set 밖에 유지된다.

Studio는 자체 Node.js `^24.11.0 || ^26.0.0` engine 계약을 선언합니다. `@fluojs/studio`는 `@fluojs/runtime`에 의존하지 않으며 Runtime은 package-wide `engines.node` 범위를 선언하지 않습니다. Studio는 `@fluojs/diagnostics`의 런타임 중립적인 snapshot, diagnostic, timing 선언을 사용합니다.

아카이브된 Deno signal-close failure status(제거된 `@fluojs/platform-deno`, 최종 `2.0.2`)입니다. `createDenoShutdownSignalRegistration(...)`은 signal로 트리거된 애플리케이션 close 실패를 log한 뒤 swallow하며 exit status를 설정하지 않습니다. Failure-status propagation 또는 forced termination이 필요한 배포 환경은 `shutdownRegistration`을 생략하고 signal과 shutdown을 직접 조율해야 합니다.

## HTTP Portability Harness Contract

전체 listener-style HTTP portability suite는 [Platform Conformance Authoring Checklist](./contracts/platform-conformance-authoring-checklist.ko.md)에서 확인할 수 있습니다. 커스텀 어댑터 테스트는 `HttpAdapterPortabilityHarness.create(...)`를 사용하며 canonical 순서는 다음과 같습니다: `assertSupportsCustomHttpRouteMethods()`, `assertSupportsSingleByteRanges()`, `assertSupportsHttpErrorRepresentations()`, `assertDoesNotCommitAbortedHttpErrorRepresentations()`, `assertPreservesMalformedCookieValues()`, `assertSupportsPortableResponseCookies()`, `assertPreservesRawBodyForJsonAndText()`, `assertPreservesExactRawBodyBytesForByteSensitivePayloads()`, `assertExcludesRawBodyForMultipart()`, `assertDefaultsMultipartTotalLimitToMaxBodySize()`, `assertSupportsSseStreaming()`, `assertSettlesStreamDrainWaitOnClose()`, `assertReportsConfiguredHostInStartupLogs()`, `assertReportsHttpsStartupUrl(...)`, `assertRemovesShutdownSignalListenersAfterClose()`입니다. Error representation에는 `createErrorRepresentationBootstrapOptions`를 쓰고 HTTPS에는 test-owned `TEST_TLS_CERTIFICATE`와 `TEST_TLS_PRIVATE_KEY`를 사용합니다.

## Cron Migration Option Boundary

실행 중첩과 distributed-lock 소유권은 [스케줄링](./guides/scheduling.ko.md)을 참고하세요.

Cron NestJS migration surface는 NestJS `timeZone`을 fluo `timezone`으로 바꿔야 한다는 점을 기록합니다. `waitForCompletion`은 fluo에 직접 대응하는 option이 없으며 scheduler protection과 in-process running guard가 같은 task instance의 overlapping tick을 queue하지 않고 항상 건너뜁니다. NestJS overlap에 의존한 작업은 application-owned queue나 worker로 옮겨야 하고, application instance 사이의 exclusion에는 여전히 Redis distributed locking이 필요합니다.

## Cron Scheduler Handle Retention

Cron dynamic scheduling contract는 [`packages/cron/docs/guides/scheduling.ko.md`](../packages/cron/docs/guides/scheduling.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에서 정렬됩니다. Task를 disable 또는 remove할 때 scheduler handle은 `stop()`이 성공한 뒤에만 지워집니다. Stop failure는 log와 `false` result로 관찰할 수 있고 retry를 위해 handle을 registry에 유지합니다. 실패한 disable은 logically disabled 상태를 유지하고, 실패한 removal은 registry에 남습니다. Shutdown도 같은 ownership 규칙을 따르므로 첫 shutdown cleanup 시도 뒤에 남은 handle은 다음 shutdown lifecycle hook에서 재시도하고 성공한 뒤에만 지웁니다.

## Cron Post-Task Release Deadline

Cron shutdown contract는 [`packages/cron/docs/concepts/shutdown.ko.md`](../packages/cron/docs/concepts/shutdown.ko.md), [`docs/architecture/lifecycle-and-shutdown.ko.md`](./architecture/lifecycle-and-shutdown.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에서 정렬됩니다. Task-finally Redis release와 즉시 이어지는 stopped-state retry는 shutdown 시작 시 설정된 deadline의 남은 시간만 사용합니다. Late task settlement는 deadline을 재설정하지 않으며, release를 확인하지 못한 local ownership은 platform status snapshot에 계속 노출됩니다.

## Cron Race Safety

Cron lifecycle contract는 committed scheduler handle token으로 callback을 gate하고 shutdown이 시작되면 tick admission을 닫습니다. Provisional replacement handle은 이전 handle이 stop되기 전에 실행할 수 없고 retired handle이 queue한 callback은 무시되며, 성공한 Redis acquisition마다 서로 다른 lease token을 받아 stale release가 같은 configured owner identity로 생성된 새 lease를 삭제하지 못합니다.

## HTTP Catch-All Decision

[`docs/architecture/http-catch-all-route-grammar.ko.md`](./architecture/http-catch-all-route-grammar.ko.md)는 catch-all 도입을 유예한다. `@fluojs/http`는 literal 및 full-segment `:param` route segment만 계속 허용하고, `@fluojs/react/client`의 실제 anchor는 client route grammar를 만들지 않으면서 명시적인 server route로 일반 full-document fallback을 제공한다. 재검토에는 HTTP-owned syntax, `static > param > catch-all` ordering, string params, OpenAPI policy, adapter parity, native fast path 결정, performance evidence가 필요하다.

## HTTP Error Representation Decision

채택된 [HTTP error representation decision](./architecture/http-error-representations.ko.md)은
classification, `Accept` negotiation, status/header, request scope, `HEAD`, abort, commit ownership을
`@fluojs/http`에 유지한다. Application은 `errorRepresentation.html`을 등록할 수 있고 canonical JSON은
default, wildcard/tie winner, 406 fallback, one-shot provider-failure fallback으로 유지된다.
`@fluojs/react`는 `createReactErrorRepresentationProvider(...)`를 통해 application error document를
buffer할 수 있지만 route를 match하거나 page policy를 조회하거나 HTTP outcome을 override하지 않는다.

## React Render Policy Decision

채택된 [React render policy decorator decision](./architecture/react-render-policy-decorators.ko.md)은
`@Router(...)` class와 `@Path(...)` method를 위한 `@PageLayout(...)`,
`@SuspenseFallback(...)` component-reference metadata를 추가합니다. Base-to-derived class layout이
base-to-derived method layout보다 먼저 compose되고 가장 가까운 fallback이 우선하며 invalid 또는 duplicate
declaration은 bootstrap 중 실패합니다. Configured application `ReactPageRenderer`만 HTTP matching 이후
resolved policy를 consume합니다. URL matching, not-found handling, HTTP error, shell failure, request abort,
post-shell recoverable error는 기존 owner와 phase를 유지합니다.

후속 [React page render policy decision](./architecture/react-page-render-policies.ko.md)은 synchronous
request-aware `@PageMetadata(...)` factory와 bounded title/meta/link resolution, ordinary React element
creation을 채택합니다. `<meta>` identity는 존재하는 `name` 또는 `property` attribute와 그 값으로 정하며
`content`는 identity에 포함하지 않으므로, 같은 identity의 later descriptor가 earlier descriptor를
대체합니다. Factory는 active request, optional request id, request-scope container를 받지만 response
authority는 받지 않으며 matched application renderer만 이를 consume합니다. Generic page error
presentation과 page-local not-found presentation은 거부한다. 후속 HTTP-owned application seam은 HTTP
classification 이후에만 optional React-produced document를 선택할 수 있으므로 unmatched request,
handler-thrown `NotFoundException`, SSR diagnostic phase, Vite asset discovery, inline serialization은 기존
owner와 boundary를 유지한다.

## React RSC Graduation Gate

Canonical [React RSC graduation policy](./contracts/react-rsc-graduation.ko.md)는 maintainer-approved
evidence가 React/renderer stability, manifest 및 Server Function transport compatibility,
browser/server separation, SSR/CSR/prerendering, hydration mismatch recovery, safe transfer rule,
HTTP route 및 #2506 navigation ownership, dual-import test, bilingual docs, Changesets intent를 다룰
때까지 `@fluojs/react/rsc`를 unavailable 상태로 유지합니다. Graduation은 stable root RSC export를
추가하지 않습니다. 승인 후 `@fluojs/react/experimental/rsc`는 문서화된 deprecation window 동안
테스트되는 re-export로 남습니다.

## CLI 명령 어휘와 Migration Transform Token

CLI 명령 contract는 [`packages/cli/docs/reference/api.ko.md`](../packages/cli/docs/reference/api.ko.md)와
[`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에서
확인합니다. `fluo doctor`, `fluo info`, `fluo analyze`는 read-only이며 dependency install이나 CLI
self-update를 수행하지 않습니다. Help, version, `--dry-run` 경로는 update check를 건너뜁니다.
`fluo upgrade`는 latest-version 및 migration 안내를 출력하지만 read-only가 아닙니다. 이 명령과
다른 interactive non-preview 명령은 npm dist-tag 확인 뒤 CLI update를 제안할 수 있고, 명시적
승인이 있을 때만 package-manager global CLI install을 실행합니다.

`--only`와 `--skip`의 정식 vocabulary는 `imports`, `injectable`, `scope`, `bootstrap`,
`testing`, `tsconfig`입니다. Legacy `inject-params`와 `tests`는 기존 script의 input으로만
허용됩니다. 성공한 `--json` report는 `schemaVersion: 1`을 사용하고 `transforms`와 파일별
`appliedTransforms`에 canonical transform token을 보존하므로 input alias가 report contract를
바꾸지 않습니다.

## Studio Static-Graph Limits

Studio static-graph limit과 public helper discoverability는 [`@fluojs/studio` 문서](../packages/studio/docs/README.ko.md), [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)로 나뉩니다. successful bootstrap 뒤 file-first inspection은 보고된 platform component, 그 dependencies, `routes`가 담긴 `PlatformShellSnapshot`을 내보내며, Node live Studio가 런타임에 만드는 compiled module/provider graph는 만들지 않습니다. `@fluojs/studio`는 유일한 public helper/type import이고 `@fluojs/studio/contracts`는 제거됩니다. 새로 저장하는 artifact에는 `fluo inspect <module-path> --report --output <path>`를 사용하며, raw snapshot과 timing reader는 계속 지원합니다. Non-Node fallback workflow는 inspect/static artifact를 생성하고 열며 live sidecar event를 약속하지 않습니다. Compiled DI graph가 필요한 workflow는 `fluo dev --studio`를 사용하는 지원되는 Node live 경로에 유지합니다.

## File Structure

| Path | Role |
| --- | --- |
| `docs/CONTEXT.md` | 저장소용 기본 AI 오리엔테이션 요약. |
| `docs/architecture/` | 프레임워크 아키텍처 사실, 실행 모델, 플랫폼 설계, 라이프사이클 경계를 설명한다. |
| `docs/contracts/` | 거버넌스 규칙, 릴리스 정책, 저작 제약, conformance 기대치를 설명한다. |
| `docs/guides/` | AI 대상 안티패턴 및 의사결정 참조 문서를 제공한다. |
| `docs/getting-started/` | 일반적인 시작 경로에 대한 부트스트랩 및 설정 사실을 정리한다. |
| `docs/reference/` | 조회 중심 표, 용어집, 패키지 매트릭스, 지원 현황 스냅샷을 제공한다. |

## Terminus Health와 Readiness

Dependency health에는 `@fluojs/terminus`의 `TerminusModule`을 import하고, 독립 probe는 `TerminusModule.forRoot({ indicators })`에서 `XHealthIndicator.create(options)`로 등록합니다. Memory와 disk probe는 `@fluojs/terminus/node`에서만 import합니다. Prisma, Drizzle, Redis DI provider factory는 Terminus가 `indicatorProviders`를 통해 해당 dependency를 resolve해야 할 때만 유지합니다. Runtime 소유 기본 endpoint에는 `HealthModule.forRoot(...)`를 사용합니다. Canonical response, readiness, timeout-settlement, ownership 계약은 [`docs/contracts/health-and-readiness.ko.md`](./contracts/health-and-readiness.ko.md)입니다.

## Cron Scheduling Migration

Scheduling migration contract는 [`packages/cron/docs/guides/nestjs-migration.ko.md`](../packages/cron/docs/guides/nestjs-migration.ko.md), [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md), [`docs/contracts/nestjs-parity-gaps.ko.md`](./contracts/nestjs-parity-gaps.ko.md)에 걸쳐 있습니다. `@fluojs/cron`은 `timezone`을 지원하지만 NestJS `utcOffset`, `unrefTimeout`, `disabled`, `threshold`, `initialDelay`은 지원하지 않습니다. Absolute-time `@Cron(Date)` / `@Cron(DateTime)` plan과 disabled/category-specific schedule, threshold/recovery policy는 application-owned로 유지합니다. Named interval/timeout decorator는 `(ms, { name })`로 바꾸고, async schedule configuration은 동기 `CronModule.forRoot(...)` 전에 해석하며, 필요하면 `global: true`를 명시하고 NestJS category switch를 기대하지 마세요.

## Studio Runtime Bridge

Studio bridge discoverability는 [`packages/runtime/docs/guides/studio.ko.md`](../packages/runtime/docs/guides/studio.ko.md)와 [`docs/reference/package-surface.ko.md`](./reference/package-surface.ko.md)에 나뉘어 있습니다. package integration은 `@fluojs/runtime/devtools`에서 `StudioDevtoolsRuntime`, `StudioDevtoolsRuntimeTransport`, `StudioLiveEvent`를 import하고, host-owned bridge를 `FluoFactory.create`, 또는 `FluoFactory.createApplicationContext`의 `studioDevtools`로 전달합니다. delivery는 observational이므로 synchronous transport throw와 async rejection은 애플리케이션 동작을 바꾸지 않습니다. explicit bridge는 CLI-injected Studio configuration보다 우선하며, bridge와 injected configuration이 모두 없으면 Studio는 비활성 상태로 남습니다.

## Fastify `RequestContext` 네이티브 객체

[`@fluojs/platform-fastify`](../packages/platform-fastify/docs/guides/native.ko.md)는 `RequestContext`의 의도적인 비대칭 native 객체를 문서화합니다. `context.request.raw`는 Node.js `IncomingMessage`이고 `context.response.raw`는 `FastifyReply`입니다. Controller 코드는 기본적으로 이식 가능한 `FrameworkRequest`와 `FrameworkResponse` 작업을 사용해야 합니다. Adapter에는 typed Fastify-native request accessor가 없으므로 shared code가 안전하지 않은 `unknown` cast에 의존하면 안 됩니다. 전체 NestJS 마이그레이션 안내는 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에 있습니다.

## Navigation

| Need | Read first | Follow with |
| --- | --- | --- |
| Passport refresh-token module 소유권과 alias visibility | [`packages/passport/docs/guides/refresh.ko.md`](../packages/passport/docs/guides/refresh.ko.md) | [인증 가이드](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/auth.mdx) 및 `packages/passport/src/refresh/refresh-token.ts` |
| [`@fluojs/email`](../packages/email/README.ko.md) NestJS 마이그레이션 | [`packages/email/docs/guides/nestjs-migration.ko.md`](../packages/email/docs/guides/nestjs-migration.ko.md) | `docs/getting-started/migrate-from-nestjs.ko.md` 및 [전송 방식과 소유권](./guides/email-delivery.ko.md) |
| 저장소 정체성과 위반 불가 규칙 확인 | `docs/CONTEXT.md` | `docs/contracts/behavioral-contract-policy.md` |
| 아키텍처 모델, 요청 흐름, 런타임 경계 확인 | `docs/architecture/architecture-overview.md` | `docs/reference/glossary-and-mental-model.md` |
| HTTP catch-all grammar 결정과 재검토 gate 확인 | `docs/architecture/http-catch-all-route-grammar.ko.md` | 활성 explicit-route contract는 [`packages/http/docs/guides/routing.ko.md`](../packages/http/docs/guides/routing.ko.md) 및 [`packages/react/docs/reference/decorators.ko.md`](../packages/react/docs/reference/decorators.ko.md) |
| HTTP JSON/HTML error representation ownership와 negotiation 확인 | `docs/architecture/http-error-representations.ko.md` | `docs/architecture/error-responses.ko.md`, [`packages/http/docs/guides/error-responses.ko.md`](../packages/http/docs/guides/error-responses.ko.md), [`packages/react/docs/guides/error-documents.ko.md`](../packages/react/docs/guides/error-documents.ko.md) |
| HTTP conditional cache validator와 byte-range 동작 확인 | `docs/architecture/http-runtime.ko.md` | `docs/contracts/testing-guide.ko.md`, [`@fluojs/http` 문서](../packages/http/docs/README.ko.md), [`packages/testing/docs/reference/api.ko.md`](../packages/testing/docs/reference/api.ko.md) |
| NestJS 응답 쿠키 migration과 portable adapter contract 확인 | `docs/getting-started/migrate-from-nestjs.ko.md` | `setCookie`, `clearCookie` 동작은 [`packages/http/docs/guides/response-cookies.ko.md`](../packages/http/docs/guides/response-cookies.ko.md)에서 확인 |
| 패키지 계열 조회 또는 런타임 범위 확인 | `docs/reference/package-surface.md` | 선택 로직이 필요하면 `docs/reference/package-chooser.md` |
| serialization decorator metadata, 상속, NestJS `class-transformer` migration 확인 | [`packages/serialization/docs/concepts/serialization.ko.md`](../packages/serialization/docs/concepts/serialization.ko.md) | `docs/getting-started/migrate-from-nestjs.ko.md` 및 `docs/contracts/nestjs-parity-gaps.ko.md` |
| validation mapped DTO import 또는 OpenAPI validation projection 확인 | [`packages/validation/docs/guides/issues.ko.md`](../packages/validation/docs/guides/issues.ko.md) 및 [`packages/openapi/docs/guides/schemas.ko.md`](../packages/openapi/docs/guides/schemas.ko.md) | `@fluojs/validation/mapped-types`, `docs/getting-started/migrate-from-nestjs.ko.md`, `docs/architecture/openapi.ko.md` |
| i18n ecosystem bridge compatibility와 migration boundary 확인 | `docs/reference/i18n-ecosystem-bridges.ko.md` | third-party bridge 작성 시 `docs/contracts/third-party-extension-contract.ko.md` |
| behavioral guarantee, Changesets 릴리스 흐름, 버전 정책 확인 | `docs/contracts/behavioral-contract-policy.md` | `docs/contracts/release-governance.md` |
| 테스트 요구사항과 canonical fluo TDD ladder 확인 | `docs/contracts/testing-guide.md` | [`packages/testing/docs/guides/testing-strategy.ko.md`](../packages/testing/docs/guides/testing-strategy.ko.md) |
| 공개 API 작성 기준과 문서화 기준 확인 | `docs/contracts/public-export-tsdoc-baseline.md` | `docs/contracts/platform-conformance-authoring-checklist.md` |
| CLI inspect output mode와 artifact ownership 확인 | `docs/reference/toolchain-contract-matrix.ko.md` | [`packages/cli/docs/guides/inspection.ko.md`](../packages/cli/docs/guides/inspection.ko.md) 및 `docs/reference/package-surface.ko.md` |
| 부트스트랩 경로나 시작 순서 사실 확인 | `docs/getting-started/quick-start.md` | `docs/architecture/lifecycle-and-shutdown.md` |
| JWT `iat` 검증과 verifier 마이그레이션 의미론 | `docs/architecture/auth-and-jwt.ko.md` | `JwtService.verify(token, policy?)`의 정규화된 `JwtPrincipal`과 호출별 검증 options를 `policy`로 전달하는 방법은 [`packages/jwt/docs/reference/options.ko.md`](../packages/jwt/docs/reference/options.ko.md)에서 확인합니다. |
| NestJS throttler 마이그레이션 경계 | `docs/getting-started/migrate-from-nestjs.ko.md` | [`packages/throttler/docs/guides/nestjs-migration.ko.md`](../packages/throttler/docs/guides/nestjs-migration.ko.md) |

JWT async-registration 정정: `JwtModule.forRootAsync({ inject, useFactory, global? })`는 지원되는 typed configuration만 받으며 NestJS `imports`, `useClass`, `useExisting`에는 dynamic-module 의미가 없습니다. 추가 JavaScript object property는 runtime에서 읽지 않을 뿐 validate하거나 reject하지 않습니다. injected dependency는 global로 visible한 module export 또는 `JwtRuntimeModule`이 resolve할 수 있는 application graph의 bootstrap runtime provider에서 와야 합니다. ordinary sibling 또는 parent module의 export만으로는 충분하지 않으며, `AuthModule.providers`에만 local인 provider는 JWT options provider에서 보이지 않습니다.

Bearer JWT preset failure boundary: `BearerJwtStrategy`는 `JwtExpiredTokenError`만 `AuthenticationExpiredError`로, `JwtInvalidTokenError`만 `AuthenticationFailedError`로 매핑하고 각 cause를 보존합니다. `JwtConfigurationError`와 verifier-provider infrastructure error는 변경 없이 전파하므로 `AuthGuard`는 credential failure에만 `401 Unauthorized`를 생성합니다. 구속력 있는 계약은 [`docs/architecture/auth-and-jwt.ko.md`](./architecture/auth-and-jwt.ko.md)와 `packages/passport/src/bearer/bearer-jwt.ts`입니다.

JWT 모듈 예제는 `JwtModule.forRootAsync(...)`보다 먼저 `ConfigModule.forRoot()`와 global `AuthPersistenceModule`을 import합니다. 이 persistence module은 `REFRESH_TOKEN_STORE` 및 `CREDENTIALS_VERIFIER`를 export하고, 이어서 `AuthModule`이 `AuthService`와 `AuthController`를 local로 등록합니다. 마이그레이션 경계는 [NestJS 마이그레이션 안내](./getting-started/migrate-from-nestjs.ko.md)를 참고하세요.

Queue producer migration discoverability는 [`packages/queue/docs/guides/nestjs-migration.ko.md`](../packages/queue/docs/guides/nestjs-migration.ko.md)와 [`docs/getting-started/migrate-from-nestjs.ko.md`](./getting-started/migrate-from-nestjs.ko.md)에 나뉜다. NestJS Bull/BullMQ의 `@InjectQueue(...)`와 `queue.add(name, payload)`는 `@Inject(getQueueToken(scope?))`, 좁은 `Queue` facade, `queue.enqueue(new JobClass(...))`로 바꾼다. Worker dispatch는 job-name 문자열이나 payload shape가 아니라 `@QueueWorker(JobClass, options?)`로 등록한 정확한 constructor를 사용하므로 producer는 같은 exported `JobClass`를 instance화해야 하며 plain object와 복사한 class 선언은 type-check를 통과해도 runtime에서 거부된다.

## Notifications Queue Cancellation

`NotificationsQueueContext.signal`은 모든 notification queue handoff에 대해 호출자가 소유한 `AbortSignal`을 전달합니다. 이미 abort된 signal은 single enqueue, native `enqueueMany`, 또는 각 sequential fallback enqueue가 시작되기 직전에 즉시 거부됩니다. adapter가 같은 live signal을 받은 뒤에는 listener 등록·정리와 queue별 mid-flight cancellation policy를 adapter가 소유합니다. bulk dispatch는 adapter가 제공하면 native `enqueueMany`를 사용하고, 제공하지 않으면 sequential `enqueue`로 fallback합니다. abort 뒤에는 fallback이 남은 queue handoff를 수행하지 않습니다.

<!-- notifications-queue-cancellation-contract: signal=live;pre-abort=before-handoff;mid-flight=adapter-owned;listener-cleanup=adapter-owned;bulk=native-or-sequential;fallback=stop-after-abort -->

## GraphQL Field Resolver DTO Inputs

`@fluojs/graphql`의 code-first object field resolver는 `@FieldResolver({ input: InputDto })`와 `@Args(index?)`로 GraphQL argument를 바인딩할 수 있다. `InputDto`의 각 `@Arg(...)` field는 GraphQL argument가 되고, framework는 root operation과 동일한 `BAD_USER_INPUT` error contract로 DTO를 materialize 및 validate한다. `@Args()`, `@Parent()`, `@Context()`는 서로 다른 explicit zero-based method index를 바인딩하며, index 충돌은 즉시 실패한다. `@FieldResolver({ input })`에는 `@Args()`가 필요하고 `@Args()`에는 `input`이 필요하며, 세 binding 모두 root operation에서는 유효하지 않다. Request-scoped root resolver와 field resolver는 HTTP 및 subscription execution에서 하나의 operation container를 공유하지만 schema-first field-resolver attachment는 계속 지원하지 않는다.

## HTTP Conditional Request Contract

[`docs/architecture/http-runtime.ko.md`](./architecture/http-runtime.ko.md)는 canonical conditional-request lifecycle contract이다. 이 문서는 명시적인 `ConditionalRequestResolver` representation-existence result, 평가 전 application/module middleware와 guard ordering, RFC validator precedence, 독립적인 `@Head` routing, framework-managed `HEAD` body suppression, custom-writer ownership을 정의한다. [`packages/http/docs/guides/conditional-requests.ko.md`](../packages/http/docs/guides/conditional-requests.ko.md), [`packages/runtime/docs/guides/http-features.ko.md`](../packages/runtime/docs/guides/http-features.ko.md), [`packages/testing/docs/reference/api.ko.md`](../packages/testing/docs/reference/api.ko.md)는 지원하는 resolver, bootstrap, real-listener conformance API를 나열한다.

## Mongoose 트랜잭션 문서 저장

NestJS Mongoose 마이그레이션과 트랜잭션 의미론은 [트랜잭션 문맥 계약](./architecture/transactions.ko.md)과 [NestJS → fluo 마이그레이션 맵](./getting-started/migrate-from-nestjs.ko.md)에 문서화합니다. `MongooseConnection.model(...)` facade 작업은 지원되는 메서드에 ambient session을 병합합니다. `MongooseConnection.saveDocument(...)`는 기존 document의 opt-in 경로로 native save option과 document identity를 보존하고 ambient session 없이는 fail-closed하며 direct `doc.save()`는 변경하지 않습니다.

## Mongoose API 통합

`@fluojs/mongoose`의 애플리케이션 등록 경로는
`MongooseModule.forRoot(...)` 또는 `MongooseModule.forRootAsync(...)` 하나입니다.
model/session/transaction 접근에는 `MongooseConnection`을 주입하세요. 수동
`createMongooseProviders(...)`와 패키지 `MongooseTransactionInterceptor`
export는 제거되었으며, request-wide interception은
`RequestContext.request.signal`을 `requestTransaction(...)`에 전달하는
애플리케이션 소유 코드입니다.

## Anti-Patterns at a Glance

- `experimentalDecorators` 또는 `emitDecoratorMetadata`를 활성화하는 것, fluo의 표준 데코레이터 기준을 깨뜨린다.
- 패키지 코드 안에서 `process.env`를 읽는 것, environment isolation을 깨뜨리고 `@fluojs/config`를 우회한다.
- 문서화된 adapter seam 없이 플랫폼 패키지를 배포하는 것(HTTP transport에서는 `HttpApplicationAdapter`), 런타임 이식성과 conformance를 깨뜨린다.
- TSDoc 없이 공개 export를 노출하는 것, 패키지 계약과 리뷰 가능성을 약화한다.
- major bump 없이 `1.0+`의 문서화된 동작을 변경하는 것, release governance를 위반한다.

전체 안티패턴 목록 경로: `docs/guides/anti-patterns.md`.

## Email queue batch 계약

Producer는 `getQueueToken(scope?)`으로 좁은 `Queue`의 `enqueueMany(entries)` API를 주입받습니다. 순서가 있는 `QueueEnqueueManyEntry` 값은 하나의 등록된 BullMQ queue를 대상으로 해야 하며, Queue는 한 번의 atomic `addBulk(...)` persist 전에 검증하고 입력 순서대로 ID를 반환하며 각 entry의 `deduplicationKey`를 보존합니다. `@fluojs/email/queue` notification adapter는 parallel `enqueue(...)` 호출 대신 이 seam에 bulk 전달을 위임하고, single-job `enqueue(job, options?)` 계약은 바뀌지 않습니다.

## Notifications 상태 계약

`@fluojs/notifications`는 platform status에서 구성된 publisher infrastructure와 활성화된 lifecycle publication을 구분합니다.

Lifecycle publisher는 channel resolution, queue job, generated identity, provider delivery에 쓰이는 별도 snapshot dispatch envelope을 수정할 수 없는 immutable observer snapshot을 받습니다.

### Notifications lifecycle 내장 표현

| 인터페이스 | 불변 필드 |
| --- | --- |
| `NotificationSnapshotDate` | `kind: 'Date'`, `epochMilliseconds: number \| null` |
| `NotificationSnapshotMap<TKey, TValue>` | `kind: 'Map'`, `entries` |
| `NotificationSnapshotRegExp` | `kind: 'RegExp'`, `source`, `flags`, `lastIndex` |
| `NotificationSnapshotSet<TValue>` | `kind: 'Set'`, `values` |
| `NotificationSnapshotUrl` | `kind: 'URL'`, `href` |
| `NotificationSnapshotUrlSearchParams` | `kind: 'URLSearchParams'`, `query` |
| `NotificationSnapshotArrayBuffer` | `kind: 'ArrayBuffer'`, `byteLength`, `bytes` |
| `NotificationSnapshotArrayBufferView` | `kind: 'ArrayBufferView'`, `view`, `byteOffset`, `byteLength`, `bytes` |

<!-- notifications-status-contract: health=eventPublisherConfigured;operationMode=eventPublicationEnabled;dependencies=eventPublicationEnabled;externalOwnership=eventPublicationEnabled;configured-but-disabled-no-channels=degraded -->

## Canonical HTTP Factory migration

HTTP 생성은 `FluoFactory.create(AppModule, { adapter })` → `app.listen()` → `app.close()`를 사용합니다. Owner는 [bootstrap protocol](./getting-started/bootstrap-paths.ko.md), [lifecycle 계약](./architecture/lifecycle-and-shutdown.ko.md), [runtime HTTP 팩토리 가이드](../packages/runtime/docs/guides/http-factory.ko.md)이며 제거 import·logger·middleware·signal·실패 정책은 [migration guide](./getting-started/migrate-http-factory.ko.md)를 따릅니다. 근거는 runtime `factory-lifecycle.test.ts`/`factory-public-types.test.ts`, Node `factory-signals.test.ts`, CLI `factory-scaffold.test.ts`, `tooling/governance/runtime-shutdown-terminality.test.ts`입니다.

## Node Adapter Creation

Raw Node adapter 생성은 [package README](../packages/platform-nodejs/README.ko.md)의 `NodeHttpApplicationAdapter.create(options)`를 따릅니다. Compression·multipart를 포함하는 단일 options 경로와 삭제된 factory/type alias는 [마이그레이션](./getting-started/migrate-node-adapter-create.ko.md)에 있습니다. `packages/platform-nodejs/src/adapter-create.test.ts`, `src/published-declaration-surface.test.ts`, `packages/cli/src/new/scaffold.test.ts`가 listener·DI identity·배포 import·생성 코드를 검증하고 `tooling/governance/node-adapter-creation.test.ts`가 discoverability/enforcement/regression companion 요구를 검증합니다.

## JWT Refresh Ownership

[Auth & JWT 계약](./architecture/auth-and-jwt.ko.md)은 refresh crypto, configuration, store, rotation state를 `JwtModule`에 할당합니다. [JWT 갱신 가이드](../packages/jwt/docs/guides/refresh.ko.md)와 [Passport 갱신 가이드](../packages/passport/docs/guides/refresh.ko.md)는 하나의 HTTP 경로를 정의합니다. `JwtModule.forRoot({ global: true, refreshToken: ... })`, `RefreshTokenModule.forRoot()`, 그리고 `@UseAuth('refresh-token')` 순서입니다. `tooling/governance/jwt-passport-refresh-ownership.test.ts`는 실제 DI identity, refresh exchange 동작, JWT refresh 설정이 누락된 mutation을 검증합니다.

## Progressive native HTTP forms

[Progressive form 계약](./contracts/react-progressive-forms.ko.md)은 기존 provider의 `useForm`과 root의
`ReactModule.formResult`를 하나의 native HTTP 경로로 연결합니다. DTO/guard/interceptor,
request scope, status/error는 HTTP가 계속 소유하며 native POST/303/GET을 유지합니다.
`saved`와 follow-up read 실패, validation/auth와 uncertain persistence를 구분하고
`retryRead()`는 GET만 수행합니다. busy activation은 skip하며 자동 POST retry/replay는 없습니다.
자동 form refresh는 다른 form의 input/error/focus와 shell을 유지하고 기존 명시적
`useRouter().refresh()`의 승인 후 page reset 의미는 바꾸지 않습니다.

## Navigation permission

Dirty/pending 보호의 canonical 진입은 기존 provider의 `useNavigationGuard({ when })`입니다. 승인 전 GET/prefetch adoption/form 취소가 없고 현재 token만 stay/proceed합니다. Guard-only provider도 tagged history를 복원하지만 untagged/cross-document는 native 경계입니다. Session 철회가 decision UI보다 우선하며 draft 영속 저장을 하지 않습니다. Explicit refresh의 page-local reset과 form refresh 보존을 구별하세요.

[Owning navigation 계약](./contracts/react-navigation-payload.ko.md#navigation-permission) → [React API owner](../packages/react/docs/concepts/navigation-protocol.ko.md#navigation-permission) → [migration](./getting-started/migrate-react-navigation-guards.ko.md) → example 및 packaged starter의 guard browser 경로를 확인하세요.
