# NestJS Parity Map

앱 소유와 모듈 소유 이메일 transport의 차이는 [이메일 전송](../guides/email-delivery.ko.md)을 참고하세요.

<p><strong><kbd>한국어</kbd></strong> <a href="./nestjs-parity-gaps.md"><kbd>English</kbd></a></p>

> **Deno: 제거됨.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, CLI Deno 대상을 활성 워크스페이스에서 제거했습니다([#3938](https://github.com/fluojs/fluo/issues/3938)). 공개된 `@fluojs/platform-deno` 18개 버전 전체(최종 `2.0.2`)가 deprecated입니다(2026-11-03 관측). 아래 Deno 자료는 아카이브 기록이며 유지보수되는 API가 아닙니다. [Deno 이전 가이드](../getting-started/migrate-from-deno.ko.md)를 따르세요.

OpenAPI 마이그레이션은 module-owned `OpenApiModule.forRoot(...)` / `forRootAsync(...)`, object-only `ApiResponse`, `OpenApiDocumentBuilder.build(...)`를 사용합니다. [OpenAPI 3 마이그레이션 가이드](../architecture/openapi-migration.ko.md)를 참고하세요.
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

이 문서는 현재 fluo 범위를 일반적인 NestJS 기대치와 비교해 정리합니다.

## Implemented

| NestJS-facing surface | fluo status | Repo grounding |
| --- | --- | --- |
| Module composition | `@fluojs/core`의 `@Module({ imports, providers, controllers, exports })`로 구현되어 있습니다. | `docs/getting-started/migrate-from-nestjs.md`, `docs/architecture/di-and-modules.md` |
| HTTP controllers and route decorators | `@fluojs/http`의 `@Controller`, `@Get`, `@Post` 및 관련 데코레이터로 구현되어 있습니다. | `docs/getting-started/migrate-from-nestjs.md`, `packages/http/README.md` |
| Standalone application context | `@fluojs/runtime`의 `FluoFactory.createApplicationContext(AppModule)`로 구현되어 있습니다. | `docs/getting-started/migrate-from-nestjs.md` |
| Dependency injection scopes and module visibility | 명시적 토큰, 모듈 `imports`와 `exports`, `@Scope(...)`, 런타임 검증으로 구현되어 있습니다. | `docs/architecture/di-and-modules.md` |
| Fluo-native validation integration | Decorator와 Standard Schema 지원을 포함해 `@fluojs/validation`으로 구현되어 있습니다. Plain 객체 materialization은 기본적으로 추가 속성을 유지하고 `{ undeclaredProperties: 'reject' }`로 whitelist stripping 없이 재귀적 undeclared-property 거부에 opt-in할 수 있습니다. 중첩 DTO는 `@ValidateNested(() => ChildDto)`로 target을 선언하고 mapped DTO helper는 field-level 및 class-level rule 보존 의미를 명시합니다. 이는 `ValidationPipe`, class-validator, class-transformer, reflected metadata 동작의 일대일 호환성을 주장하지 않습니다. | [주제별 문서](../../packages/validation/docs/README.ko.md), `packages/validation/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Explicit OpenAPI 3.1 document generation | 명시적 `sources` 및/또는 `descriptors`, 제한된 standard-decorator metadata API, 선택적인 `ui: true` Swagger UI 제공, 설정 가능한 `swaggerUiAssets`, 명시적 response schema, 결정적인 later-descriptor collision precedence를 갖춘 `@fluojs/openapi`로 구현되어 있습니다. | [주제별 문서](../../packages/openapi/docs/README.ko.md), `packages/openapi/README.md`, `docs/architecture/openapi.md`, `packages/openapi/src/public-api.test.ts` |
| HTTP platform coverage | Fastify, Express, raw Node.js, Bun, Cloudflare Workers용 1차 어댑터로 구현되어 있습니다. Deno 어댑터는 아카이브되었습니다([#3938](https://github.com/fluojs/fluo/issues/3938)). [Deno 이전 가이드](../getting-started/migrate-from-deno.ko.md)를 참고하세요. | `docs/reference/package-surface.md`, `docs/reference/fluo-new-support-matrix.md` |
| Microservice transports | `@fluojs/microservices`로 TCP, Redis, NATS, Kafka, RabbitMQ, MQTT, gRPC 지원이 구현되어 있고, gRPC streaming 데코레이터도 포함됩니다. | [주요 기능](../../packages/microservices/docs/reference/transports.ko.md), `packages/microservices/README.md`, `docs/reference/fluo-new-support-matrix.md` |
| Starter scaffolding for maintained baselines | 정확한 `fluo new` starter recipe로 구현되어 있습니다. Node.js HTTP는 Fastify/Express/raw Node.js, Bun/Cloudflare Workers는 HTTP(Deno 생성은 제거되었으며 명시적 Deno 요청은 이전 안내와 함께 실패), Node.js microservice는 TCP/Redis Streams/NATS/Kafka/RabbitMQ/MQTT/gRPC, mixed는 Fastify HTTP + attached TCP starter 하나를 제공합니다. | [스타터 옵션과 출력](../../packages/cli/docs/guides/scaffolding.ko.md), `packages/cli/README.md`, `docs/reference/fluo-new-support-matrix.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Cache manager module, service, decorators, and metadata helpers | `@fluojs/cache-manager`의 동기 `CacheModule.forRoot(...)`, injected-factory `CacheModule.forRootAsync({ inject, useFactory, global? })`, 주입 가능한 `CacheService`, response-cache decorator, function-valued `httpKeyStrategy`, `@CacheKey(...)`, exported cache metadata helper function으로 구현되어 있습니다. | [주제별 문서](../../packages/cache-manager/docs/README.ko.md), `packages/cache-manager/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Cron scheduling decorators and runtime registry | `@fluojs/cron`의 `CronModule.forRoot(...)`, public-method `@Cron` / `@Interval` / `@Timeout`, Redis distributed lock, bounded shutdown, `SCHEDULING_REGISTRY` descriptor snapshot으로 구현되어 있습니다. | [주제별 문서](../../packages/cron/docs/README.ko.md), `packages/cron/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Prometheus metrics, HTTP instrumentation, and runtime telemetry | 동기 `MetricsModule.forRoot(...)`, `MetricsService`, 선택적 HTTP instrumentation, 명시적 `Registry` 공유, 설정 가능한 scrape endpoint를 갖춘 `@fluojs/metrics`로 구현되어 있습니다. | [주제별 문서](../../packages/metrics/docs/README.ko.md), `packages/metrics/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Email transport ownership과 direct/template-backed delivery | 명시적 `EmailTransport` 선택, Node 전용 `@fluojs/email/node` static factory 및 기존 transporter 생성 메서드, pre-rendered message용 `EmailService.send(...)`, renderer-backed notification용 `sendNotification(...)`으로 구현되어 있습니다. | [Email 이전](../../packages/email/docs/guides/nestjs-migration.ko.md), `packages/email/README.md`, `docs/getting-started/migrate-from-nestjs.md` |

## Not Implemented

| NestJS-facing surface | Current fluo state | Repo grounding |
| --- | --- | --- |
| CLI generator breadth comparable to `nest g res` and related schematic families | 아직 구현되지 않았습니다. `fluo generate`에는 built-in resource generator가 있지만, 파일만 생성하고 수동 활성화를 요구하며 bundled `@fluojs/cli/builtin` collection만 사용합니다. NestJS schematic 폭, app-local collection, package-owned collection, resource slice의 parent-module 자동 활성화를 주장하지 않습니다. | [2. 기능 추가](../../packages/cli/docs/guides/generators.ko.md), `packages/cli/README.md`, `docs/getting-started/generator-workflow.md`, `docs/getting-started/migrate-from-nestjs.md` |
| NestJS-style hybrid application ergonomics as a primary documented bootstrap path | 아직 구현되지 않았습니다. fluo는 mixed starter 하나와 명시적 microservice transport wiring을 문서화하지만, NestJS식 hybrid 조합을 주된 추상화로 제시하거나 임의 hybrid transport/topology 조합을 스캐폴딩하지는 않습니다. | `docs/reference/fluo-new-support-matrix.md`, `docs/getting-started/migrate-from-nestjs.md`, `packages/microservices/README.md` |
| `ValidationPipe` whitelist stripping과 class-validator `groups` / `always` 실행 | 아직 구현되지 않았습니다. Plain 객체 materialization은 명시적인 per-call 정책으로만 undeclared property를 거부할 수 있으며 이를 조용히 제거하거나 validation group을 선택하지 않습니다. 일반 validator는 `null` / `undefined`를 건너뛰고 `@IsDefined()`가 필수 여부를 담당합니다. | [주요 패턴 · 암묵적 scalar coercion 없음](../../packages/validation/docs/concepts/materialization.ko.md), `packages/validation/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| 보수적인 NestJS 도입자가 기대하는 장기 생태계 성숙도 | 계속 발전 중입니다. 이 생태계 성숙도 격차는 릴리스 안정성과 별개입니다. 공개 `1.0+` 패키지는 Official이며 breaking change에는 major version bump가 필요합니다. `@fluojs/validation`은 이 Official tier 안정성 계약을 따릅니다. | `docs/contracts/release-governance.md`, `packages/validation/package.json`, `packages/validation/CHANGELOG.md` |
| Public showcase depth and community proof comparable to NestJS ecosystem visibility | 현재 repo 문서 기준으로는 구현되지 않았습니다. governed 문서 어디에도 production showcase 표면이나 Awesome 스타일 인덱스를 주장하지 않습니다. | 기존 parity gap 문서, 현재 docs 집합 |

## Intentional Gaps

| NestJS pattern | fluo stance | Repo grounding |
| --- | --- | --- |
| Legacy decorators with `experimentalDecorators` and `emitDecoratorMetadata` | fluo 기준선에서는 의도적으로 지원하지 않습니다. fluo는 TC39 표준 데코레이터를 사용합니다. | `docs/architecture/decorators-and-metadata.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Reflection-driven constructor injection | 명시적 `@Inject(...)` 토큰 또는 provider `inject` 배열로 의도적으로 대체합니다. | `docs/architecture/di-and-modules.md`, `docs/getting-started/migrate-from-nestjs.md` |
| `@Injectable()` as the default provider marker | 의도적으로 요구하지 않습니다. 프로바이더 등록은 모듈 메타데이터를 통해 이뤄집니다. | `docs/getting-started/migrate-from-nestjs.md` |
| Implicit platform bootstrap through `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` 기반 adapter-first bootstrap으로 의도적으로 대체합니다. | `docs/getting-started/migrate-from-nestjs.md`, `docs/reference/package-surface.md` |
| `class-validator`, class-transformer `@Type(...)`, reflection-first DTO contracts as the default validation model | 명시적인 fluo validation contract로 의도적으로 대체합니다. 중첩 DTO constructor는 `@ValidateNested(...)`에 전달하고, mapped helper는 `@fluojs/validation/mapped-types`에서만 import하여 fluo가 문서화한 class-level rule 의미를 따릅니다. | `docs/getting-started/migrate-from-nestjs.md`, [검증 이슈 형태](../../packages/validation/docs/guides/issues.ko.md), `packages/validation/README.md` |
| `class-transformer` metadata 호환성과 multi-field `TransformFnParams` callback | `@fluojs/serialization` 데코레이터로 의도적으로 대체합니다. Runtime이 `Symbol.metadata`를 제공하지 않으면 decorated module을 평가하기 전에 preload해야 하며, 동기식 `@Transform()` callback은 field value만 받습니다. | `packages/serialization/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| NestJS Swagger controller scanning, reflection-driven response schema, implicit documentation UI setup | 명시적 `OpenApiModule` 등록으로 의도적으로 대체합니다. Application은 `sources` 및/또는 `descriptors`를 나열하고, `ui: true`로 `/docs`를 opt-in하며, `@ApiResponse({ status: 200, schema })` 또는 `@ApiResponse({ status: 200, type: UserDto })`으로 response content를 선언합니다. Handler 반환값에서는 response shape를 추론하지 않습니다. | [NestJS 마이그레이션 계약 차이](../../packages/openapi/docs/guides/nestjs-migration.ko.md), `packages/openapi/README.md`, `docs/architecture/openapi.md`, `docs/architecture/openapi-migration.md` |
| `@nestjs/cache-manager` `imports`/`useClass`/`useExisting` async registration and interceptor subclassing as migration defaults | 동기 `CacheModule.forRoot(...)`, injected-factory만 지원하는 `CacheModule.forRootAsync({ inject, useFactory, global? })`, 명시적 `CacheService` injection, 그리고 `httpKeyStrategy`, `@CacheKey(...)`, exported metadata helper를 통한 문서화된 key seam으로 의도적으로 대체합니다. | [NestJS 캐시 마이그레이션](../../packages/cache-manager/docs/guides/nestjs-migration.ko.md), `packages/cache-manager/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| `SchedulerRegistry` / `CronJob` live handle mutation과 private scheduled method | Public instance method decorator와 descriptor 기반 `SCHEDULING_REGISTRY` control로 의도적으로 대체합니다. `get`과 `getAll`은 mutable scheduler-engine handle을 노출하지 않고 task를 설명합니다. | [동적 스케줄링](../../packages/cron/docs/guides/scheduling.ko.md), `packages/cron/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| `@nestjs/schedule` option parity, absolute-time `@Cron` input, named interval/timeout overload, async/global/category module registration | 의도적으로 일대일 대응하지 않습니다. fluo는 `timezone`은 받지만 `utcOffset`, `unrefTimeout`, `disabled`, `threshold`, `initialDelay`은 받지 않습니다. `@Cron`은 cron-expression string만 받으므로 NestJS `Date` / Luxon `DateTime` schedule은 startup-relative `@Timeout` rewrite가 아니라 application-owned absolute-time plan으로 남습니다. `@Interval(name, ms)` / `@Timeout(name, ms)`는 `(ms, { name })`으로 바꿉니다. Async configuration은 동기 `CronModule.forRoot(...)` 전에 해석하고, 필요하면 `global: true`를 명시하며, `cronJobs` / `intervals` / `timeouts` category 대안은 application composition 또는 dynamic registration이 소유합니다. | `packages/cron/src/types.ts`, `packages/cron/src/decorators.ts`, `packages/cron/src/module.ts`, [NestJS Cron 옵션 마이그레이션](../../packages/cron/docs/guides/nestjs-migration.ko.md), `packages/cron/README.md`, `docs/getting-started/migrate-from-nestjs.md` |

## Cron Overlap Admission Boundary

NestJS `waitForCompletion`에 대응하는 fluo option은 없으며 overlap은 설정 대상이 아닙니다. `CronLifecycleService`는 cron task를 항상 scheduler-level no-overlap protection과 함께 등록하고 in-process running guard도 유지하므로, 같은 task instance가 아직 실행 중일 때 도착한 tick은 queue되지 않고 건너뜁니다. 따라서 NestJS에서 `waitForCompletion: true`였던 task는 마이그레이션할 때 이 option을 생략하고, `waitForCompletion: false` 또는 NestJS overlapping 기본값에 의존하던 task는 overlap opt-out을 기대하지 말고 concurrent work를 application-owned queue나 worker로 옮겨야 합니다. 이 guard는 한 process의 한 task instance만 보호하므로, application instance 사이에서 같은 task를 배제하려면 여전히 Redis distributed locking이 필요합니다.

## Queue 기반 이메일 알림 batch

병렬 single enqueue로 notification job을 fan-out하는 NestJS Bull producer는 `Queue.enqueueMany(entries)` 또는 `QueueLifecycleService.enqueueMany(entries)`로 대체합니다. 순서가 있는 `QueueEnqueueManyEntry` 값은 하나의 등록된 BullMQ queue로 해석되어야 하며, Queue는 전체 batch를 검증한 뒤 한 번의 atomic `addBulk(...)` persist를 수행하고 입력 순서대로 ID를 반환하며 각 entry의 `deduplicationKey`를 보존합니다. 내장 `@fluojs/email/queue` adapter는 notification bulk 전달을 이 seam에 위임하고, standalone `enqueue(job, options?)`는 변경되지 않습니다.
