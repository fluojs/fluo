# NestJS Parity Map

For the application-owned and module-owned email transport cases, see [email delivery](../guides/email-delivery.md).

<p><strong><kbd>English</kbd></strong> <a href="./nestjs-parity-gaps.ko.md"><kbd>한국어</kbd></a></p>

> **Deno: Removed.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, and the CLI Deno targets are removed from the active workspace ([#3938](https://github.com/fluojs/fluo/issues/3938)). Every published `@fluojs/platform-deno` version (all 18, final `2.0.2`) is deprecated on npm (observed 2026-11-03). Deno material below is archived history, not maintained API; follow the [Deno migration guide](../getting-started/migrate-from-deno.md).

OpenAPI migration uses module-owned `OpenApiModule.forRoot(...)` / `forRootAsync(...)`, object-only `ApiResponse`, and `OpenApiDocumentBuilder.build(...)`; see [OpenAPI 3 Migration Guide](../architecture/openapi-migration.md).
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
| `timezone-mapping` | `timeZone` maps to `timezone`; `CronTaskOptions.timezone` is a string. |
| `wait-for-completion` | `protect: true` prevents overlapping Croner invocations, and `CronLifecycleService` rejects a tick while its task is running. |
| `unsupported-options` | NestJS scheduler options other than the documented fluo options are unsupported. |
| `absolute-time` | `@Cron` accepts a cron-expression string only; `Date` and `DateTime` overloads are unsupported. |
| `named-interval-timeout` | `@Interval(ms, options)` and `@Timeout(ms, options)` accept milliseconds and optional named task options. |
| `async-configuration` | `CronModule.forRoot(...)` is synchronous; resolve async configuration before calling it. |
| `global-visibility` | `CronModule.forRoot(...)` is local by default; pass `global: true` explicitly when needed. |
| `category-switches` | `cronJobs`, `intervals`, and `timeouts` category switches are unsupported. |

This document maps current fluo coverage against common NestJS expectations.

## Implemented

| NestJS-facing surface | fluo status | Repo grounding |
| --- | --- | --- |
| Module composition | Implemented through `@Module({ imports, providers, controllers, exports })` in `@fluojs/core`. | `docs/getting-started/migrate-from-nestjs.md`, `docs/architecture/di-and-modules.md` |
| HTTP controllers and route decorators | Implemented through `@Controller`, `@Get`, `@Post`, and related decorators in `@fluojs/http`. | `docs/getting-started/migrate-from-nestjs.md`, `packages/http/README.md` |
| Standalone application context | Implemented through `FluoFactory.createApplicationContext(AppModule)` in `@fluojs/runtime`. | `docs/getting-started/migrate-from-nestjs.md` |
| Dependency injection scopes and module visibility | Implemented with explicit tokens, module `imports` and `exports`, `@Scope(...)`, and runtime validation. | `docs/architecture/di-and-modules.md` |
| Fluo-native validation integration | Implemented through `@fluojs/validation`, including decorator and Standard Schema support. Plain-object materialization retains extra properties by default and can opt into recursive undeclared-property rejection with `{ undeclaredProperties: 'reject' }` without adding whitelist stripping. Nested DTOs declare their target with `@ValidateNested(() => ChildDto)`, and mapped DTO helpers have explicit field-level and class-level rule preservation semantics. This does not claim one-to-one `ValidationPipe`, class-validator, class-transformer, or reflected-metadata behavior. | `packages/validation/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Explicit OpenAPI 3.1 document generation | Implemented through `@fluojs/openapi` with explicit `sources` and/or `descriptors`, a limited standard-decorator metadata API, optional `ui: true` Swagger UI serving, configurable `swaggerUiAssets`, explicit response schemas, and deterministic later-descriptor collision precedence. | `packages/openapi/README.md`, `docs/architecture/openapi.md`, `packages/openapi/src/public-api.test.ts` |
| HTTP platform coverage | Implemented through first-party adapters for Fastify, Express, raw Node.js, Bun, and Cloudflare Workers. The Deno adapter is archived ([#3938](https://github.com/fluojs/fluo/issues/3938)); see the [Deno migration guide](../getting-started/migrate-from-deno.md). | `docs/reference/package-surface.md`, `docs/reference/fluo-new-support-matrix.md` |
| Microservice transports | Implemented through `@fluojs/microservices` with TCP, Redis, NATS, Kafka, RabbitMQ, MQTT, and gRPC support, including gRPC streaming decorators. | `packages/microservices/README.md`, `docs/reference/fluo-new-support-matrix.md` |
| Starter scaffolding for maintained baselines | Implemented through exact `fluo new` starter recipes: Node.js HTTP on Fastify/Express/raw Node.js, Bun/Cloudflare Workers HTTP (Deno generation is removed; explicit Deno requests fail with migration guidance), Node.js microservices for TCP/Redis Streams/NATS/Kafka/RabbitMQ/MQTT/gRPC, and one Fastify HTTP + attached TCP mixed starter. | `packages/cli/README.md`, `docs/reference/fluo-new-support-matrix.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Cache manager module, service, decorators, and metadata helpers | Implemented through `@fluojs/cache-manager` with synchronous `CacheModule.forRoot(...)`, injected-factory `CacheModule.forRootAsync({ inject, useFactory, global? })`, injectable `CacheService`, response-cache decorators, function-valued `httpKeyStrategy`, `@CacheKey(...)`, and exported cache metadata helper functions. | `packages/cache-manager/README.md`, `docs/getting-started/migrate-from-nestjs.md`, `book/beginner/ch17-cache.md` |
| Cron scheduling decorators and runtime registry | Implemented through `@fluojs/cron` with `CronModule.forRoot(...)`, public-method `@Cron` / `@Interval` / `@Timeout`, Redis distributed locks, bounded shutdown, and `SCHEDULING_REGISTRY` descriptor snapshots. | `packages/cron/README.md`, `book/intermediate/ch12-cron.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Prometheus metrics, HTTP instrumentation, and runtime telemetry | Implemented through `@fluojs/metrics` with synchronous `MetricsModule.forRoot(...)`, `MetricsService`, optional HTTP instrumentation, explicit `Registry` sharing, and a configurable scrape endpoint. | `packages/metrics/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Email transport ownership and direct/template-backed delivery | Implemented through explicit `EmailTransport` selection, Node-only `@fluojs/email/node` static factory and existing-transporter creation methods, plus `EmailService.send(...)` for pre-rendered messages and `sendNotification(...)` for renderer-backed notifications. | `packages/email/README.md`, `docs/getting-started/migrate-from-nestjs.md`, `book/intermediate/ch16-email.md` |

## Not Implemented

| NestJS-facing surface | Current fluo state | Repo grounding |
| --- | --- | --- |
| CLI generator breadth comparable to `nest g res` and related schematic families | Not implemented. `fluo generate` has a built-in resource generator, but it is files-only/manual activation and uses only the bundled `@fluojs/cli/builtin` collection. It does not claim NestJS schematic breadth, app-local collections, package-owned collections, or automatic parent-module activation for resource slices. | `packages/cli/README.md`, `docs/getting-started/generator-workflow.md`, `docs/getting-started/migrate-from-nestjs.md` |
| NestJS-style hybrid application ergonomics as a primary documented bootstrap path | Not implemented. fluo documents one mixed starter and explicit microservice transport wiring, but it does not present NestJS-style hybrid composition as the main abstraction or scaffold arbitrary hybrid transport/topology combinations. | `docs/reference/fluo-new-support-matrix.md`, `docs/getting-started/migrate-from-nestjs.md`, `packages/microservices/README.md` |
| `ValidationPipe` whitelist stripping and class-validator `groups` / `always` execution | Not implemented. Plain-object materialization can reject undeclared properties only through its explicit per-call policy; it does not silently strip them or select validation groups. Ordinary validators skip `null` / `undefined`, and `@IsDefined()` owns requiredness. | `packages/validation/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Long-term ecosystem maturity expected by conservative NestJS adopters | Still developing. This ecosystem-maturity gap is separate from release stability: public `1.0+` packages are Official, and breaking changes require a major version bump. `@fluojs/validation` follows that Official-tier stability contract. | `docs/contracts/release-governance.md`, `packages/validation/package.json`, `packages/validation/CHANGELOG.md` |
| Public showcase depth and community proof comparable to NestJS ecosystem visibility | Not implemented in current repo docs. No governed document claims a production showcase surface or an Awesome-style index. | Existing parity gap doc, current docs set |

## Intentional Gaps

| NestJS pattern | fluo stance | Repo grounding |
| --- | --- | --- |
| Legacy decorators with `experimentalDecorators` and `emitDecoratorMetadata` | Intentionally not supported as part of the fluo baseline. fluo uses TC39 standard decorators. | `docs/architecture/decorators-and-metadata.md`, `docs/getting-started/migrate-from-nestjs.md` |
| Reflection-driven constructor injection | Intentionally replaced by explicit `@Inject(...)` tokens or provider `inject` arrays. | `docs/architecture/di-and-modules.md`, `docs/getting-started/migrate-from-nestjs.md` |
| `@Injectable()` as the default provider marker | Intentionally not required. Provider registration happens through module metadata. | `docs/getting-started/migrate-from-nestjs.md` |
| Implicit platform bootstrap through `NestFactory.create(AppModule)` | Intentionally replaced by adapter-first bootstrap through `FluoFactory.create(AppModule, { adapter })`. | `docs/getting-started/migrate-from-nestjs.md`, `docs/reference/package-surface.md` |
| `class-validator`, class-transformer `@Type(...)`, and reflection-first DTO contracts as the default validation model | Intentionally replaced by explicit fluo validation contracts. Nested DTO constructors are passed to `@ValidateNested(...)`; mapped helpers are imported only from `@fluojs/validation/mapped-types` and follow fluo's documented class-level rule semantics. | `docs/getting-started/migrate-from-nestjs.md`, `packages/validation/README.md` |
| `class-transformer` metadata compatibility and multi-field `TransformFnParams` callbacks | Intentionally replaced by `@fluojs/serialization` decorators. Decorated modules must preload `Symbol.metadata` where the runtime lacks it, and synchronous `@Transform()` callbacks receive only the field value. | `packages/serialization/README.md`, `docs/getting-started/migrate-from-nestjs.md` |
| NestJS Swagger controller scanning, reflection-driven response schemas, and implicit documentation UI setup | Intentionally replaced by explicit `OpenApiModule` registration. Applications list `sources` and/or `descriptors`, opt into `/docs` with `ui: true`, and declare response content with `@ApiResponse({ status: 200, schema })` or `@ApiResponse({ status: 200, type: UserDto })`; handler return values are not inspected for response shape. | `packages/openapi/README.md`, `docs/architecture/openapi.md`, `docs/architecture/openapi-migration.md` |
| `@nestjs/cache-manager` `imports`/`useClass`/`useExisting` async registration and interceptor subclassing as migration defaults | Intentionally replaced by synchronous `CacheModule.forRoot(...)`, injected-factory-only `CacheModule.forRootAsync({ inject, useFactory, global? })`, explicit `CacheService` injection, and documented key seams through `httpKeyStrategy`, `@CacheKey(...)`, and exported metadata helpers. | `packages/cache-manager/README.md`, `docs/getting-started/migrate-from-nestjs.md`, `book/beginner/ch17-cache.md` |
| `SchedulerRegistry` / `CronJob` live handle mutation and private scheduled methods | Intentionally replaced by public instance method decorators and descriptor-based `SCHEDULING_REGISTRY` controls. `get` and `getAll` describe tasks rather than exposing mutable scheduler-engine handles. | `packages/cron/README.md`, `docs/getting-started/migrate-from-nestjs.md`, `book/intermediate/ch12-cron.md` |
| `@nestjs/schedule` option parity, absolute-time `@Cron` inputs, named interval/timeout overloads, and async/global/category module registration | Intentionally not one-to-one. fluo accepts `timezone` but not `utcOffset`, `unrefTimeout`, `disabled`, `threshold`, or `initialDelay`; `@Cron` accepts only cron-expression strings, so NestJS `Date` / Luxon `DateTime` schedules remain application-owned absolute-time plans rather than startup-relative `@Timeout` rewrites. Rewrite `@Interval(name, ms)` / `@Timeout(name, ms)` as `(ms, { name })`. Resolve async configuration before synchronous `CronModule.forRoot(...)`, pass `global: true` explicitly when required, and own `cronJobs` / `intervals` / `timeouts` category alternatives through application composition or dynamic registration. | `packages/cron/src/types.ts`, `packages/cron/src/decorators.ts`, `packages/cron/src/module.ts`, `packages/cron/README.md`, `docs/getting-started/migrate-from-nestjs.md`, `book/intermediate/ch12-cron.md` |

## Cron Overlap Admission Boundary

NestJS `waitForCompletion` has no fluo option because overlap is not configurable. `CronLifecycleService` always schedules cron tasks with scheduler-level no-overlap protection and additionally keeps an in-process running guard, so a tick that arrives while the same task instance is still running is skipped rather than queued. A NestJS task with `waitForCompletion: true` therefore omits the option when migrated, and a task that relied on `waitForCompletion: false` or the NestJS overlapping default must move its concurrent work to an application-owned queue or worker instead of expecting an overlap opt-out. This guard covers one task instance in one process; excluding the same task across application instances still requires Redis distributed locking.

## Queue-backed email notification batches

NestJS Bull producers that fan out notification jobs with parallel single enqueues are replaced by `Queue.enqueueMany(entries)` or `QueueLifecycleService.enqueueMany(entries)`. The ordered `QueueEnqueueManyEntry` values must resolve to one registered BullMQ queue; Queue validates the full batch before one atomic `addBulk(...)` persistence call, returns IDs in input order, and preserves each entry's `deduplicationKey`. The built-in `@fluojs/email/queue` adapter delegates notification bulk delivery to that seam while standalone `enqueue(job, options?)` remains unchanged.
