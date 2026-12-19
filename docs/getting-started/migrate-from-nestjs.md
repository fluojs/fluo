# NestJS → fluo Migration Map

Neutral identity/results/account-linking belong to `@fluojs/auth`; HTTP guards/strategies/credentials/refresh integration to `@fluojs/auth-http`; crypto and rotation/replay to `@fluojs/jwt`; Passport.js binding to `@fluojs/passport`. Existing Passport examples/imports are compatibility paths; canonical HTTP registration uses auth-http `AuthModule.forRoot(...)`.

<p><strong><kbd>English</kbd></strong> <a href="./migrate-from-nestjs.ko.md"><kbd>한국어</kbd></a></p>

For OpenAPI, use module-owned `OpenApiModule.forRoot(...)` / `forRootAsync(...)`, replace numeric `ApiResponse` calls with object options, and use `OpenApiDocumentBuilder.build(...)`; see [OpenAPI 3 Migration Guide](../architecture/openapi-migration.md).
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
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->
<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->
<!-- fluo-terminus-contract: registration=application-owned-TerminusModule.forRoot;health=aggregated-diagnostics;ready-admission=binary;ready-body=ready|starting|unavailable;default-liveness=absent;unhealthy-status=503;route-protection=path-scoped-external-boundary;indicator-readiness=opt-out;readiness-checks=additive -->

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->

Use this document as a migration contract map. Each row identifies the closest allowed fluo target for a NestJS construct, and each rule below marks the places where the migration is not one-to-one. For Terminus, compose indicators in the authored module with `TerminusModule.forRoot(...)`: `/health` returns aggregated diagnostics, while `/ready` makes a binary traffic-admission decision with HTTP `200` or `503` and a body status of `ready`, `starting`, or `unavailable`. Indicators gate readiness by default; set an indicator's `readiness: false` when it should remain visible in `/health` without blocking traffic. `readinessChecks` adds application-owned readiness conditions and does not exclude indicators. No default liveness route exists, and runtime-owned routes reject controller `@UseGuards()` metadata in favor of path-scoped application or adapter middleware, network policy, or deployment-owned probe boundaries.

For `fluo migrate`, use the canonical transform tokens `imports`, `injectable`, `scope`, `bootstrap`, `testing`, and `tsconfig` with `--only` or `--skip`. `--json` reports the same canonical tokens in `transforms` and each file's `appliedTransforms`; the legacy `inject-params` and `tests` inputs remain accepted only to migrate existing scripts.

The canonical owner for the Terminus summary above is [Health and Readiness](../contracts/health-and-readiness.md). Keep [package API and DI composition](../../packages/terminus/README.md) at hand when porting probes; the [previous-edition health chapter](../../book/beginner/ch18-health.md) remains a learning reference, not a separate contract owner.

## GraphQL async registration migration

Use `GraphqlModule.forRootAsync({ inject, useFactory })` when a NestJS application previously
resolved GraphQL options asynchronously. The injected tokens resolve from the existing fluo
application graph, and the factory resolves once per application context before endpoint wiring.
`GraphqlModule.forRoot(...)` remains the synchronous option path, not the only supported GraphQL
registration path.

This is not NestJS dynamic-module compatibility: `imports`, `useClass`, `useExisting`, and
implicit provider discovery are rejected. Register the required providers in the application graph
and list their tokens explicitly in `inject`. No standalone migration example is added; the
maintained executable-style examples are the `@fluojs/graphql` README and
[Book Chapter 18](https://github.com/fluojs/fluo-books/blob/main/book/intermediate/ch18-graphql.md).

Register resolver classes in the owning module's `providers`. `resolvers` is only an optional
allowlist over those registered candidates: omit it or pass `[]` to discover every provider-backed
resolver. For operation-scoped batching, replace
`createDataLoader(batch, options)` with `OperationScopedDataLoader.create(batch, options)`.
Import the upstream `dataloader` package directly when an application needs its constructor or
types. Replace string decorator shorthand such as `@Query('name')` or
`@FieldResolver('name')` with `@Query({ fieldName: 'name' })` or
`@FieldResolver({ fieldName: 'name' })`.

## Response cookie migration

Replace `res.cookie()` and `res.clearCookie()` with `setCookie(response, name, value, options?)` and `clearCookie(response, name, options?)` from `@fluojs/http`. These free functions work through `FrameworkResponse`, so they do not couple controllers to Express or Fastify.

```ts
// Before: NestJS with Express
res.cookie('session', token, { httpOnly: true, maxAge: 3_600_000 });
res.clearCookie('session');

// After: fluo
setCookie(context.response, 'session', token, {
  httpOnly: true,
  maxAgeSeconds: 3_600,
  path: '/',
});
clearCookie(context.response, 'session', { path: '/' });
```

> **Warning:** Express `res.cookie()` defaults `Path=/`. Portable `setCookie()` emits no `Path` unless you pass `options.path`, so pass `path: '/'` when migrating an Express cookie to preserve its scope. Repeat the same `path` (and `domain`, when present) for `clearCookie()`.

Use `maxAgeSeconds` as an explicit whole-second lifetime; do not carry Express millisecond values into the new option. Repeated helper calls stay independent and ordered `Set-Cookie` fields. A clear operation emits `Max-Age=0` and a past `Expires`; pass the original `path` and `domain` again to target the same browser cookie.

## Fastify raw request and response objects

For controller code that must run on more than one HTTP adapter, use the portable `FrameworkRequest` and `FrameworkResponse` operations on `RequestContext`: for example, read `method`, `path`, `headers`, `query`, and `body` from `context.request`, then use `setStatus(...)`, `setHeader(...)`, `send(...)`, or `redirect(...)` on `context.response`.

`@fluojs/platform-fastify` deliberately exposes asymmetric native objects through the shared `raw` fields:

- `context.request.raw` is the underlying Node.js `IncomingMessage`, not a Fastify `FastifyRequest`.
- `context.response.raw` is the Fastify `FastifyReply`.

Do not assume those fields have matching native types or add unsafe `unknown` casts to make migrated `@Req()` or `@Res()` code compile. The Fastify adapter does not currently expose a typed Fastify-native request accessor. If a portable `FrameworkRequest` or `FrameworkResponse` operation cannot meet a native Fastify requirement, request a contract-preserving typed accessor rather than coupling shared controller code to a cast.

## Executable JWT learning path

For the complete JWT path, import `ConfigModule.forRoot()` and the global `AuthPersistenceModule` before `JwtModule.forRootAsync(...)`. `AuthPersistenceModule` exports the durable `REFRESH_TOKEN_STORE` and `CREDENTIALS_VERIFIER` tokens, while `AuthModule` registers `AuthService` in `providers` and `AuthController` in `controllers`. This is application-graph wiring, not NestJS dynamic-module configuration; follow the [executable JWT module](../guides/jwt-module.md).

## Decorator metadata preload ordering

<!-- fluo-contract: validation.metadata-preload -->

Importing fluo packages does not install `Symbol.metadata`. Field decorators and `@ValidateClass(...)` from `@fluojs/validation`, `@fluojs/serialization` decorators, and migrated custom standard decorators that read `context.metadata` need `Symbol.metadata` before their decorated class modules evaluate. This is TC39 decorator metadata, not an instruction to enable unsupported `reflect-metadata` or `emitDecoratorMetadata`.

Do not statically import the decorated application graph and then call `ensureMetadataSymbol()` in the same bootstrap module. ESM evaluates static dependencies before the bootstrap module body, so that call is too late. Use a preload entrypoint that installs the symbol before dynamically importing the ordinary bootstrap graph:

```ts
// preload.ts — configure this as the application entrypoint
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

## API Correspondence Table

Apply the fluo construct in the second column, not the NestJS source pattern, when migrating production code.

### Shutdown signal ownership and close phases

For Node SIGINT/SIGTERM shutdown, explicitly pass `createNodeShutdownSignalRegistration()` from `@fluojs/platform-nodejs` as Factory `shutdownRegistration`. `FluoFactory.create(...)` never selects Node signals implicitly. Bun uses its own host callback; hosts such as Cloudflare Workers call `app.close(signal?)` from their own shutdown events. Do not add Node process-signal wiring to the portable runtime.

Do not move listener-close or connection-drain work into a same-named fluo lifecycle hook. `onModuleDestroy()` and `onApplicationShutdown(signal?)` complete before `adapter.close(signal?)`. Put work that requires a closed listener or completed adapter drain at the adapter or host shutdown boundary after close.

| NestJS construct | fluo construct | Notes |
| --- | --- | --- |
| `@Module({ imports, controllers, providers, exports })` | `@Module({ imports, controllers, providers, exports })` from `@fluojs/core` | Module boundaries and explicit exports remain the primary composition unit. |
| `forwardRef(() => OtherModule)` in a Module `imports` array | no direct replacement; extract shared Providers into a third Module or package | fluo rejects circular Module imports during Module Graph compilation. `ForwardRef.create(...)` is only a dependency-Token wrapper for class-level `@Inject(...)` lists and Provider `inject` arrays; it does not make Module or true constructor cycles resolvable. |
| `@Controller('/users')` | `@Controller('/users')` from `@fluojs/http` | Controller decoration is part of the HTTP package, not the core package. |
| `@Get()`, `@Post()`, other route decorators | `@Get()`, `@Post()`, other route decorators from `@fluojs/http` | HTTP route decoration remains method-based. |
| `@Sse()` | `@Sse()` from `@fluojs/http` with `SseResponse` for manual streams or `AsyncIterable` for managed streams | fluo maps `@Sse()` to a `GET` route with `text/event-stream` metadata. It can convert `AsyncIterable` values into SSE frames, while NestJS `Observable` return values must still be rewritten to `SseResponse` or an async iterable. |
| `ClassSerializerInterceptor` with returned DTOs, `@Res()`, or passthrough/manual response writes | `SerializerInterceptor` from `@fluojs/serialization` for framework-managed return values; `RequestContext.response` for explicit handler ownership | Returned values are serialized only while the response is uncommitted. After `send(...)`, `redirect(...)`, or a manual stream commits the response, `SerializerInterceptor` returns the value it received from `next.handle()` unchanged instead of serializing it. Other interceptors may still transform the chain result, while the dispatcher skips a second success-response write. |
| `class-transformer` `@Expose()`, `@Exclude()`, and `@Transform()` | `@Expose()`, `@Exclude()`, and `@Transform()` from `@fluojs/serialization` | Replace the decorators as well as the interceptor. The fluo transform callback is synchronous and receives only the field value; calculate multi-field output before assigning the DTO field. Base metadata is inherited, but child overrides remain isolated from base and sibling DTOs. |
| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` from `@fluojs/runtime` | HTTP listening requires an explicit platform adapter such as `FastifyHttpApplicationAdapter.create()`. `FluoFactory.create(AppModule)` can still build an adapterless application shell, but that shell cannot call `listen()`. The CLI codemod preserves this bootstrap and reports a required adapter-selection warning unless you explicitly choose a supported platform; use `fluo migrate ./src --apply --platform express` to generate `ExpressHttpApplicationAdapter.create({ port })` for Express. |
| NestJS `app.enableShutdownHooks()` | Factory `shutdownRegistration: createNodeShutdownSignalRegistration()` | Node signals require the explicit callback. Bun selects its host callback; fetch hosts own their shutdown events. |
| Nest Devtools `SerializedGraph` | no static one-to-one replacement; use `fluo dev --studio` on the supported Node live path when compiled DI graph analysis is required | After a successful bootstrap, static `fluo inspect` emits a `PlatformShellSnapshot` with reported platform components, their dependencies, and `routes`; it is not compatible with Nest Devtools `SerializedGraph` and omits the compiled module/provider graph and provider scope metadata. Keep workflows that require that graph on Node live Studio rather than treating the file-first migration fallback as graph parity. |
| NestJS `beforeApplicationShutdown(signal?)` | no direct replacement; use `onModuleDestroy()` or `onApplicationShutdown(signal?)` from `@fluojs/core` (existing `@fluojs/runtime` type imports remain compatible through re-exports) | `beforeApplicationShutdown` is unsupported. Put shutdown preparation in `onModuleDestroy()` when it belongs before the application-wide signal phase, or in `onApplicationShutdown(signal?)` when cleanup needs the signal. Both hook phases complete before `adapter.close(signal?)`; work requiring listener closure or a completed connection drain belongs at the adapter or host shutdown boundary. fluo provides no compatibility shim or additional runtime hook. |
| NestJS `PartialGraphHost` startup-failure graph access | no direct replacement; use CLI stderr and the underlying bootstrap error diagnostics | <!-- fluo-studio-report-bootstrap-failure-contract: begin -->
Studio reports are post-bootstrap artifacts: `fluo inspect` must complete application creation before it can emit a snapshot, timing data, or a report. A failed or hanging bootstrap emits no partial graph or report; design partial-graph support separately if required. |
<!-- fluo-studio-report-bootstrap-failure-contract: end -->
| `@nestjs/config` `ConfigModule.forRoot(...)`, `forRootAsync(...)`, `load`, `validate`, and `isGlobal` | `ConfigModule.forRoot({ processEnv, schema, global? })` from `@fluojs/config` | fluo registration is synchronous: pass an explicit `processEnv` snapshot, use a synchronous Standard Schema validator, and use `global?: boolean` (`true` by default) for visibility. Resolve async factories before module registration, preserve their nested objects for deep merging and dot-path access, and share one validated snapshot with both `ConfigModule` and any HTTP adapter inputs. `ConfigService.get(key)` and `getOrThrow(key)` accept a single key only; NestJS default-value and options overloads such as `get(key, defaultValue)` or `get(key, { infer: true })` have no fluo counterpart. Own defaults in `defaults` or the `schema` output, or apply an explicit call-site `??` fallback to the `get(key)` result. |
| `@nestjs/passport` `PassportModule.register(...)`, `PassportStrategy(...)`, named `AuthGuard(...)`, sessions, and serializers | `createPassportJsStrategyBridge(...)`, `PassportModule.forRoot(...)`, explicit bridge providers/named registration, and `mapPrincipal(...)` from `@fluojs/passport` | Adapt one explicitly provided Passport.js strategy at a time. Register `bridge.providers`, pass `bridge.strategy` to the fluo registry, and map the Passport user to a fluo principal. Middleware, sessions, serializers/deserializers, strategy discovery, and host integration remain outside the bridge. |
| `@nestjs/passport` `PassportModule.registerAsync(...)` | application-owned async configuration resolution, then synchronous `PassportModule.forRoot(...)` from `@fluojs/passport` | fluo has no async Passport registration or dynamic-module parity layer. Resolve secrets and configuration at the application bootstrap/composition boundary, validate the final values there, then pass the resolved options to `forRoot(...)`. |
| NestJS JWT async registration with dynamic-module `imports`, `useClass`, `useExisting`, or provider discovery | `JwtModule.forRootAsync({ inject, useFactory, global? })` from `@fluojs/jwt` | `JwtModule.forRootAsync(...)` requires dependencies named by `inject` to be registered in the application module graph before its JWT options provider resolves, and `useFactory` returns the final `JwtVerifierOptions`. The top-level `global?` controls returned module visibility and is distinct from the final `JwtVerifierOptions` returned by `useFactory`. NestJS `imports`, `useClass`, and `useExisting` are not part of the supported typed configuration and have no dynamic-module semantics; extra JavaScript object properties are unread at runtime, not validated or rejected. For `JwtModule.forRootAsync(...)`, dependencies must come from a globally visible module export or bootstrap runtime providers in the application graph that `JwtRuntimeModule` can resolve. An ordinary sibling or parent module export alone, and a provider local only to a parent module's providers, are not visible to the JWT options provider. `JwtModule.forRootAsync(...)` performs no implicit module or provider discovery. When using asymmetric access tokens with HMAC refresh tokens, configure `refreshToken.algorithms` explicitly; do not add HS algorithms to the access-token list solely for refresh tokens. |
| NestJS `JwtService.signAsync()` / `verifyAsync()` or synchronous-looking `sign()` / `verify()` migration | `await JwtService.sign(...)` and `await JwtService.verify(...)` from `@fluojs/jwt` | fluo exposes Promise-returning `sign()` and `verify()` directly; it has no `signAsync()` or `verifyAsync()` aliases. Do not pass either unresolved Promise as a token or claims object. `decode()` remains synchronous, but it only parses unverified input and must never make an authorization decision. Follow the complete [JWT refresh learning path](https://github.com/fluojs/fluo-books/blob/main/book/beginner/ch14-jwt.md#145-refresh-token-rotation) for durable storage, rotation, and endpoint wiring. |
| NestJS HTTP server lifecycle hooks or late WebSocket server mutation when moving to Cloudflare Workers | `@fluojs/platform-cloudflare-workers` plus `CloudflareWorkersWebSocketModule.forRoot()` from `@fluojs/websockets/cloudflare-workers` | Workers expose a host-owned `fetch(request, env, ctx)` boundary rather than a server socket. The exported `fetch` handler receives no host-invoked shutdown callback. An application-owned trigger outside `worker.fetch` may call `await worker.close()` directly. A management route inside the same `worker.fetch` must return its current response, then use `ctx.waitUntil(worker.close())` or an equivalent non-self-awaiting mechanism; awaiting it there waits for its own active request to drain and reaches the shutdown timeout. `listen()` only binds the fluo dispatcher; register the Worker WebSocket module in the application graph so bootstrap configures its binding before that listen boundary. Each accepted request is tracked through `ctx.waitUntil(...)`. A successful host `close()` is restartable: the next `fetch(...)` bootstraps a fresh application, rerunning bootstrap hooks and reconstructing singleton providers. Bootstrap receives only the predeclared root module and options; request `env` is attached during dispatch, so it cannot supply `ConfigModule.forRoot(...)` or singleton bootstrap providers. Keep independently available pre-registration values in bootstrap configuration. Read, validate, and narrow selected fetch-time bindings from `RequestContext`, then pass application-shaped values into provider methods. |
| `@Injectable()` provider marker | provider class or provider definition listed in `@Module(...).providers` | fluo does not use `@Injectable()` as a required provider registration step. |
| `@Injectable({ scope: Scope.REQUEST })` or `@Injectable({ scope: Scope.TRANSIENT })` | explicit provider registration with `@Scope('request')` / `@Scope('transient')`, or a provider `scope: 'request'` / `scope: 'transient'` | Providers are singleton by default. A request-scoped provider must resolve from a `createRequestScope()` child; it is not promoted through NestJS-style scope bubbling. |
| `@Optional()` with `@Inject(TOKEN)` | class-level `@Inject(Optional.create(TOKEN))` from `@fluojs/core` and `@fluojs/di`, or provider `inject: [Optional.create(TOKEN)]` | `Optional.create(TOKEN)` is a token wrapper, not a decorator. An unregistered optional token resolves to `undefined`; the constructor parameter must allow `undefined`. |
| constructor type reflection via `emitDecoratorMetadata` | `@Inject(TokenA, TokenB)` from `@fluojs/core` | Constructor dependencies are declared explicitly in decorator argument order. |
| property injection such as `@Inject(TOKEN) private value` | class-level `@Inject(TOKEN)` plus a matching constructor parameter | fluo's `@Inject(...)` is a standard class Decorator that declares constructor Tokens in parameter order. It is not a property or constructor-parameter Decorator. |
| `class-validator` / decorator-driven DTO validation | `@fluojs/validation` with Standard Schema support, including Zod and Valibot | This is a fluo-native validation surface, not class-validator compatibility. Ordinary validators skip `null` / `undefined`, requiredness uses `@IsDefined()`, plain-object materialization retains safe own enumerable extra properties by default, supports opt-in rejection through `materialize(..., { undeclaredProperties: 'reject' })`, and validation groups are unsupported. |
| `@ValidateNested()` plus class-transformer `@Type(() => ChildDto)` | `@ValidateNested(() => ChildDto)` from `@fluojs/validation` | The nested DTO target is an explicit decorator argument. Remove `@Type(...)` and the class-transformer import; fluo does not consume class-transformer metadata or reflected design types. |
| `nestjs-i18n` `I18nModule.forRoot(...)`, request locale resolvers, request-scoped `I18nContext`, and localized validation filters | `I18nModule.forRoot(...)` from `@fluojs/i18n`; `createAcceptLanguageLocalePolicyResolver(...)`, `resolveHttpLocale(...)`, and `getHttpLocale(...)` from `@fluojs/i18n/http`; `localizeDtoValidationError(...)` from `@fluojs/i18n/validation` | Resolve asynchronous catalog and configuration inputs before the synchronous root registration described below. Then resolve and store each locale at an application-owned request boundary and pass it explicitly to translation and validation localization. fluo does not discover NestJS resolver classes or expose an implicit request-locale global. |
| `SwaggerModule.createDocument(...)` and `SwaggerModule.setup(...)` | `OpenApiModule.forRoot({ title, version, sources, descriptors, documentPath, ui, uiPath, swaggerUiAssets })` from `@fluojs/openapi` | OpenAPI adoption is explicit: list every documented controller in `sources`, pass prebuilt HTTP handler mappings in `descriptors`, or use both. fluo does not scan the application module graph for controllers. `documentPath` and `uiPath` default to `/openapi.json` and `/docs`; assign distinct values to each module instance when serving multiple documents. Swagger UI serves only when `ui: true`, and `swaggerUiAssets` can replace the default CSS and JavaScript URLs. Normalized runtime route collisions fail bootstrap with `RouteConflictError`. |
| `@nestjs/graphql` resolver discovery, reflected return types, parameter decorators, and `forRootAsync(...)` | `GraphqlModule.forRoot(...)`, `GraphqlModule.forRootAsync({ inject, useFactory })`, module providers, `@Resolver`, root operation decorators, `@FieldResolver`, `@Args`, `@Parent`, `@Context`, and `listOf(...)` from `@fluojs/graphql` | Register resolver classes as providers in compiled modules. The `resolvers` option is an optional allowlist/filter over those discoverable classes; omitting it or passing an empty list allows every decorated registered candidate. fluo does not infer providers or GraphQL output types from metadata. Object results require `outputType`, arrays require `outputType: listOf(ItemType)`, and omitted output types use GraphQL `String`. Object fields attach to a named code-first output type through `@Resolver('TypeName')`. Because TC39 standard decorators do not support parameter decorators, place `@Args(index?)`, `@Parent(index?)`, and `@Context(index?)` on the field resolver method with distinct indexes. Code-first field argument DTO binding is supported through `@FieldResolver({ input: InputDto })`, optional `argTypes`, and `@Args(index?)`; `input` and `@Args()` require each other and are invalid on root operations. Async registration supports only explicit `inject` tokens and `useFactory`; NestJS-style `imports`, `useClass`, `useExisting`, and implicit provider discovery remain unsupported, as do schema-first field-resolver attachment and `@Subscription({ topics })`. Optional WebSocket subscriptions require a server-backed Node HTTP/S adapter. |
| Controller parameter decorators such as `@Param()`, `@Query()`, `@Body()`, `@Headers()`, `@Req()`, and `@Res()`, plus `Pipe` / `ValidationPipe` transformation | `@RequestDto(...)` with field-level `@FromPath(...)`, `@FromQuery(...)`, `@FromBody(...)`, `@FromHeader(...)`, `@FromCookie(...)`, and `@Convert(...)` from `@fluojs/http`; a `RequestContext` handler parameter for advanced request/response access | fluo does not expose NestJS-style controller parameter decorators or a public parameter Pipe stage. Bind one request DTO, declare each field source, use `@Convert(...)` for number/boolean/date/domain conversion, then validate the materialized DTO with the validation package. Prefer `RequestContext`'s portable request/response facades for advanced access; under `@fluojs/platform-fastify`, `request.raw` is Node.js `IncomingMessage` while `response.raw` is `FastifyReply`. |
| `createApplicationContext()` standalone bootstrap | `FluoFactory.createApplicationContext(AppModule)` | Standalone application context exists in `@fluojs/runtime`. |
| `Test.createTestingModule({ imports: [...] }).overrideModule(...)` | `Test.createTestingModule({ rootModule }).overrideModule(...)` from `@fluojs/testing` | fluo testing uses an explicit `rootModule` and replacement compile seam so tests preserve authored module identity without mutating module metadata globally. |
<!-- fluo-prisma-transaction-boundary: interceptor=removed;replacement=application-owned-request-transaction -->
| NestJS request transaction interceptor | Service `@Transaction()` from the persistence package, or explicit `requestTransaction(...)` at the controller/request boundary | Package-provided request transaction interceptors are removed and have no compatibility exports. Drizzle has no compatibility interceptor export. Keep business transactions on services. When an entire request must share one boundary, use an application-owned interceptor or controller boundary that calls `PrismaService.requestTransaction(...)`, `DrizzleDatabase.requestTransaction(...)`, or `MongooseConnection.requestTransaction(...)` and forwards `RequestContext.request.signal`. |
| `@HealthCheck()` controller method with `HealthCheckService.check([...])` | `TerminusModule.forRoot({ indicators, indicatorProviders, readinessChecks })` from `@fluojs/terminus` | Module-level registration is the primary API so runtime `/health` and `/ready` routes include indicator and platform diagnostics consistently. Custom `HealthIndicator` instances belong in `indicators`; DI-backed built-ins belong in `indicatorProviders` through their `create*HealthIndicatorProvider()` factory. Runtime-owned routes do not adopt NestJS controller `@HealthCheck()` or `@UseGuards()` metadata, so apply protection at an application/adapter middleware, network-policy, or deployment boundary. |
| NestJS Terminus memory/disk, Redis, Prisma, Drizzle, HTTP, or custom checks | `@fluojs/terminus/node`, `@fluojs/terminus/redis`, root built-ins, and `HealthIndicator` | Import Node memory/disk helpers from `@fluojs/terminus/node` and Redis helpers from `@fluojs/terminus/redis`; Prisma, Drizzle, and HTTP indicators are root exports. The Redis subpath preserves the optional-peer boundary, while Node helpers remain root-exported only for compatibility. Port custom checks by implementing `HealthIndicator` and registering the instance in `indicators`, or use the matching provider factory when its dependency comes from DI. |
| NestJS Prometheus module registration or a shared `prom-client` registry | `MetricsModule.forRoot(...)`, `MetricsService`, and `METRICS_REGISTRY` from `@fluojs/metrics`; `Registry` from `@fluojs/metrics/integration` | This is a fluo-native Prometheus integration, not a NestJS Dynamic Module compatibility layer. Configure final options synchronously before module composition. `GET /metrics` is the default scrape route and HTTP collectors are opt-in through `http`. Each application bootstrap gets an isolated registry unless `FluoFactory.create(..., { providers: [{ provide: METRICS_REGISTRY, useValue: registry }] })` explicitly supplies a shared registry. |
| `@nestjs/throttler` global throttler setup | `ThrottlerModule.forRoot(...)` plus explicit `@UseGuards(ThrottlerGuard)` from `@fluojs/throttler` / `@fluojs/http` | Module registration provides the policy and guard provider; route enforcement starts only where the guard is attached. |
| `@WebSocketGateway()` with `@SubscribeMessage()` and parameter decorators | `@WebSocketGateway()` with `@OnMessage(event?)`, positional handler arguments, and optional `WebSocketRoomService` from `@fluojs/websockets` | fluo websocket handlers receive `(payload, socket, request, socketId)` directly. The stable `socketId` can be passed to `WebSocketRoomService`. There are no Nest-style `@MessageBody()`, `@ConnectedSocket()`, or `@SubscribeMessage()` parameter/decorator rewrites. |
| NestJS Socket.IO gateway return values, gateway `path`, scoped providers, or `@WebSocketServer()` | `@fluojs/socket.io` plus `@fluojs/websockets` decorators with `@OnMessage(...)`, explicit acknowledgement callbacks, singleton gateway registration, and `@Inject(SOCKETIO_SERVER)` | Socket.IO handlers do not turn return values into implicit emits or ACK replies. fluo maps `@WebSocketGateway({ path: '/chat' })` to the Socket.IO namespace `/chat`, while the Engine.IO request path stays `/socket.io/`; do not carry over a NestJS Engine.IO `path` assumption. Register migrated gateways as singleton providers/controllers because request/transient gateways are warned and skipped. `serverBacked` is unsupported for Socket.IO gateways. Install/import the websockets companion for decorators and inject `SOCKETIO_SERVER` when migrating gateway-server access, multi-room emits, or volatile delivery. |
| `@nestjs/cache-manager` / `CacheModule.register(...)` / `registerAsync(...)` | `CacheModule.forRoot(...)`, `CacheModule.forRootAsync({ inject, useFactory, global? })`, `CacheService`, and cache decorators from `@fluojs/cache-manager` | Use synchronous registration after preparing final Redis/custom stores, or injected-factory async registration when final store, TTL, namespace, or key strategy depends on DI or bootstrap work. Async dependencies must come from bootstrap runtime providers or globally visible exports; NestJS `imports`, `useClass`, and `useExisting` are unsupported. Inject `CacheService` for manual cache operations, use `httpKeyStrategy` or `@CacheKey(...)` for request-aware keys, express `ttl` in seconds, map `isGlobal` to module-local `global`, and re-express NestJS store adapters as fluo `CacheStore` values. |
| `@nestjs/event-emitter` / `@OnEvent()` handlers | `EventBusModule.forRoot(...)`, `EventBusService.publish(event, options?): Promise<EventPublishResult>`, and `@OnEvent(EventClass)` from `@fluojs/event-bus` | Event routing is class-based, `static eventKey` stabilizes distributed transport channels, handlers are discovered only from singleton providers/controllers, and awaited or background publish work remains in shutdown drain tracking. This is the only public publication path. A listener that throws or rejects is logged and isolated for local and inbound transport dispatch, so other matching listeners continue; that listener failure alone does not reject `publish(...)` or surface through inbound callback completion. The narrow `@fluojs/event-bus/integration` subpath is only a shutdown coordinator seam for first-party integration. |
| `@nestjs/cqrs` command/query/event handlers and sagas | `CqrsModule.forRoot(...)`, standard `@CommandHandler(...)`, `@QueryHandler(...)`, `@EventHandler(...)`, and `@Saga(...)` from `@fluojs/cqrs` | CQRS discovery scans singleton providers only, not controllers or emitted design metadata. Commands and queries remain point-to-point; event handlers and sagas fan out by provider token before delegated `@fluojs/event-bus` publication. |
| `ClientsModule.register(...)`, injected `ClientProxy`, and NestJS broker transport options | `MicroservicesModule.forRoot({ transport })`, `MICROSERVICE` typed as `Microservice`, and transport adapters from `@fluojs/microservices/<transport>` | Registration and the programmatic facade stay on root `@fluojs/microservices`; NATS, Kafka, and RabbitMQ collaborators remain application-owned, and `send()`, `emit()`, and `close()` have distinct completion boundaries described below. |
| NestJS `@MessagePattern(...)` / `@EventPattern(...)` handler discovery and provider metadata | TC39 standard pattern decorators from `@fluojs/microservices` plus explicit module `providers` or `controllers` registration | fluo discovers decorated public instance methods only on classes registered in the compiled module graph. It does not scan NestJS metadata, `reflect-metadata`, or emitted design types. |
| NestJS Redis async module registration or shared Redis Pub/Sub clients | `RedisModule.forRoot(...)`, named `RedisModule.forRoot({ name, ... })`, and `getRedisClientToken(name)` from `@fluojs/redis` | fluo Redis registration is synchronous and each `forRoot(...)` call creates a client from final options. Resolve environment-specific options before registration; do not pass or expect the module to adopt an externally created client. Keep Pub/Sub subscribers on a dedicated duplicate or named client instead of reusing the ordinary command client. Register every `getRedisClientToken(name)` consumer in the importing module graph `providers`; `@Inject(...)` marks constructor tokens but does not register the class. |
| `@nestjs/bull` / `@nestjs/bullmq` processor discovery through `@Processor(...)`, `@Process(...)`, or provider metadata | `RedisModule.forRoot(...)`, `QueueModule.forRoot(...)`, singleton `@QueueWorker(JobClass, options?)` providers, and explicit `@Inject(...)` from `@fluojs/queue`, `@fluojs/redis`, and `@fluojs/core` | fluo discovers only decorated singleton providers/controllers in the compiled module graph. Workers expose `handle(job)`; Queue does not read NestJS metadata or automatically preserve a legacy Bull/BullMQ `queueName`, named job, persisted payload, or their topology. Queue requires Node.js `>=24.0.0 <27`, matching its mandatory runtime dependency. |
| `@InjectQueue('queue')` producers calling `queue.add('job', payload)` or `queue.add(payload)` | `@Inject(QueueLifecycleService)` (or the `QUEUE` / `getQueueToken(scope)` facade) calling `queue.enqueue(new JobClass(...))` from `@fluojs/queue` | fluo has no name-and-payload producer signature. `enqueue(job)` resolves the worker from the job instance's exact constructor and takes the BullMQ queue/named job from that worker's registered `jobName`, so the job-name string is no longer a producer argument. A plain payload object has `Object` as its constructor and cannot identify a registered JobClass worker; because `enqueue<TJob extends object>` accepts any object, that mistake type-checks and is rejected only at runtime with `No @QueueWorker() registered for job type Object.` |
| `@nestjs/schedule` decorators, `SchedulerRegistry`, or `CronJob` handles | `CronModule.forRoot(...)`, public-method `@Cron` / `@Interval` / `@Timeout`, and `SCHEDULING_REGISTRY` from `@fluojs/cron` | Rename NestJS `timeZone` to fluo `timezone`. Do not carry `waitForCompletion`, `utcOffset`, `unrefTimeout`, `disabled`, `threshold`, or `initialDelay`: fluo has no equivalent options. `@Cron` accepts only a cron-expression string, so resolve NestJS `Date` / Luxon `DateTime` absolute schedules in application code instead of replacing them with startup-relative `@Timeout`. Rewrite named `@Interval(name, ms)` / `@Timeout(name, ms)` overloads as `(ms, { name })`. Resolve `ScheduleModule.forRootAsync(...)` inputs before synchronous `CronModule.forRoot(...)`; set `{ global: true }` explicitly because fluo defaults to module-local visibility, and own category-switch alternatives through application composition or dynamic registration. fluo starts decorator-discovered tasks during application bootstrap, starts dynamic registry tasks when added to a started registry, and exposes read-only task descriptors instead of live scheduler handles. |
| NestJS mailer async registration, implicit transporter discovery, or `MailerService.sendMail(...)` | `EmailModule.forRoot(...)` / `forRootAsync({ inject, useFactory, global? })`, explicit `EmailTransport` selection, and `EmailService.send(...)` or `sendNotification(...)` from `@fluojs/email` | fluo email async registration supports injected factory options only. Register dependencies in the application module graph first, list tokens in `inject`, and set `global: false` only when opting out of the default global provider visibility. Choose an application-owned portable transport, the factory-owned Node SMTP transport from `@fluojs/email/node`, or a wrapper around an existing caller-owned Nodemailer transporter; there is no `MailerService` compatibility API or implicit transport discovery. |
| NestJS-style notification modules, decorator-discovered channel providers, or implicit queue/event integrations | `NotificationsModule.forRoot({ channels, queue?, events?, global? })` or `NotificationsModule.forRootAsync({ inject, useFactory, global? })` from `@fluojs/notifications` | fluo notifications registration uses explicit `NotificationChannel` values passed in `channels`. Queue adapters and event publishers are application-owned seams, not module-owned resources, and `NotificationsService` is global by default unless `global: false` is set. |
| NestJS Slack modules that assume `imports`, `useClass`, `useExisting`, a package-level multi-client registry, or `isGlobal` | `SlackModule.forRoot({ ..., global? })` or `SlackModule.forRootAsync({ inject, useFactory, global? })` from `@fluojs/slack` | fluo Slack async registration consumes injected factory options only. Register dependencies in the application module graph first, list their tokens in `inject`, return final Slack options from `useFactory`, and compose app-owned modules/providers or facades for multiple clients. |
| NestJS Discord modules that assume `imports`, `useClass`, `useExisting`, `isGlobal`, or custom internal provider tokens | `DiscordModule.forRoot({ ..., global? })` or `DiscordModule.forRootAsync({ inject, useFactory, global? })` from `@fluojs/discord` | fluo Discord registration is singleton-oriented and injected-factory-only for async setup. The package exports `DiscordService`, `DiscordChannel`, and `DISCORD_CHANNEL` globally by default unless `global: false` is set; internal provider helpers and option tokens are intentionally private. |

## Email Transport, Ownership, and Delivery Migration

For a concise migration checklist, see [delivery and transport ownership](../guides/email-delivery.md).

<!-- fluo-email-nestjs-migration: async=injected-factory->supported;async-negative=imports->unsupported,useClass->unsupported,useExisting->unsupported;ownership=portable->application,node-factory->email-module,nodemailer->caller;delivery=direct->pre-rendered,template->rendered;precedence=notification.subject->rendered.subject,payload.text->rendered.text,payload.html->rendered.html,payload.to->notification.recipients;api=EmailModule.forRootAsync,inject,useFactory,global: false,EmailTransport,NodemailerEmailTransport.createFactory(...),NodemailerEmailTransport.create(...),EmailService.send(...),EmailService.sendNotification(...),payload.templateData -->

NestJS mailer configuration commonly mixes configuration lookup, transporter construction, template rendering, and delivery calls. In fluo, keep those decisions explicit at the application boundary:

For injected async configuration, use `EmailModule.forRootAsync({ inject, useFactory, global: false })`; `global: false` is optional and keeps the returned module local.

1. For a portable HTTP, API, Bun, Cloudflare, or custom implementation, provide an `EmailTransport` or `EmailTransportFactory` to the root `@fluojs/email` package. The application chooses its `kind`, creates the transport, and sets `ownsResources` when the email module must close a factory-created resource.
2. For a first-party Node SMTP transporter that the email module owns, use `NodemailerEmailTransport.createFactory(...)` from `@fluojs/email/node`. Its factory advertises ownership, so bootstrap verification and shutdown close apply to the transporter it creates.
3. For an existing Nodemailer transporter that another application component creates and closes, wrap it with `NodemailerEmailTransport.create(...)` (e.g. `NodemailerEmailTransport.create({ transporter })`). The wrapper satisfies the shared transport contract without transferring resource ownership; do not set up a second close path through `EmailService`.

```ts
import { EmailModule, type EmailTransport } from '@fluojs/email';
import {
  NodemailerEmailTransport,
  type NodemailerTransporter,
} from '@fluojs/email/node';

declare const providerTransport: EmailTransport;
declare const existingTransporter: NodemailerTransporter;

const portableTransport = {
  kind: 'transactional-http',
  create: () => providerTransport,
  ownsResources: false,
};

EmailModule.forRoot({ transport: portableTransport });
EmailModule.forRoot({
  transport: NodemailerEmailTransport.create({ transporter: existingTransporter }),
});
```

`EmailService.send(...)` replaces a direct `MailerService.sendMail(...)` call when the caller already has a complete, pre-rendered `EmailMessage`: recipients, subject, body, and optional attachments or headers. Do not add template fields to `EmailMessage`.

Use `EmailService.sendNotification(...)` for template-backed delivery. Pass the template key on the notification, put renderer-specific values in `payload.templateData`, and register an `EmailTemplateRenderer` on `EmailModule`. Rendering runs only when both a template and renderer are present. Its `subject`, `text`, and `html` are fallbacks: an explicit notification `subject` wins over the rendered subject, while `payload.text` and `payload.html` win over rendered bodies. `payload.to` wins over notification `recipients`. See the [email chapter](../../book/intermediate/ch16-email.md) for executable registration and renderer examples.

Do not carry NestJS `imports`, `useClass`, `useExisting`, `MailerService` compatibility, implicit transport discovery, or implicit template fields across this boundary.

## Mongoose Root and Feature Migration

NestJS commonly splits `MongooseModule.forRoot(...)` at the root and `MongooseModule.forFeature(...)` model registration in feature modules. fluo keeps both operations application-owned: create the concrete connection, compile models on that connection, then register the already-created connection with `MongooseModule`. Register the repository and service as explicit module providers and declare each constructor dependency with `@Inject(...)`.

```ts
import { Inject, Module } from '@fluojs/core';
import { MongooseConnection, MongooseModule, Transaction, type MongooseModelFacade } from '@fluojs/mongoose';
import mongoose from 'mongoose';

type UserDocument = { readonly _id: string; readonly email: string };
type UserCreateModel = MongooseModelFacade<Promise<readonly [UserDocument]>>;

const connection = mongoose.createConnection('mongodb://localhost:27017/app');
const userSchema = new mongoose.Schema({ email: { type: String, required: true } });
connection.model('User', userSchema);

@Inject(MongooseConnection)
class UserRepository {
  constructor(readonly conn: MongooseConnection) {}

  async create(email: string) {
    return this.conn.model<UserCreateModel>('User').create([{ email }]);
  }
}

@Inject(UserRepository)
class UserService {
  constructor(private readonly users: UserRepository) {}

  @Transaction()
  async register(email: string) {
    return this.users.create(email);
  }
}

@Module({
  imports: [
    MongooseModule.forRoot({
      connection,
      dispose: (registeredConnection) => registeredConnection.close(),
      strictTransactions: true,
    }),
  ],
  providers: [UserRepository, UserService],
})
export class AppModule {}
```

`MongooseConnection.model(...)` merges the ambient session into the supported facade operations (`create`, `find`, `findOne`, `aggregate`, and `bulkWrite`) while preserving existing option fields. The `create(...)` session path requires `create([docs], options?)`; positional document arguments are not rewritten. `@Transaction()` resolves `this.conn`, the transaction-capable service itself, or one unique nested `this.*.conn` collaborator. If more than one nested repository connection is possible, pass an explicit accessor such as `@Transaction((self: ReportingService) => self.analytics.conn)` so the transaction target cannot be selected ambiguously.

## OpenAPI Contract Differences

NestJS Swagger migration is not one-to-one at the generated-document boundary:

- fluo injects `400`, `401`, `403`, `404`, and `500` responses plus an `ErrorResponse` schema by default, without replacing an explicitly declared response. Review that generated error contract before regenerating clients, or select `defaultErrorResponsesPolicy: 'omit'` when legacy clients must not receive the injected responses.
- fluo derives `operationId` from the controller tag, handler name, HTTP method, and normalized path; collisions receive numeric suffixes. If generated clients require legacy operation identifiers, use `documentTransform` to rename the generated operation IDs before serving the document, then validate the transformed output with the client generator.
- In `OpenApiModule.forRootAsync(...)`, `documentPath` and `uiPath` belong to the outer registration object because their routes compile before `useFactory(...)` resolves. Keep routes beside `inject` and `useFactory`, and return document configuration from the factory; factory-returned paths cannot reconfigure the registered routes.

## GraphQL Field Resolver DTO Arguments

The prior migration limitation for field argument DTO binding is superseded for code-first object fields. Put GraphQL argument fields on an `InputDto` with `@Arg(...)`, pass it through `@FieldResolver({ input: InputDto })`, and bind the materialized, validated DTO with `@Args(index?)`. `@Args()`, `@Parent()`, and `@Context()` are TC39 method decorators, so every binding must use a distinct zero-based method index; duplicate indexes fail during decorator evaluation. Bootstrap rejects `input` without `@Args()`, `@Args()` without `input`, and every one of these bindings on root operations. Request-scoped root and field resolvers share one HTTP or subscription operation container. Schema-first field-resolver attachment remains unsupported.

### Field Resolver DTO Limitation

Code-first `@FieldResolver({ input: InputDto })` with `@Args(index?)` is supported. The remaining limitation is schema-first field-resolver attachment only.

## GraphQL Migration Boundaries
<!-- fluo:graphql-nestjs-migration: principal=before-graphql; connection-params=untrusted-record; endpoint=fixed-/graphql; nest-path-option=unsupported; root-signature=input-context; decorator-targets=public-instance; private-static-targets=rejected; output-nullability=explicit; root-default=nullable; root-required=nullable-false; arg-nullability=nullable; resolver-scope=request; operation-disposal=completion-or-disconnect; async-iterable-cleanup=application-owned; field-resolver=code-first; schema-first-field-resolver=unsupported; nest-dynamic-module=unsupported; parameter-decorators=unsupported -->

### Authorization, Context, and Endpoint

NestJS resolver guards and `GqlExecutionContext` do not transfer to `@fluojs/graphql`. Only bootstrap/application middleware registered before GraphQL consumes a request can establish `requestContext.principal`; HTTP route guards registered after `GraphqlModule` do not run. Authorize each operation in its resolver using `context.principal`. For WebSocket subscriptions, `GraphQLContext.connectionParams` is an untrusted `Record<string, unknown>` supplied by the client. Parse and authorize it in application-owned subscription setup before creating or using an application stream; never treat a token-shaped `connectionParams` value as an authenticated principal.

`GraphqlModule` mounts the GraphQL HTTP endpoint at the fixed `/graphql` path. Do not migrate a NestJS `GraphQLModule.forRoot({ path })` setting as though it were a fluo option.

Root operations receive their materialized input (or `undefined` when no input is declared) as the first method argument and `GraphQLContext` as the second. NestJS root `@Args()`, `@Context()`, and `GqlExecutionContext` parameter assumptions do not apply:

```ts
@Resolver()
class AccountResolver {
  @Query({ input: AccountInput, outputType: AccountType })
  account(input: AccountInput, context: GraphQLContext) {
    return this.accounts.findAuthorized(input.id, context.principal);
  }
}
```

`@Args()`, `@Parent()`, and `@Context()` are only for code-first object field resolvers. All resolver decorators target public instance members: `@Query()`, `@Mutation()`, `@Subscription()`, `@FieldResolver()`, `@Args()`, `@Parent()`, and `@Context()` reject private or static methods, while `@Arg()` rejects private or static fields.

### Schema and Lifetime Checks

Before cutover, compare the generated fluo SDL with the NestJS schema rather than relying on TypeScript types:

- Root `outputType` is never inferred: omitting it produces GraphQL `String`; preserve object and list shapes with an explicit output type and `listOf(...)`. Root `@Query`, `@Mutation`, and `@Subscription` return types default to nullable, including that default `String`.
- Preserve required root returns with `nullable: false` on the root decorator, for example `@Query({ nullable: false, outputType: AccountType })` or `@Query({ nullable: false, outputType: listOf(AccountType) })`. A required list is `[Account]!`, not `[Account!]!`: item nullability is unchanged. Returning `null` from a required root raises a GraphQL error and nulls top-level data, so only require a field whose resolver returns a value or throws. An omitted option or `nullable: true` remains nullable.
- Preserve object fields separately: a newly added code-first object field becomes non-null only with `nullable: false` on `@FieldResolver`, while an omitted option or `nullable: true` stays nullable. Preserve existing non-null wrappers in the declared GraphQL object output type.
- `@Arg(...)` fields produce nullable scalar or list GraphQL arguments. Validation can reject an absent value at execution time, but it does not make the schema argument non-null. Treat a NestJS-required GraphQL argument as a compatibility gap until the emitted SDL matches the required contract; do not silently accept a widened nullable argument.

Resolvers that inject request-scoped providers must themselves use `@Scope('request')`. fluo creates one operation DI container for every HTTP request and WebSocket operation, shares it among that operation's root and field resolvers, then disposes it on HTTP completion, operation completion, or disconnect. That DI disposal does not own external event subscriptions: the application must return a typed `AsyncIterable` and close application resources when GraphQL stops consuming it.

```ts
type Notification = { id: string; message: string };

async function* ownedNotifications(
  source: AsyncIterable<Notification>,
  close: () => Promise<void>,
): AsyncIterable<Notification> {
  try {
    yield* source;
  } finally {
    await close();
  }
}

@Resolver()
class NotificationResolver {
  @Subscription({ outputType: NotificationType })
  notifications(_input: undefined, context: GraphQLContext): AsyncIterable<Notification> {
    const principal = requireAuthorizedPrincipal(context.principal);
    return ownedNotifications(
      this.events.subscribe(principal.id),
      () => this.events.unsubscribe(principal.id),
    );
  }
}
```

The runtime rejects subscription resolver results that are not `AsyncIterable`; returning a NestJS `Observable` or an application resource without iterator cleanup is not a compatible migration.

## Breaking Differences

- Decorators MUST follow the TC39 standard model. NestJS legacy decorator assumptions do not carry over.
- Dependency injection is NEVER inferred from constructor types. fluo requires explicit `@Inject(...)` declarations for constructor dependencies.
- NestJS property injection MUST become constructor injection. Put `@Inject(TokenA, TokenB)` on the class and keep its Token order aligned with the constructor parameters; do not attach `@Inject(...)` to properties or parameters.
- NestJS provider scopes are not scope bubbling. Declare a fluo provider as `@Scope('request')`, `@Scope('transient')`, or with its explicit provider `scope`; singleton remains the default. Resolve request-scoped providers only from `createRequestScope()`: resolving one from the root throws `RequestScopeResolutionError`, and injecting one into a singleton throws `ScopeMismatchError`.
- NestJS `@Optional()` must become `Optional.create(Token)` inside the class-level `@Inject(...)` token list or a provider `inject` array. `Optional.create(...)` is not a property, parameter, or class decorator; an absent registration resolves as `undefined`.
- NestJS Module `forwardRef(...)` has no fluo equivalent. Break Module import cycles by extracting shared Providers into a separate Module or package. fluo's `ForwardRef.create(...)` only defers lookup for one dependency Token in class-level `@Inject(...)` or Provider `inject`; it does not resolve Module cycles or true constructor cycles.
- HTTP listening is adapter-first. `FluoFactory.create(...)` does not select a platform implicitly: it may build an adapterless application shell, but `listen()` requires an application created with an explicit adapter.
- NestJS `beforeApplicationShutdown` is unsupported and does not add a phase between fluo's documented shutdown hooks. Move preparation to `onModuleDestroy()` when it must precede application-wide signal cleanup, or to `onApplicationShutdown(signal?)` when it needs the signal. Do not introduce a compatibility shim, fallback, alias, or new runtime hook; the four-hook contract and its startup/shutdown ordering remain unchanged.
- `@nestjs/config` migration is not an async Dynamic Module or namespace-loader clone. `@fluojs/config` exposes synchronous `ConfigModule.forRoot(...)`; pass ambient process values through the explicit `processEnv` option, validate the merged snapshot with a synchronous Standard Schema `schema`, and use `global?: boolean` with default global visibility instead of NestJS `isGlobal`. Await remote secrets and NestJS `load` factories at the application bootstrap boundary before module graph construction, but preserve their nested objects in `defaults` or `runtimeOverrides`; plain objects deep-merge and remain available through dot-path `ConfigService` lookups.
- Configuration can be resolved in `FluoFactory.create(AppModule)` or `FluoFactory.createApplicationContext(AppModule)` without an HTTP adapter. Only `listen()` has the adapter requirement. When an adapter option such as `port` comes from configuration, prepare one validated snapshot before HTTP application creation, register that same snapshot with `ConfigModule`, and construct the adapter from it. `app.listen(port)` does not select a platform or port.
- Validation MUST be migrated to the Standard Schema direction instead of keeping a `class-validator`-first contract.
- Nested DTO validation MUST name its target explicitly with `@ValidateNested(() => ChildDto)`. fluo does not consume class-transformer `@Type(...)`, `reflect-metadata`, or emitted design metadata to infer nested constructors.
- NestJS controller parameter decorators, Pipe, and `ValidationPipe` migration are not parameter-for-parameter replacements. Replace `@Param()`, `@Query()`, `@Body()`, `@Headers()`, `@Req()`, and `@Res()` assumptions with one `@RequestDto(...)`, field-level source decorators, `@Convert(...)`, and an explicit `RequestContext` handler parameter when low-level access is necessary. Validation runs after DTO materialization instead of through a public controller-parameter Pipe stage.
- Do not expect `ClassSerializerInterceptor`-style post-processing after taking direct response ownership. Return DTOs without committing the response when `SerializerInterceptor` should shape them. If migrated code calls `RequestContext.response.send(...)`, `redirect(...)`, or a manual streaming helper, it must produce the final safe payload before that commit. Afterward, `SerializerInterceptor` bypasses serialization and returns the value it received from `next.handle()` unchanged; other interceptors may still transform the chain result. The dispatcher independently skips a second success-response write.
- Do not carry over `ValidationPipe` whitelist-stripping assumptions or class-validator group execution. Ordinary fluo validators skip `null` and `undefined`, so add `@IsDefined()` for required fields. When its input is a plain object, `materialize()` retains safe own enumerable extra properties by default. Pass `{ undeclaredProperties: 'reject' }` as its third argument for an explicit recursive rejection boundary; initialized and metadata-backed DTO fields plus binding aliases are accepted, extras produce `UNDECLARED_PROPERTY`, and nothing is silently stripped. This policy does not inspect already-created DTO instances. Decorator options do not support `groups` or `always`. Use separate DTOs, mapped DTOs, `@ValidateIf(...)`, or class-level validators for workflow-specific rules.
- NestJS i18n request-scoped context and resolver discovery do not carry over. Run `resolveHttpLocale(...)` with an ordered resolver list at an application-owned request boundary, read only the metadata stored on that `RequestContext` with `getHttpLocale(...)`, and pass its `locale` to each `I18nService` or `localizeDtoValidationError(...)` call. The validation helper does not read request state or a global locale implicitly.
- NestJS Passport migration is not full NestJS Passport compatibility. The Passport.js bridge adapts one explicitly registered strategy execution to fluo `AuthStrategy`; it does not install Passport middleware, sessions, serializers/deserializers, or automatic strategy discovery. It adds no implicit guards, request augmentation beyond the documented `requestContext.principal` mapping, or host middleware ownership. Session and serializer/deserializer migration remains application-owned.
- NestJS JWT async registration is not a dynamic-module shape clone. `JwtModule.forRootAsync({ inject, useFactory, global? })` requires every injected dependency to be registered in the application module graph first, and `useFactory` must return the final `JwtVerifierOptions`. The top-level `global?` controls returned module visibility and is distinct from the final `JwtVerifierOptions` returned by `useFactory`. NestJS `imports`, `useClass`, and `useExisting` are not part of the supported typed configuration and have no dynamic-module semantics; extra JavaScript object properties are unread at runtime, not validated or rejected. For `JwtModule.forRootAsync(...)`, dependencies must come from a globally visible module export or bootstrap runtime providers in the application graph that `JwtRuntimeModule` can resolve. An ordinary sibling or parent module export alone, and a provider local only to `AuthModule.providers`, are not visible to the JWT options provider. `JwtModule.forRootAsync(...)` performs no implicit module or provider discovery. When using asymmetric access tokens with HMAC refresh tokens, configure `refreshToken.algorithms` explicitly; do not add HS algorithms to the access-token list solely for refresh tokens.
- NestJS JWT method names do not preserve a synchronous boundary. fluo's `JwtService.sign(...)` and `JwtService.verify(...)` always return Promises, so every migrated call must use `await`; `signAsync()` and `verifyAsync()` aliases do not exist. `JwtService.decode(...)` is synchronous only because it parses without signature or claim verification. Treat every decoded value as attacker-controlled until `verify(...)` succeeds, and use the [JWT refresh learning path](https://github.com/fluojs/fluo-books/blob/main/book/beginner/ch14-jwt.md#145-refresh-token-rotation) when migrating refresh endpoints.
- OpenAPI migration is not a reflection-driven `SwaggerModule` replacement. `OpenApiModule` requires `title` and `version`, and documented operations must come from explicit `sources`, explicit `descriptors`, or both; application `controllers` are not inferred. Handler return values and TypeScript return types do not produce response schemas. Without `@ApiResponse(...)`, the generated success response contains only the method-derived or `@HttpCode(...)` status and an `OK` description; provide `schema` or `type` to `@ApiResponse(...)` for response content. Duplicate OpenAPI path/method operations use later-descriptor precedence, and module composition places explicit `descriptors` after discovered `sources`, so explicit descriptors win collisions.
- Controller decorators MUST be imported from `@fluojs/http`, while structural decorators such as `@Module` come from `@fluojs/core`.
- NestJS `@Sse()` handlers that return Observables MUST be rewritten to construct `SseResponse` or return an `AsyncIterable`. Manual `SseResponse` streams should call `send(...)` or `comment(...)` and close from request abort or application cleanup paths; managed async iterables are closed by the dispatcher when the request aborts or the response stream closes.
- `@fluojs/drizzle` uses service `@Transaction()` as the primary boundary and explicit `DrizzleDatabase.requestTransaction(...)` for controller/request-wide boundaries.
- Drizzle `@Transaction()` can infer a target from `this.db`, direct host properties, or nested `.db` properties. Services with multiple Drizzle clients MUST use an explicit accessor such as `@Transaction((self) => self.ordersDb)` instead of relying on property discovery.
- Drizzle defaults to fail-open direct execution when the registered handle lacks `database.transaction(...)` and `strictTransactions` is `false`. Set `strictTransactions: true` for migrated production flows that require rollback guarantees so missing transaction support fails readiness and helper calls instead of silently running without atomicity.
- Vite build and Vitest test transforms use the same `@fluojs/vite` public path. Generated non-Deno `vite.config.ts` files use `fluoDecoratorsPlugin()` for application `.ts` files, while generated `vitest.config.ts` files use `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })` for test/spec modules and their application imports. The plugin applies Babel's `{ version: '2023-11' }` decorator transform and preloads `@fluojs/core/metadata-preload` for every decorator-bearing transformed module. Do not re-enable legacy decorator compiler flags or assume direct esbuild handling owns either boundary.
- Mongoose transaction migration is not an interceptor-for-interceptor replacement. Remove the package interceptor import, keep an application-owned interceptor at the same chain position, and forward `RequestContext.request.signal` to `MongooseConnection.requestTransaction(...)`; use service `@Transaction()` for business atomicity.
- `@fluojs/mongoose` requires the application to provide a concrete connection from Mongoose; it does not create the connection, own model compilation, or close the connection unless a `dispose(connection)` hook is supplied.
- `MongooseConnection.model(...)` auto-binds ambient sessions only for `create`, `find`, `findOne`, `aggregate`, and `bulkWrite`. Unsupported model methods, `doc.save()`, raw `conn.current().model(...)` usage, and external utilities require explicit `conn.currentSession()` plumbing.
- Mongoose defaults to fail-open direct execution when the registered connection lacks both `connection.transaction(...)` and `startSession()` and `strictTransactions` is `false`. Set `strictTransactions: true` for migrated production flows that require MongoDB rollback guarantees so missing transaction support fails readiness and helper calls instead of silently running without atomicity.
- NestJS testing migration is not an implicit imports-array replacement. Use `Test.createTestingModule({ rootModule })`, call `overrideModule(OriginalModule, ReplacementModule)` before `compile()`, and create virtual request HTTP tests with `Test.createApp({ rootModule, ...options })` when adapter, provider, filter, or lifecycle options must be forwarded into runtime bootstrap.
- `TestingModuleRef` exposes the compiled module context for assertions, provider resolution, and dispatch helpers; `Test.createApp(...)` returns a request-driven app facade with its own `close()` lifecycle. Close the returned test app after each HTTP test instead of relying on NestJS-style shared application instance ownership.
- Testing migrations must keep fluo's explicit `rootModule` assumption, authored module identity, request-level guard/interceptor/filter assertions, and metadata-free boundaries visible in tests. Do not port NestJS specs by assuming design metadata, implicit provider discovery, or a singleton application fixture owns cleanup for every request-path test.
- NestJS Terminus controller-level `@HealthCheck()` handlers SHOULD be migrated to `TerminusModule.forRoot(...)` indicator and readiness registration. Direct `TerminusHealthService.check()` calls are available for tests or custom code, but they are not the primary endpoint registration API.
- `@fluojs/terminus` does not create a separate process-only liveness route by default. Keep the default `GET /health` aggregated health route and `GET /ready` readiness gate, and define any narrower process probe at the application or deployment layer.
- NestJS Prometheus migration is not an async Dynamic Module or implicit global-registry replacement. `MetricsModule.forRoot(...)` accepts final synchronous options only, so resolve environment-specific configuration before composing the application module. It creates a fresh `Registry` for each application bootstrap unless `METRICS_REGISTRY` is supplied through `FluoFactory.create(..., { providers })`; import `Registry` from `@fluojs/metrics/integration` and do not assume a NestJS or `prom-client` global registry is adopted. The former module `registry` option is removed. `GET /metrics` is enabled by default, `path: false` disables that scrape route, and built-in HTTP request collectors are installed only when `http: true` or an `http` options object is supplied.
- Throttler migration is not a global-module-for-global-enforcement replacement. `ThrottlerModule.forRoot(...)` registers defaults, while `ThrottlerGuard` must be activated with guard metadata on protected controllers or handlers.
- `@fluojs/throttler` exposes one module default plus class/method `@Throttle({ ttl, limit })` overrides. Multi-window policies such as burst plus sustained limits require explicit HTTP middleware, a custom `ThrottlerStore`, or an application-owned guard wrapper.
- `@nestjs/throttler` TTL values are milliseconds, while `@fluojs/throttler` `ttl` values are seconds. Convert the unit explicitly: `ttl: 60_000` in NestJS becomes `ttl: 60` in fluo. Copying the value directly changes a one-minute window into a 1,000-minute window.
- NestJS named skip metadata can use a method-level `false` value to reactivate throttling below a skipped class. fluo `@SkipThrottle()` has no argument and class- and method-level skips combine additively, so a skipped class cannot be reactivated on one method. Restructure the controller so the protected method is outside the skipped class, or use an application-owned guard wrapper when that policy is required.
- NestJS `ThrottlerModule.forRootAsync(...)` dynamic-module shapes are unsupported. Resolve async secrets, configuration, and store preparation at the application bootstrap boundary, then pass final synchronous options to `ThrottlerModule.forRoot(...)`.
- `ThrottlerGuard` and `keyGenerator` consume the HTTP `GuardContext` and `MiddlewareContext`; they are not WebSocket, GraphQL, RPC, or queue transport policies. Move equivalent limits to transport-owned guards or middleware at each of those boundaries.
- Do not assume persisted NestJS throttle windows continue in fluo. The packages use different bucket keys and storage call contracts, so the default migration starts a new window. When continuity is required, provide an application-owned compatibility store or use a bounded cutover that permits the existing windows to expire.
- Prefer `trustProxy` when migrating a proxy deployment. Declare the known proxy boundary with a hop count, CIDR list, or predicate so only that trusted suffix can supply `Forwarded`, `X-Forwarded-For`, host, or protocol metadata.
- `trustProxyHeaders: true` remains a broad legacy compatibility mode for applications that intentionally trust the complete forwarding chain. It is not direct-peer-only trust and is not recommended for new deployments.
- Malformed forwarding data fails closed to the direct transport identity; it never falls through from `Forwarded` or `X-Forwarded-For` to a lower-precedence client-IP header.
- `@fluojs/platform-express` requires Node.js `>=24.0.0 <27` and preserves Express only as the host engine. This bounded range excludes Node versions below 24 and Node 27+ to keep listener-level RFC `QUERY` ingress truthful. Before replacing a NestJS HTTP adapter, migrate controllers and providers to TC39 standard decorators, declare constructor tokens with class-level `@Inject(...)`, and use explicit module/provider registration. Keep `experimentalDecorators` and `emitDecoratorMetadata` disabled; changing the HTTP host does not preserve NestJS decorator, reflection metadata, or implicit dependency-discovery semantics.
- `@fluojs/platform-express` is not an implicit middleware translation layer. The adapter constructs and owns its Express application; adopting or reusing an existing Express application is unsupported. Native Express/Connect `(req, res, next)` middleware from a NestJS or Express migration must be supplied through the adapter's explicit `nativeMiddleware` option at construction time, which runs in array order before Express routing and fluo dispatch. After bootstrap, calling `use(...)` to append to the native stack is not a supported surface. A handler that calls `next()` continues into fluo; a handler that ends the response does not. Native failures stay in the Express error chain, and native middleware resources remain application-owned. Prefer rewriting portable behavior as fluo `Middleware` before it enters `FluoFactory.create({ middleware })`.
- `@fluojs/platform-express` is not an implicit middleware translation layer. The adapter constructs and owns its Express application; adopting or reusing an existing Express application is unsupported. Native Express/Connect `(req, res, next)` middleware from a NestJS or Express migration must be supplied through the adapter's explicit `nativeMiddleware` option at construction time, which runs in array order before Express routing and fluo dispatch. After bootstrap, calling `use(...)` to append to the native stack is not a supported surface. A handler that calls `next()` continues into fluo; a handler that ends the response does not. Native failures stay in the Express error chain, and native middleware resources remain application-owned. Prefer rewriting portable behavior as fluo `Middleware` before it enters `FluoFactory.create(AppModule, { middleware })`.
- Forwarded client IP headers are ignored unless `trustProxy` or `trustProxyHeaders: true` is configured behind a trusted proxy that overwrites `Forwarded`, `X-Forwarded-For`, or `X-Real-IP`.
- The guaranteed throttled response metadata is HTTP `429` with `Retry-After`; add any extra rate-limit headers or body shape at the application boundary.
- WebSocket migration is not a decorator-for-decorator replacement. Import `@OnMessage(event?)` and `WebSocketRoomService` from the runtime-neutral `@fluojs/websockets` root, read handler inputs positionally as `(payload, socket, request, socketId)`, and do not assume NestJS gateway-server injection or parameter decorators carry over. The runtime lifecycle service implements the room contract: inject `NodeWebSocketGatewayLifecycleService` from `@fluojs/websockets/node` or the matching runtime lifecycle token from another runtime subpath with `@Inject(...)`, and type the constructor parameter as `WebSocketRoomService`. Node registration is `NodeWebSocketModule.forRoot(...)` from the Node subpath and its guard uses `IncomingMessage`; Bun and Cloudflare Workers registrations stay in their respective subpaths so native guard/request types and lifecycle services remain at the correct owner boundary. Room-broadcast backpressure is Node-only. Raw gateway return values are awaited and ignored by default; send replies with the runtime socket or configure the chosen runtime module's `forRoot({ replies: { mode: 'event-envelope' } })`.
- Socket.IO migration keeps the same explicit websocket handler model. Install `@fluojs/websockets` because `@fluojs/socket.io` reuses its `@WebSocketGateway`, `@OnMessage`, and lifecycle decorators. A handler return value is awaited and then ignored; call the provided ACK callback when a client expects an acknowledgement, or inject `SOCKETIO_SERVER` from `@fluojs/socket.io` for native Socket.IO emits, multi-room fan-out, `.volatile`, and `@WebSocketServer()` replacement code. The package targets Node.js `>=24.0.0 <27` server-backed adapters and the official Bun engine path; Deno and Workers are unsupported, Bun requires static CORS shapes, and every runtime rejects `@WebSocketGateway({ serverBacked })`. `@WebSocketGateway({ path })` selects a Socket.IO namespace rather than the fixed `/socket.io/` Engine.IO request path, and migrated gateways must be singleton providers/controllers because request/transient registrations are warned and skipped.
- Cache-manager migration supports `CacheModule.forRootAsync({ inject, useFactory, global? })` as an injected-factory path, not a NestJS dynamic-module shape clone. Dependencies must be bootstrap runtime providers or globally visible module exports; parent-local providers and ordinary sibling/parent exports are not visible. Return final options such as `store`, `ttl`, `keyPrefix`, `redis.clientName`, and `httpKeyStrategy` from `useFactory`. The outer `global?` controls module visibility, while `imports`, `useClass`, and `useExisting` are unsupported.
- NestJS-style cache-key customization should move to fluo's documented key seams instead of subclassing the interceptor. Use a function-valued `httpKeyStrategy` for an application-wide request-aware policy, or `@CacheKey(...)` with a literal key or key factory for handler-local behavior.
- Custom cache tooling should read exported cache metadata helpers such as `getCacheKeyMetadata(...)`, `getCacheTtlMetadata(...)`, and `getCacheEvictMetadata(...)` rather than reimplementing private metadata keys.
- Cache TTL values are seconds, not milliseconds, and `@CacheTTL(ttlSeconds: number)` accepts only a static number. Inspect the installed underlying `cache-manager` dependency/version before converting a NestJS TTL: divide by 1000 only when that dependency generation defines TTLs in milliseconds. Move dynamic per-request lifetimes to `CacheService.set(key, value, ttlSeconds)`.
- The default HTTP cache key is query-aware `'route+query'`: it includes the concrete request path and canonical query values. Omit `httpKeyStrategy` for that behavior, and select `'route'` only when query values intentionally do not affect the response; function strategies and `@CacheKey(...)` remain available for custom keys.
- NestJS `isGlobal` becomes fluo `global`, whose default is `false`. Cache providers are module-local unless a migration sets `global: true` or imports `CacheModule.forRoot(...)` into every consuming module.
- NestJS store adapters such as `cache-manager-redis-store` are not fluo `CacheStore` values. Select the built-in `store: 'redis'` path or pass an object implementing `get`, `set`, `del`, and `reset`, and keep teardown ownership explicit: fluo forwards shutdown only to a store's optional `close()`/`dispose()`, so a directly supplied `redis.client` stays application-owned.
- Event-bus migration is class-based rather than string-pattern based. Use `@OnEvent(EventClass)`, keep retryable or slow side effects idempotent, and move long-running/retry-heavy work to an explicit queue handoff instead of hiding it in an awaited event handler.
- Event-bus publisher completion is not an acknowledgement that every listener succeeded. Matching local listener failures are logged and isolated, while other matching listeners continue. A local listener failure alone does not reject `publish(...)`. Inbound transport listeners follow the same isolation rule, so inbound callback completion does not surface isolated listener failures. Publisher completion does not prove that every listener succeeded. Timeout, cancellation, transport publication, bootstrap, and other publisher failures are outside this listener-failure contract. Those failures retain their own separately documented behavior.
- Use a directly declared `static eventKey` when distributed routing must survive class renames or minification. Transport publication fans out across the concrete event and inherited event channels; an inherited `eventKey` does not silently replace the subclass channel name.
- Keep `@fluojs/event-bus` for one-to-many domain-event fan-out. Use `@fluojs/cqrs` when the migration also needs point-to-point command/query routing, CQRS event-handler discovery, or sagas; its event pipeline runs local CQRS handlers and sagas before delegating final publication to `@fluojs/event-bus`.
- NestJS CQRS migration is not a reflection-driven provider scan. Register handlers and sagas as singleton providers behind `CqrsModule.forRoot(...)`; controllers are excluded from CQRS discovery, and TC39 standard decorators carry explicit class metadata without `emitDecoratorMetadata`.
- CQRS event-handler and saga fan-out follows provider-token identity. Reusing one decorated class under distinct singleton tokens creates distinct routes, while repeated discovery of the same token and event route is deduplicated. Local event handlers complete first, matching sagas complete second, and delegated `@fluojs/event-bus` publication completes last; `publishAll(...)` awaits that entire pipeline before advancing.
- Pass the optional `CqrsDispatchContext` argument through nested command, query, event, and saga dispatch unchanged. It is a frozen fieldless value whose trusted topology and shutdown-drain state remains private; do not construct, clone, inspect, or mutate it, and do not expect direct saga dispatch to opt into shutdown work.
- Redis migration is not an async dynamic-module replacement. `@fluojs/redis` exposes synchronous `RedisModule.forRoot(...)`, which creates a new client from final options rather than accepting or adopting an external client. Resolve secrets, hosts, and TLS options at the application boundary before passing them into the module; keep an external raw client outside the module and close it from application shutdown.
- Redis Pub/Sub migration must keep subscriber ownership explicit. A `client.duplicate()` subscriber is application-owned and must be connected, subscribed, and closed by the code that created it; use named `RedisModule.forRoot({ name: 'subscriber', ... })` plus `getRedisClientToken('subscriber')` when fluo should own the subscriber client's lifecycle timeouts.
- Queue migration is not a NestJS processor-discovery compatibility layer. Register Redis and `QueueModule.forRoot(...)`, replace each processor with a TC39 standard `@QueueWorker(JobClass, options?)` class that implements `handle(job)`, list it as a singleton module provider, and declare constructor tokens with `@Inject(...)`. With `global: false`, the worker and Redis provider must remain reachable through the same authored module graph as that queue registration; request/transient workers are skipped. Queue owns processor lifecycle after registration, starts processors only after the application bootstrap-ready handoff, and waits up to `workerShutdownTimeoutMs` during shutdown. Before adopting the Queue major release, move deployments from Node.js versions below 24 and Node.js 27+ to `>=24.0.0 <27`.
- Queue owns processor lifecycle and a different persistence identity. NestJS Bull/BullMQ can store multiple named job values under one `queueName`; fluo uses `jobName` as both its BullMQ queue name and named job for one worker/job type. Setting `jobName` alone therefore cannot preserve that legacy topology, and Queue does not consume NestJS metadata or automatically transform a persisted payload. Before producer cutover, either drain the legacy queue with its old workers, transform and re-enqueue compatible payloads into fluo's per-job queues, or deploy separate queue names while the legacy workers drain.
- Queue producer conversion is a required migration step, not an optional cleanup. Inject `QueueLifecycleService` (or the `QUEUE` / `getQueueToken(scope)` facade) instead of `@InjectQueue(...)`, and call `enqueue(new JobClass(...))` instead of `add(name, payload)`. Constructor identity — not payload shape, field names, or a job-name string — selects the worker, so a re-declared or copied job class in another module is a different constructor and is not registered. Keep the job class that producers instantiate as the same class passed to `@QueueWorker(JobClass, options?)`.
- Queue registration scopes isolate DI ownership but do not namespace BullMQ queue identity. Two scopes that resolve the same Redis dependency and discover the same `jobName` fail bootstrap before worker resources are created. Give migrated owners distinct `jobName` values or configure distinct named Redis registrations through `clientName`.
- Queue has exactly one singleton worker owner for each job class and effective `jobName`. Duplicate registrations fail bootstrap before BullMQ resources are created, regardless of provider discovery order. Give each migrated NestJS `@Process(...)` handler a distinct job class and `jobName`, or consolidate its handlers behind one worker's `handle(job)`.
- Cron migration is not a `SchedulerRegistry`/`CronJob` handle-preserving replacement. Use public instance methods for `@Cron`, `@Interval`, and `@Timeout`; move private or static scheduled work behind a public provider method; and use `SCHEDULING_REGISTRY.get(...)` / `getAll()` for `SchedulingTaskDescriptor` snapshots rather than mutating live `CronJob` handles.
- NestJS cron options also require an explicit migration. Rename `timeZone` to `timezone`. Omit `waitForCompletion` because fluo always applies scheduler-level no-overlap protection and an in-process running guard; a tick that arrives while the same task instance is running is skipped, not queued. A NestJS task that relied on `waitForCompletion: false` or the default overlapping behavior must move concurrent work to an application-owned queue or worker rather than inventing an unsupported fluo flag. This local guard does not replace Redis distributed locking across application instances.
- Do not copy NestJS `utcOffset`, `unrefTimeout`, `disabled`, `threshold`, or `initialDelay` into `CronTaskOptions`; fluo has no equivalent behavior. Own disabled/category-specific schedules through conditional provider/module composition or register a dynamic task only when the application-owned condition is true. Keep threshold/recovery policy application-owned. `@Timeout(ms, ...)` is startup-relative only and must not replace NestJS `@Cron(Date)` or `@Cron(DateTime)` absolute schedules; resolve that absolute-time plan in application code. Rewrite named `@Interval(name, ms)` and `@Timeout(name, ms)` as `@Interval(ms, { name })` and `@Timeout(ms, { name })`. Resolve `ScheduleModule.forRootAsync(...)` configuration before calling synchronous `CronModule.forRoot(...)`, pass `global: true` explicitly when NestJS global visibility is required, and do not expect NestJS `cronJobs`, `intervals`, or `timeouts` category switches.
- Email migration is not a NestJS dynamic-module shape clone. `EmailModule.forRootAsync(...)` accepts `inject` plus `useFactory`; it does not consume `imports`, `useClass`, or `useExisting`. `EmailModule` is global by default, so set `global: false` only when migrated code requires module-local visibility.
- Notifications migration is not a provider-discovery or decorator-metadata clone. Pass explicit `NotificationChannel` values to `NotificationsModule.forRoot(...)` or return them from `NotificationsModule.forRootAsync({ inject, useFactory, global? })`; the package does not scan NestJS providers, `@Injectable()` metadata, or emitted design types for channels.
- `@fluojs/notifications` does not create, import, close, or drain concrete queue or event-bus resources. Queue adapters and event publishers are application-owned integrations, and status snapshots report them as externally managed dependencies with `ownsResources: false`.
- `NotificationsModule` exports `NotificationsService` and is global by default; use `global: false` when migrated code requires module-local visibility.
- Slack migration is not a NestJS async dynamic-module or package-level multi-client registry clone. `SlackModule.forRootAsync(...)` accepts `inject` plus `useFactory`; it does not consume `imports`, `useClass`, or `useExisting`. Register dependencies in the application module graph before listing their tokens in `inject`, then return final Slack options from `useFactory`. Inject `SlackService` for direct delivery, inject `SLACK_CHANNEL` for notifications integration, and use `global?: boolean` with default global visibility instead of NestJS `isGlobal`.
- Discord migration is not a NestJS async dynamic-module or custom-provider clone. `DiscordModule.forRootAsync(...)` accepts `inject` plus `useFactory`; it does not consume `imports`, `useClass`, or `useExisting`. Inject `DiscordService` for direct delivery, inject `DISCORD_CHANNEL` for notifications integration, use `global?: boolean` with default global visibility instead of NestJS `isGlobal`, and keep internal provider helpers such as `createDiscordProviders(...)`, `DISCORD_OPTIONS`, and `NormalizedDiscordModuleOptions` private.

### Nested DTO and Mapped Type Rewrites

<!-- fluo-contract: validation.mapped-defaults -->

NestJS commonly combines class-validator with class-transformer so reflected or transformer metadata supplies the nested constructor:

```typescript
import { Type } from 'class-transformer';
import { IsString, ValidateNested } from 'class-validator';

class AddressDto {
  @IsString()
  city = '';
}

class CreateUserDto {
  @ValidateNested()
  @Type(() => AddressDto)
  address = new AddressDto();
}
```

In fluo, move that constructor into `@ValidateNested(...)` and remove class-transformer from this boundary:

```typescript
import { IsString, ValidateNested } from '@fluojs/validation';

class AddressDto {
  @IsString()
  city = '';
}

class CreateUserDto {
  @ValidateNested(() => AddressDto)
  address = new AddressDto();
}
```

`@ValidateNested(() => AddressDto)` is the runtime source of truth for materialization and recursive validation. fluo does not read `@Type(...)`, class-transformer metadata, `reflect-metadata`, or `emitDecoratorMetadata`; keep the legacy decorator compiler flags disabled. This is an explicit rewrite, not a compatibility shim.

Mapped DTO helpers also move to fluo imports:

```typescript
import {
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@fluojs/validation/mapped-types';

class UpdateUserDto extends PartialType(CreateUserDto) {}
class PublicUserDto extends OmitType(CreateUserDto, ['address']) {}
class AddressOnlyDto extends PickType(CreateUserDto, ['address']) {
  address = new AddressDto();
}
class UserWithAuditDto extends IntersectionType(CreateUserDto, AuditDto) {}
```

`PickType`, `OmitType`, and `IntersectionType` do not run source DTO constructors
or copy field initializer/default values. The derived class initializes retained
fields discovered through validation or binding metadata to `undefined`.
Consequently, `CreateUserDto.address = new AddressDto()` does not carry over
automatically. Redeclare `address` in the subclass when a nested object default
is needed, as shown in `AddressOnlyDto` above. `PartialType` also avoids source
constructors and defaults; its purpose is to preserve `undefined` for missing
patch fields. Do not restore create defaults on `UpdateUserDto`, because that
would erase the patch distinction between omission and an explicit update.

All four helpers are exported only from `@fluojs/validation/mapped-types`; root imports have no compatibility aliases. Migrate `@nestjs/mapped-types` bindings and mapped bindings from `@nestjs/swagger` to that subpath. `PickType`, `OmitType`, and `PartialType` preserve applicable field-level validation and binding metadata but intentionally do not copy base class-level validators, because a subset or optionalized DTO may no longer satisfy those validators' field assumptions. Audit and redeclare any class-level rule that is still valid on the derived DTO. `IntersectionType` preserves field-level and class-level validation from every input DTO because the intersection retains all source contracts. Do not assume NestJS mapped-type class-level metadata behavior carries over implicitly.

### NestJS Config Registration and Bootstrap Migration

Resolve asynchronous factories before the synchronous registration call, but keep their nested output intact. The example below uses `ConfigModule.load(...)` for the documented deep-merge, explicit `processEnv`, and synchronous validation behavior, then registers that one validated snapshot and uses it for the HTTP adapter:

```typescript
import {
  ConfigModule,
  type ConfigModuleOptions,
} from '@fluojs/config';
import { Module } from '@fluojs/core';
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { z } from 'zod';

async function loadNamespacedConfig() {
  return {
    database: { url: 'postgresql://localhost/fluo' },
    http: { port: 3000 },
  };
}

const ConfigSchema = z
  .object({
    database: z.object({ url: z.string().url() }),
    http: z.object({
      port: z.coerce.number().int().min(1).max(65_535),
    }),
    PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  })
  .transform(({ PORT, database, http }) => ({
    database,
    http: { ...http, port: PORT ?? http.port },
  }));

const namespacedDefaults = await loadNamespacedConfig();
const configSources = {
  envFilePaths: [],
  defaults: namespacedDefaults,
  processEnv: { PORT: process.env.PORT },
  schema: ConfigSchema,
} satisfies ConfigModuleOptions;
const validatedConfig = ConfigModule.load(configSources) as z.infer<typeof ConfigSchema>;

const moduleOptions = {
  envFilePaths: [],
  runtimeOverrides: validatedConfig,
  global: true,
} satisfies ConfigModuleOptions;

@Module({
  imports: [ConfigModule.forRoot(moduleOptions)],
})
class AppModule {}

const adapter = FastifyHttpApplicationAdapter.create({ port: validatedConfig.http.port });
const app = await FluoFactory.create(AppModule, { adapter });

await app.listen();
```

`ConfigModule.load(...)` and `ConfigModule.forRoot(...)` do not scan ambient `process.env`; only the explicit snapshot participates in precedence. An explicit `envFilePaths` list takes precedence and is applied from lowest to highest precedence; `[]` always disables file loading. If the list is omitted, `<cwd>/.env` is used only with an explicit `cwd`, `watch: true`, or no explicit `defaults`, `processEnv`, or `runtimeOverrides`. The preload validates once before adapter creation; its type assertion describes the schema output, not unvalidated input. Registration receives only that snapshot, without rereading files or reapplying input transforms. The same single `ConfigModule.forRoot(...)` registration exports `ConfigService` and `CONFIG_RELOADER`; standalone reloads use `ConfigReloadManager.create(...)`. Plain nested objects from the async factory remain nested and deep-merge by key. The schema's output is the final snapshot, so injected consumers can read the same port with `ConfigService.get('http.port')`. The module is global by default, while `global: false` opts into module-local visibility.

In-memory-only calls outside those default-file conditions do not use ambient `.env`. All final sources are merged before synchronous Standard Schema validation runs once. Pass the validated snapshot without passing the schema again; both the adapter input and `runtimeOverrides` consume the same output. This one-time validation describes the bootstrap recipe, not a promise to skip schema validation on future reloads. Watch and module shutdown belong to the owned manager lifecycle. Reload preserves service identity with no second reload registration.

NestJS `forRootAsync(...)` and `load` namespace factories have no direct registration equivalent. Await remote stores or secret managers at the application-owned bootstrap boundary before defining the final module graph, then pass their nested results to the synchronous loader or module options. An adapterless `FluoFactory.create(AppModule)` application shell and `FluoFactory.createApplicationContext(AppModule)` can resolve `ConfigService`; only HTTP `listen()` requires `FluoFactory.create(AppModule, { adapter })`. Preparing a shared validated snapshot before the final HTTP application avoids a second ambient environment read and keeps the adapter and injected config aligned.

### Fastify Native Extension Migration

Use fluo `middleware` for portable request behavior; it is not a Fastify plugin API. If a NestJS migration must retain a Fastify-native plugin, hook, or instance customization, pass it through `FastifyHttpApplicationAdapter.create({ configureFastify })` before listening:

```typescript
const adapter = FastifyHttpApplicationAdapter.create({
  configureFastify: async (fastify) => {
    fastify.addHook('onRequest', async (request, reply) => {
      reply.header('x-native-request-id', request.id);
    });
  },
  port: validatedConfig.http.port,
});
```

The hook runs once per adapter-created Fastify instance before fluo registers multipart, raw-body, native-route, and wildcard-route handling. Rejection prevents that `listen()` call; a successful close followed by relisten creates and configures one new instance. The adapter still owns routing, CORS, logging, response semantics, and shutdown. It serializes fluo response payloads before handing them to Fastify, so an instance-level `setReplySerializer(...)` does not customize fluo responses. Do not carry post-bootstrap instance mutation, existing-instance adoption, or native-route bypasses across this boundary.

### NestJS i18n Locale and Validation Migration

Replace NestJS i18n's resolver discovery and request-scoped context with one explicit request-boundary handoff. Register catalogs through the root module, select the request locale with the HTTP subpath, and pass that locale into the validation subpath:

`I18nModule.forRoot(...)` is synchronous. Finish asynchronous catalog or configuration loading at the application-owned bootstrap boundary before `I18nModule.forRoot(...)`, then define the module graph with the completed values. This is application-owned composition, not a NestJS dynamic-module runtime bridge or compatibility layer; the framework-agnostic root contract does not gain `forRootAsync(...)`.

#### Catalog Aggregation and Fallback Migration

Do not pass a NestJS loader configuration through to fluo registration. Load every required locale and namespace at the application-owned bootstrap boundary, then pass the completed locale-scoped catalog map to the synchronous `I18nModule.forRoot(...)` call:

```ts
import { Module } from '@fluojs/core';
import { I18nModule } from '@fluojs/i18n';
import { createFileSystemI18nLoader } from '@fluojs/i18n/loaders/fs';

const locales = ['en', 'ko'] as const;
const namespaces = ['common', 'validation'] as const;
const catalogLoader = createFileSystemI18nLoader({
  rootDir: new URL('./locales', import.meta.url).pathname,
});

const catalogEntries = await Promise.all(
  locales.map(async (locale) => {
    const namespaceEntries = await Promise.all(
      namespaces.map(async (namespace) => [
        namespace,
        await catalogLoader.load(locale, namespace),
      ] as const),
    );

    return [locale, Object.fromEntries(namespaceEntries)] as const;
  }),
);
const catalogs = Object.fromEntries(catalogEntries);

@Module({
  imports: [
    I18nModule.forRoot({
      defaultLocale: 'en',
      supportedLocales: locales,
      fallbackLocales: { ko: ['en'] },
      catalogs,
    }),
  ],
})
class AppModule {}
```

Each loader result stays below its namespace instead of being shallow-merged. For example, `locales/ko/common.json` is addressed with `i18n.translate('title', { locale: 'ko', namespace: 'common' })`. A missing catalog file still rejects aggregation with `I18N_MISSING_CATALOG`; `fallbackLocales` does not silently substitute a missing loader result.

Convert NestJS i18n fallback intent explicitly:

```ts
// NestJS i18n
I18nModule.forRoot({
  fallbackLanguage: 'en',
  fallbacks: { ko: 'en' },
});

// fluo
I18nModule.forRoot({
  defaultLocale: 'en',
  fallbackLocales: { ko: ['en'] },
  catalogs,
});
```

After registration, message lookup remains deterministic: the explicit locale, that locale's `fallbackLocales` chain, `defaultLocale`, the per-call `defaultValue`, then `missingMessage`. The asynchronous aggregation above completes before synchronous registration; it does not change that lookup order or add `forRootAsync(...)`.

```typescript
import { Module } from '@fluojs/core';
import { I18nModule, type I18nService } from '@fluojs/i18n';
import {
  createAcceptLanguageLocalePolicyResolver,
  getHttpLocale,
  resolveHttpLocale,
  type HttpLocaleResolver,
} from '@fluojs/i18n/http';
import { localizeDtoValidationError } from '@fluojs/i18n/validation';
import type { Middleware, RequestContext } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import type { DtoValidationError } from '@fluojs/validation';

const acceptLanguage = createAcceptLanguageLocalePolicyResolver();

class TenantLocaleResolver {
  resolve(context: RequestContext) {
    const locale = context.request.headers['x-tenant-locale'];
    return typeof locale === 'string' ? { locale, source: 'tenant-header' } : undefined;
  }
}

const tenantLocaleResolver = new TenantLocaleResolver();
const mapTenantLocaleResolver: HttpLocaleResolver = ({ context }) => tenantLocaleResolver.resolve(context);

@Module({
  imports: [
    I18nModule.forRoot({
      defaultLocale: 'en',
      supportedLocales: ['en', 'ko'],
      catalogs: {
        en: { validation: { email: { EMAIL: '{{ field }} must be a valid email address.' } } },
        ko: { validation: { email: { EMAIL: '{{ field }}에는 올바른 이메일 주소가 필요합니다.' } } },
      },
    }),
  ],
})
class AppModule {}

const requestLocaleHook: Middleware = {
  async handle({ requestContext }, next) {
    resolveHttpLocale(requestContext, {
      defaultLocale: 'en',
      supportedLocales: ['en', 'ko'],
      resolvers: [mapTenantLocaleResolver, acceptLanguage],
    });
    await next();
  },
};

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  middleware: [requestLocaleHook],
});
await app.listen();

function localizeValidationFailure(
  i18n: I18nService,
  error: DtoValidationError,
  context: RequestContext,
): DtoValidationError {
  const locale = getHttpLocale(context)?.locale ?? 'en';
  return localizeDtoValidationError(i18n, error, { locale });
}
```

Map each custom NestJS resolver class to an `HttpLocaleResolver` and register one application-owned `Middleware` in `FluoFactory.create(...)`. The hook resolves the tenant value before `Accept-Language`, then downstream translation or validation-error handling reads the result from the same `RequestContext`. `resolveHttpLocale(...)` runs resolvers in array order, ignores invalid or unsupported results, and stores the configured default with source `default` when none match. `getHttpLocale(...)` reads only that `RequestContext`; it does not consult global state or another request's locale.

`localizeDtoValidationError(...)` returns a new error whose issue messages use the explicit locale. Its default namespace is `validation`, candidate keys run from `source.field.code` through `code`, and missing translations preserve the original issue message unless `fallbackToIssueMessage: false` is selected. The helper remains transport-agnostic: HTTP chooses the locale here, but validation localization never reads HTTP state itself.

### Passport.js Bridge Migration

Migrate each NestJS `PassportStrategy(...)` independently instead of carrying over a reflection-discovered Passport runtime. Use this sequence:

1. Configure the concrete Passport.js strategy as an explicit application provider.
2. Call `createPassportJsStrategyBridge(...)` with a stable strategy name, that provider token, and a `mapPrincipal(...)` mapping.
3. Add `bridge.providers` to the same authored module's `providers` array.
4. Pass `bridge.strategy` to `PassportModule.forRoot(...)` as the explicit named strategy registration.
5. Apply fluo `@UseAuth('name')` where authentication is required and read the mapped identity from `requestContext.principal`.

```typescript
import { Module } from '@fluojs/core';
import type { Principal } from '@fluojs/http';
import {
  createPassportJsStrategyBridge,
  PassportModule,
} from '@fluojs/passport';

import { GoogleStrategy } from './google.strategy.js';

function mapGoogleUser(user: unknown): Principal {
  if (
    typeof user !== 'object'
    || user === null
    || !('id' in user)
    || typeof user.id !== 'string'
    || user.id.length === 0
  ) {
    throw new TypeError('Google strategy returned a user without a string id.');
  }

  return { claims: { ...user }, subject: user.id };
}

const googleBridge = createPassportJsStrategyBridge('google', GoogleStrategy, {
  mapPrincipal: ({ user }) => mapGoogleUser(user),
});

@Module({
  imports: [
    PassportModule.forRoot(
      { defaultStrategy: 'google' },
      [googleBridge.strategy],
    ),
  ],
  providers: [GoogleStrategy, ...googleBridge.providers],
})
export class AuthModule {}
```

`mapPrincipal(...)` is the only documented request-identity handoff: validate the Passport.js `user`, return a fluo `Principal` with a non-empty `subject` and object `claims`, and let `AuthGuard` assign it to `requestContext.principal`. The bridge does not install Passport middleware, sessions, serializers, deserializers, or automatic strategy discovery. It does not provide full NestJS Passport compatibility, implicit guards, request augmentation beyond that principal mapping, or host middleware ownership. Session and serializer/deserializer migration remains application-owned at the bootstrap and request-host boundaries.

Before cutover, audit every bridged strategy against these request and lifecycle boundaries:

- The bridge passes the active platform adapter's raw host request to `authenticate(request, options)` when available; otherwise it passes the normalized fluo request.
- It never constructs a Passport-initialized Express request. Migrate dependencies on `request.logIn`, `request.user`, sessions, Passport middleware augmentation, and adapter-specific request fields to application-owned middleware, session, or host-adaptation code.
- `app.close()` and application-context `close()` cancel unsettled bridge authentication and clear its action timeout. Do not retain external request work that assumes the bridge will wait for its timeout after shutdown begins.

### Prisma Request-Wide Transaction Migration

Keep ordinary business atomicity on service `@Transaction()` methods. If a migrated controller genuinely needs one transaction around work that cannot be expressed as a single service boundary, inject the wrapper `PrismaService<TClient>`, call `requestTransaction(...)` explicitly, and forward the request cancellation signal:

```typescript
@Inject(PrismaService, CheckoutService)
@Controller('/checkout')
export class CheckoutController {
  constructor(
    private readonly prisma: PrismaService<PrismaClient>,
    private readonly checkoutService: CheckoutService,
  ) {}

  @Post('/')
  checkout(input: CheckoutInput, context: RequestContext) {
    const { request } = context;
    return this.prisma.requestTransaction(
      () => this.checkoutService.checkout(input),
      request.signal,
    );
  }
}
```

Do not migrate every NestJS interceptor into this shape. Request-wide transactions can keep locks open through unrelated controller work; prefer a focused service `@Transaction()` whenever it represents the actual business unit of work.

### Prisma Async Registration and Rollback Guarantees

<!-- fluo-prisma-contract: injected-factory-only, top-level-name-global, global-export-visibility, bootstrap-provider-visibility, no-nest-dynamic-options, strict-transaction-rollback -->

`PrismaModule.forRootAsync(...)` supports only the injected `inject` / `useFactory` factory strategy.
Its top-level `name` and `global` options remain supported.
List dependencies in `inject` and return the final Prisma options from `useFactory`.
Register each injected dependency through a surface visible to the async Prisma module before its options provider resolves:

```typescript
import { Module } from '@fluojs/core';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

class DatabaseConfig {
  readonly url = 'postgresql://localhost/app';
}

@Module({
  global: true,
  providers: [DatabaseConfig],
  exports: [DatabaseConfig],
})
class DatabaseConfigModule {}

@Module({
  imports: [
    DatabaseConfigModule,
    PrismaModule.forRootAsync({
      inject: [DatabaseConfig],
      useFactory: (config: DatabaseConfig) => ({
        client: new PrismaClient({ datasources: { db: { url: config.url } } }),
        strictTransactions: true,
      }),
    }),
  ],
})
class AppModule {}
```

Registering `DatabaseConfig` only in the importing `AppModule`'s `providers` is insufficient: the async child module can see only its local tokens, exports from its own imports, global module exports, and bootstrap runtime providers.
Export injected dependencies from an imported `@Module({ global: true })` module as above, or supply them as bootstrap runtime providers.

NestJS `imports`, `useClass`, and `useExisting` are not `forRootAsync(...)` compatibility fields. Resolve their configuration, class construction, and provider aliases at application bootstrap or through explicit fluo provider registration, then pass the ready dependencies through `inject`.

Set `strictTransactions: true` whenever migrated business work requires rollback atomicity. With its default `false` value, fluo runs the callback directly when the registered client does not expose interactive `$transaction(...)`, so `@Transaction()` and `requestTransaction(...)` do not provide rollback in that case.

### GraphQL Resolver Migration

<!-- fluo:graphql-resolver-migration: field-argument-dto=code-first-input-args-arg-types; schema-first-field-resolver=unsupported; async-registration=inject-use-factory; nest-dynamic-options=unsupported; subscription-topics=unsupported -->

GraphQL migration keeps schema and discovery wiring explicit. Register every resolver class as a provider in an authored module so it is discoverable from the compiled module graph. `GraphqlModule.forRoot({ resolvers: [...] })` does not register those classes; when supplied, `resolvers` filters discovery to that allowlist. Omit `resolvers` or pass an empty list to discover every decorated resolver class already registered as a provider. Neither TypeScript return types nor NestJS design metadata register providers or build output types.

The code-first runtime supports a constrained resolver surface in two categories. Root `Query`, `Mutation`, and `Subscription` operations use `@Query(...)`, `@Mutation(...)`, and `@Subscription(...)`. Object fields attach through `@Resolver('TypeName')` plus `@FieldResolver(...)`, but only when that named object type is reachable from a code-first root operation output; an arbitrary detached type is not made reachable by registering a field resolver. TC39 standard decorators do not support parameter-decorator syntax, so `@Parent(index?)` and `@Context(index?)` are method decorators whose defaults bind the parent/source object at position `0` and `GraphQLContext` at position `1`. Code-first field argument DTO binding is supported with `@FieldResolver({ input, argTypes? })` and `@Args(index?)`; schema-first field-resolver attachment remains unsupported.

`GraphqlModule.forRootAsync({ inject, useFactory })` supports explicit application tokens and a factory. NestJS `imports`, `useClass`, `useExisting`, and implicit provider discovery remain unsupported. `@Subscription({ topics })` remains unsupported, and subscription methods must return an `AsyncIterable`. `@fluojs/graphql` declares its own verified Node.js `>=24.0.0 <27` support contract. Portable `@fluojs/runtime` and `@fluojs/config` have no package-wide `engines.node`; config guards its Node-only env-file and watch features at execution. HTTP and SSE use a Web-standard HTTP seam within that boundary, while optional WebSocket subscriptions additionally require a server-backed Node HTTP/S adapter with upgrade listeners. Do not treat that internal seam as Bun, Deno, or Cloudflare Workers package support without aligned dependency metadata and native runtime verification.

Declare object and list outputs directly so they do not fall back to GraphQL `String`:

```typescript
import { GraphQLObjectType, GraphQLString } from 'graphql';
import { Module } from '@fluojs/core';
import { GraphqlModule, listOf, Query, Resolver } from '@fluojs/graphql';

const ProductType = new GraphQLObjectType({
  name: 'Product',
  fields: {
    id: { type: GraphQLString },
    name: { type: GraphQLString },
  },
});

@Resolver()
class ProductResolver {
  @Query({ outputType: ProductType })
  async product() {
    return productService.findFeatured();
  }

  @Query({ outputType: listOf(ProductType) })
  async products() {
    return productService.findAll();
  }
}

@Module({
  imports: [GraphqlModule.forRoot()],
  providers: [ProductResolver],
})
class AppModule {}
```

### Microservices Handler and Transport Migration

Split handler discovery and NestJS `ClientProxy` migration into explicit handler registration, facade, adapter, and infrastructure ownership instead of carrying over one opaque reflection-driven system.

- Import `@MessagePattern`, `@EventPattern`, and streaming pattern decorators from root `@fluojs/microservices`. They are TC39 standard method decorators and do not read `reflect-metadata`, `experimentalDecorators`, or `emitDecoratorMetadata` output.
- Keep decorated handlers on public instance methods. Private and static decorator targets are invalid.
- List each handler class explicitly in a compiled module's `providers` or `controllers`. Importing the class, decorating a method, or retaining NestJS provider metadata does not register the handler.
- Register the selected adapter with root `MicroservicesModule.forRoot({ transport })`.
- Inject root `MICROSERVICE` as `Microservice` for `listen()`, `send()`, `emit()`, and `close()`. The token resolves the lifecycle facade, not the raw adapter.
- Import transport implementations only from their dedicated subpaths: `@fluojs/microservices/tcp`, `@fluojs/microservices/redis`, `@fluojs/microservices/redis-streams`, `@fluojs/microservices/nats`, `@fluojs/microservices/kafka`, `@fluojs/microservices/rabbitmq`, `@fluojs/microservices/grpc`, and `@fluojs/microservices/mqtt`. The root barrel does not re-export transport classes or option types.
- Map the NestJS transport enum to a concrete fluo adapter class; there is no `Transport.REDIS`-style enum. In particular, NestJS `Transport.REDIS` is Redis Pub/Sub, which maps to `RedisPubSubMicroserviceTransport` (the `@fluojs/microservices/redis` subpath), while the durable consumer-group transport is the separate `RedisStreamsMicroserviceTransport`. Pick the one that matches the delivery semantics you relied on, not the one that shares the Redis name.
- Map streaming handlers explicitly. NestJS gRPC streaming methods become fluo streaming pattern decorators: server streaming uses `@ServerStreamPattern` with a `ServerStreamWriter`, client streaming uses `@ClientStreamPattern` over an async-iterable reader, and bidirectional streaming uses `@BidiStreamPattern`. Streaming is a transport capability: `serverStream()`, `clientStream()`, and `bidiStream()` throw when the configured transport does not implement them, and today only the gRPC adapter does.
- Event patterns fan out to all distinct matching handlers. Overlapping message handlers fail deterministically instead of invoking an arbitrary handler. Only repeated discovery of the same target method, handler kind, and pattern is ignored with a logged warning; that route-level dedupe does not suppress another matching handler.
- `send()`, `emit()`, and `listen()` reject once `close()` has started. `serverStream()`, `clientStream()`, and `bidiStream()` throw synchronously before opening a stream; the facade applies this terminal ingress gate rather than silently dropping late calls.
- `RedisPubSubMicroserviceTransport` is event-only: its `send(...)` always returns a rejected Promise because Redis Pub/Sub has no request/reply correlation. Migrate a NestJS Redis `ClientProxy.send(...)` to `emit(...)`, or to a request/reply-capable transport such as Redis Streams, NATS, Kafka, RabbitMQ, gRPC, or TCP.
- `await microservice.send(...)` waits for the correlated remote response or rejects for a remote error, abort, timeout, or shutdown.
- `await microservice.emit(...)` is transport-specific: broker and TCP transports resolve at their publication or write boundary and do not prove that a remote event handler ran, while gRPC resolves only after the remote unary acknowledgement.
- `await microservice.close()` waits for transport listener/subscription teardown and pending-request cleanup. NATS, Kafka, and RabbitMQ adapters detach from caller-provided collaborators but do not close or disconnect those clients, producers, consumers, publishers, channels, or connections.

```typescript
import { Module } from '@fluojs/core';
import {
  BidiStreamPattern,
  MessagePattern,
  MicroservicesModule,
  ServerStreamPattern,
  type ServerStreamWriter,
} from '@fluojs/microservices';
import { GrpcMicroserviceTransport } from '@fluojs/microservices/grpc';

const transport = new GrpcMicroserviceTransport({
  protoPath: new URL('./orders.proto', import.meta.url).pathname,
  packageName: 'orders',
  url: '0.0.0.0:50051',
});

class OrdersHandler {
  @MessagePattern('orders.find')
  public findOrder(payload: { orderId: string }) {
    return { id: payload.orderId };
  }

  @ServerStreamPattern('orders.stream')
  public streamOrders(payload: { customerId: string }, writer: ServerStreamWriter): void {
    writer.write({ customerId: payload.customerId, order: 1 });
    writer.end();
  }

  @BidiStreamPattern('orders.sync')
  public async syncOrders(
    reader: AsyncIterable<{ orderId: string }>,
    writer: ServerStreamWriter,
  ): Promise<void> {
    for await (const message of reader) {
      writer.write({ acknowledged: message.orderId });
    }
    writer.end();
  }
}

@Module({
  imports: [MicroservicesModule.forRoot({ transport })],
  providers: [OrdersHandler],
})
class OrdersMicroserviceModule {}
```

Because streaming is a transport capability, register a gRPC adapter (`@fluojs/microservices/grpc` or the root `GrpcMicroserviceTransport`) when a migrated handler uses `@ServerStreamPattern`, `@ClientStreamPattern`, or `@BidiStreamPattern`. Its required `protoPath`, `packageName`, and `url` options bind the migrated patterns to the protobuf service definition and endpoint. A non-streaming transport such as TCP registers the handlers, but a stream request against it throws a "does not support ... streaming" error synchronously rather than silently degrading. A bidi handler must write through its `ServerStreamWriter`; returned async iterables are not consumed as outbound messages.

Before adopting the gRPC adapter, install `@grpc/grpc-js@^1.14.4` and `@grpc/proto-loader@^0.8.0`. If you upgrade from an older gRPC peer, refresh the lockfile and verify the proto-loader dependency chain resolves `protobufjs@7.6.5` or newer. NestJS `Transport.GRPC` configured credentials through a single `options.credentials` field. Because Fluo's `GrpcMicroserviceTransport` acts as both an inbound server and an outbound client, credentials are split into `serverCredentials` (defaulting to `grpc.ServerCredentials.createInsecure()`) for `Server.bindAsync` and `channelCredentials` (defaulting to `grpc.credentials.createInsecure()`) for outbound clients to prevent unsafe credential reuse across role boundaries. Legacy `options.credentials` is accepted as a fallback for server credentials during migration without unsafely passing it to outbound clients.

Kafka and RabbitMQ keep inbound consumer callbacks pending until handler execution and any request response publication settle, so the broker adapter can choose acknowledgement or retry. That consumer-side boundary remains separate from the producer-side `emit()` promise. During shutdown, close the `Microservice` facade first, then close or drain caller-owned broker resources from the application bootstrap layer.

### Cache-Manager TTL, Key, Visibility, and Store Ownership Migration
<!-- fluo:cache-http-key-strategy: default=route+query;route=query-insensitive-opt-in;full=removed -->

`@nestjs/cache-manager` and `@fluojs/cache-manager` expose overlapping cache concepts, but their option names, units, defaults, and ownership do not all carry over. Convert each of the following before reusing a NestJS cache configuration.

- **TTL unit and defaults.** fluo `ttl` is a number of seconds. Before converting a NestJS TTL, inspect the installed underlying `cache-manager` dependency/version: divide by 1000 only when that dependency generation defines TTLs in milliseconds; copying such a value unchanged inflates expiry by 1000x. When `ttl` is omitted, `CacheModule.forRoot(...)` applies `300` seconds on the default memory path and `0` for the `redis` and custom-store paths.
- **TTL `0` and invalid values.** `ttl: 0` means "no expiry", not "do not cache". A negative or non-finite TTL is treated as invalid: `CacheService.set(...)` drops the write, and `CacheInterceptor` skips both the cache read and the cache write for that handler, so the route falls through to the handler on every request.
- **Static `@CacheTTL(...)`.** `@CacheTTL(ttlSeconds: number)` stores one static number as route metadata; it accepts no factory, context argument, or async value. A NestJS handler that computed a per-request lifetime must call `CacheService.set(key, value, ttlSeconds)` explicitly instead.
- **Decorator placement.** fluo `@CacheTTL(...)` and `@CacheKey(...)` are method-only and do not support controller-level metadata. For a controller-wide TTL, repeat `@CacheTTL(...)` on the relevant methods or configure module `ttl`. Module `ttl` is the default for that cache module; it does not add controller-level decorator support.
- **Query-sensitive keys.** `httpKeyStrategy` defaults to `'route+query'`, which keys entries on the concrete request path and canonical query values, so `/search?q=a` and `/search?q=b` use separate entries. Select `httpKeyStrategy: 'route'` only when query values intentionally do not affect the response; a function strategy and `@CacheKey(...)` remain available for custom keys.
- **`isGlobal` to `global`.** Rename `isGlobal` to `global`. Both NestJS `isGlobal` and fluo `global` default to `false`, so both cache modules stay module-local. Either set `global: true` or import the returned module into each module that resolves cache providers; otherwise bootstrap fails to resolve them.
- **`stores` and Keyv boundary.** NestJS `stores` arrays and Keyv instances have no direct configuration equivalent. fluo selects one `store` per `CacheModule` registration. Multi-tier or fallback caching requires an application-owned custom `CacheStore` implementing the existing contract; do not pass a `stores` array or an unadapted Keyv instance directly.
- **Custom store adaptation.** `store` accepts `'memory'`, `'redis'`, or a `CacheStore` object. NestJS store adapters such as `cache-manager-redis-store` do not satisfy that contract; either use the built-in `store: 'redis'` path or wrap the adapter in an object exposing `get`, `set`, `del`, and `reset`. Convert callback/options completion to the Promise result that `CacheStore` expects, map Fluo `ttlSeconds` to the legacy adapter TTL in seconds, and make `reset()` delete only the cache namespace. Never blindly forward `CacheService.reset()` to a whole-database `flushDb`, because that could delete application-owned data outside the configured cache namespace.
- **Teardown ownership.** Application shutdown closes `CacheService`, which forwards teardown to a store `close()` hook. A `dispose()`-only store remains compatible when `close()` is absent, but new custom stores that own sockets, pools, or timers should implement `close()`. A raw client passed through `redis.client` is never closed by the module and must be closed from the application lifecycle, while a client resolved through `@fluojs/redis` keeps that package's own lifecycle ownership.
- **Codemod boundary.** `fluo migrate` does not rewrite `@nestjs/cache-manager` code. Even when the CLI reports `No manual follow-ups detected`, migrate cache imports, configuration, and decorators manually using this migration map.
- **Transport boundary.** Automatic `CacheInterceptor` and cache decorator behavior belongs to the HTTP pipeline: read-through caching for HTTP GET, and eviction through `@CacheEvict(...)` for non-GET. WebSocket subscribers and microservice handlers must call the standalone `CacheService` directly; those transports have no automatic cache interception.

An ioredis `Redis` instance satisfies the public `RedisCompatibleClient` contract directly, without an adapter or type assertion. Direct registration does not require `@fluojs/redis`; memory-only consumers need neither Redis peer.

```typescript
import { Module } from '@fluojs/core';
import { CacheModule } from '@fluojs/cache-manager';
import Redis from 'ioredis';

// Application-owned client: fluo never closes this instance.
const cacheClient = new Redis({ host: 'localhost', port: 6379 });

@Module({
  imports: [
    CacheModule.forRoot({
      // If the installed underlying cache-manager generation uses milliseconds,
      // NestJS `ttl: 60_000` becomes 60 seconds.
      ttl: 60,
      // NestJS `isGlobal: true` becomes `global: true`.
      global: true,
      // Omit httpKeyStrategy for query-aware route+query entries; opt in to
      // httpKeyStrategy: 'route' only for query-insensitive responses.
      store: 'redis',
      redis: { client: cacheClient },
    }),
  ],
})
class AppModule {}

async function shutdown() {
  await cacheClient.quit();
}
```

### NestJS CQRS Migration Checklist

The four items below are not covered by the CQRS table row or the bullet list above and represent the most likely sources of silent behavior changes during migration.

#### Saga class rewrite

`@nestjs/cqrs` sagas receive an `Observable<IEvent>` and return an `Observable<ICommand>`. fluo sagas implement `ISaga<E>` with an async `handle(event, context?)` method and are singleton provider classes, not factory functions.

```ts
// Before: NestJS Observable saga
@Injectable()
export class UserSaga {
  @Saga()
  userCreated = (events$: Observable<any>): Observable<ICommand> =>
    events$.pipe(
      ofType(UserCreatedEvent),
      map((event) => new SendWelcomeEmailCommand(event.userId)),
    );
}
```

```ts
// After: fluo class-based saga
import { Inject } from '@fluojs/core';
import { Saga, ISaga, IEvent, CqrsDispatchContext, CommandBusLifecycleService } from '@fluojs/cqrs';

@Inject(CommandBusLifecycleService)
@Saga(UserCreatedEvent)
export class UserSaga implements ISaga<UserCreatedEvent> {
  constructor(private readonly commandBus: CommandBusLifecycleService) {}

  async handle(event: UserCreatedEvent, context?: CqrsDispatchContext): Promise<void> {
    await this.commandBus.execute(new SendWelcomeEmailCommand(event.userId), context);
  }
}
```

Register `UserSaga` as a singleton provider in the module that imports `CqrsModule.forRoot(...)`. Sagas discovered from non-singleton providers are skipped with a warning and will not execute.

One saga `handle(...)` call runs to completion before the next invocation begins for the same provider token; fluo serializes execution per token rather than using RxJS concurrency operators. Nested publication to a different event route on the same token is serialized as a FIFO continuation and does not deadlock. Re-entering an already-active provider-token/event-route pair fails with `SagaTopologyError`, and exceeding the nested depth limit of 32 also fails with `SagaTopologyError`.

#### Typed error and pipeline propagation

fluo CQRS exposes typed framework errors for routing and saga-topology failures. Catch those types rather than relying on generic error-message text:

| Condition | Error thrown |
| --- | --- |
| No handler registered for a command type | `CommandHandlerNotFoundException` |
| No handler registered for a query type | `QueryHandlerNotFoundException` |
| Two distinct singleton providers claim the same command type | `DuplicateCommandHandlerError` (thrown at bootstrap) |
| Two distinct singleton providers claim the same query type | `DuplicateQueryHandlerError` (thrown at bootstrap) |
| A saga throws a non-`FluoError` | `SagaExecutionError` (wraps the original) |
| A saga re-enters an active provider-token/event-route pair, or exceeds depth 32 | `SagaTopologyError` |

Pass the optional `CqrsDispatchContext` argument through every nested `execute(...)`, `publish(...)`, and `publishAll(...)` call unchanged. CQRS uses this private context to track saga topology and active drain state without Node.js async-local APIs. The value is opaque and frozen; do not construct, clone, inspect, or mutate it, and do not pass a caller-created object in its place.

```ts
// In a saga handle or event handler:
async function handle(event: UserCreatedEvent, context?: CqrsDispatchContext): Promise<void> {
  // Pass context through every nested dispatch so topology tracking stays intact.
  await this.commandBus.execute(new SendWelcomeEmailCommand(event.userId), context);
  await this.eventBus.publish(new EmailQueuedEvent(event.userId), context);
}
```

Event-handler discovery does not treat duplicate registrations as failures. Distinct singleton tokens sharing the same decorated class remain separate fan-out routes.

#### Event clone semantics

Each local `@EventHandler(...)` and `@Saga(...)` receives an isolated clone of the published event; mutations are local to that handler or saga and are not visible to other handlers, sagas, the original event object, or the delegated `@fluojs/event-bus` subscribers. The delegated event-bus publication receives the original event, so `@OnEvent(...)` projections and transports observe the caller-owned payload.

The clone uses `structuredClone(event)` with a fallback that handles arrays, dates, regular expressions, `Map`, `Set`, typed arrays, array buffers, plain objects, prototype-based instances, symbol-keyed enumerable fields, and circular references.

Design event payloads to be serializable:

```ts
// Good: serializable payload
class OrderPlacedEvent implements IEvent {
  constructor(
    public readonly orderId: string,
    public readonly amount: number,
  ) {}
}

// Avoid: non-cloneable resources in event payload
class OrderPlacedEvent implements IEvent {
  // socket, stream, or function fields will not survive structuredClone.
  // Represent them as an ID instead:
  constructor(public readonly socketId: string) {}
}
```

The fallback preserves primitives and function values as-is, but it does not make host resources such as open WebSockets or streams portable. Prefer representing every non-cloneable resource as an identifier and resolving it in the handler.

#### Bootstrap preload and bounded shutdown checks

All CQRS buses discover and preload handler instances during `onApplicationBootstrap`. Discovery accepts singleton providers only and throws `DuplicateCommandHandlerError` or `DuplicateQueryHandlerError` when the same command or query type is claimed by two distinct singleton providers. Handler shapes are checked at dispatch: command and query handlers must implement `execute(...)`, while event handlers and sagas must implement `handle(...)`; a mismatch throws `InvariantError`. Bootstrap failures propagate and prevent the application from entering the `ready` state.

Register each handler and saga once in the business module that imports `CqrsModule.forRoot()`:

```ts
defineModule(AppModule, {
  imports: [CqrsModule.forRoot()],
  providers: [SendWelcomeEmailHandler, UserCreatedProjection, UserSaga],
})
```

Once application shutdown begins, the buses reject new work:

- `CommandBusLifecycleService.execute(...)` and `QueryBusLifecycleService.execute(...)` throw `InvariantError` when called after shutdown starts.
- `CqrsEventBusService.publish(...)` and `publishAll(...)` reject new work after shutdown starts, except for nested publish calls that pass a `CqrsDispatchContext` belonging to an already-active pipeline.
- The CQRS event bus waits for active `publish(...)` pipelines and `publishAll(...)` sequences to settle, and the saga runtime waits for in-flight dispatches, before each marks itself stopped.

The shutdown drain is bounded by `CqrsModule.forRoot({ shutdown: { drainTimeoutMs } })`, which defaults to `5000`ms. A timeout emits a warning, records degraded diagnostics, and lets application close continue; it does not hard-fail. If your sagas or event handlers perform long-running work, set a timeout that covers the expected worst case:

```ts
CqrsModule.forRoot({
  shutdown: { drainTimeoutMs: 10_000 },
})
```

When `CqrsModule.forRoot({ eventBus: { publish: { waitForHandlers: false } } })` is configured, delegated `@OnEvent(...)` subscribers may still be running after delegated publication resolves. In that mode, `publish(...)`, `publishAll(...)`, and CQRS shutdown drain completion do not guarantee that every `@fluojs/event-bus` subscriber has finished.

## Mongoose Document Saves Inside Transactions

Create the concrete connection and compile models in the application before registering that connection with `MongooseModule`. Use `MongooseConnection.model(...)` for the supported session-aware model facade operations. When migrating a NestJS service that saves an already-loaded Mongoose document, use `MongooseConnection.saveDocument(...)` inside the explicit transaction boundary:

```ts
@Inject(MongooseConnection)
class ProfileService {
  constructor(private readonly conn: MongooseConnection) {}

  @Transaction()
  async updateProfile(document: ProfileDocument) {
    return this.conn.saveDocument(document, { validateBeforeSave: false });
  }
}
```

`MongooseConnection.saveDocument(...)` is opt-in: it forwards native Mongoose save options, attaches the active transaction session, and preserves the original document instance. It fails outside a transaction and rejects a supplied `session` that differs from the ambient session. `doc.save()` itself is unchanged, so direct calls remain native Mongoose behavior and require manual session handling when used outside this helper.

## Removed Concepts

- `@Injectable()` as the default provider marker. Provider registration happens through the module `providers` array.
- Reflection-driven constructor resolution through `reflect-metadata`.
- Reflection-driven microservice handler discovery from NestJS provider or emitted design metadata.
- Assuming a Passport.js bridge recreates the NestJS Passport runtime. fluo requires explicit bridge providers, named strategy registration, route guard metadata, and principal mapping while the application retains middleware, session, serializer/deserializer, and host ownership.
- Implicit DI based on emitted design-time types.
- Legacy decorator compiler mode as a framework requirement.
- Using a separate test-only decorator transform instead of the generated `@fluojs/vite` configuration in both `vite.config.ts` and `vitest.config.ts`.
- Assuming every documented platform is part of `fluo new`; starter coverage is defined separately in the support matrix.
- Assuming `@nestjs/terminus` controller decorators or a separate default liveness route are one-to-one Terminus migration targets.
- Assuming `@nestjs/throttler` named definitions, global guard registration, or proxy header trust carry over without explicit Fluo wiring.
- Assuming `@nestjs/cache-manager` async dynamic-module `imports`, `useClass`, `useExisting`, implicit global cache enforcement, or interceptor subclassing carries over. fluo supports synchronous `CacheModule.forRoot(...)` and injected-factory-only `CacheModule.forRootAsync({ inject, useFactory, global? })`, explicit `CacheInterceptor` placement, and documented key strategy hooks.
- Assuming NestJS cache option units, defaults, or ownership carry over. fluo `ttl` is in seconds with a memory-path default of `300`, `@CacheTTL(...)` takes only a static number, conversion divides a NestJS TTL by `1000` only when the installed underlying `cache-manager` dependency generation defines milliseconds, omitting `httpKeyStrategy` uses query-aware `'route+query'` while explicit `'route'` is query-insensitive, `global` replaces `isGlobal` and defaults to module-local `false`, and NestJS store adapters must first be adapted to Fluo's `CacheStore` contract, shutdown reaches an adapted custom store only through `close()` or `dispose()`, and directly supplied Redis clients remain application-owned.
- Assuming the deprecated Mongoose compatibility interceptor or implicit connection ownership should become the primary migration target. fluo keeps connection ownership application-side and prefers service `@Transaction()` plus explicit `requestTransaction(...)` boundaries.
- Assuming NestJS `@SubscribeMessage()`, `@MessageBody()`, `@ConnectedSocket()`, or implicit gateway server injection exists in fluo websocket gateways.
- Assuming Socket.IO gateway return values become implicit client replies. fluo requires explicit ACK callbacks or raw `SOCKETIO_SERVER` emits.
- Assuming NestJS-style Redis async module factories or shared Pub/Sub command/subscriber clients carry over. fluo keeps Redis registration synchronous and requires dedicated subscriber ownership for Pub/Sub connections.
- Assuming `@nestjs/cqrs` reflection discovery, controller handlers, writable execution contexts, or direct shutdown bypass options carry over. fluo uses singleton provider-only discovery, opaque private dispatch state, and internally authorized active-pipeline drain.
- Assuming NestJS/Bull processor decorators, emitted metadata, request/transient worker scopes, or existing queue persistence compatibility carry over. fluo requires explicit singleton `@QueueWorker(JobClass)` registration and an application-owned `queueName`/named job/`jobName` payload cutover that drains, transforms and re-enqueues, or isolates legacy work on separate queue names.
- Passing raw Express/Connect middleware directly to fluo application middleware. fluo middleware receives `MiddlewareContext`, so native `(req, res, next)` functions need an explicit wrapper or the platform-owned `ExpressHttpApplicationAdapter.create({ nativeMiddleware })` boundary.
- Assuming NestJS HTTP adapter lifecycle hooks map to Bun by mutating a live server after startup. `@fluojs/platform-bun` binds the dispatcher and realtime seam before `listen()` starts, keeps duplicate `listen()` calls idempotent, and exposes synchronous `createBunFetchHandler(...)` for externally owned `Bun.serve(...)` hosts rather than NestJS-style late host mutation. Those manual hosts own shutdown, websocket upgrades, and native `routes` acceleration themselves.
- Deno ownership migration is retired: `@fluojs/platform-deno` is removed ([#3938](https://github.com/fluojs/fluo/issues/3938)); existing Deno applications follow the [Deno migration guide](./migrate-from-deno.md). The archived contract kept one lifecycle owner: managed `app.listen()` starts `Deno.serve(...)` and owns server shutdown through adapter close/drain plus configured websocket upgrades. Factory installs and removes the Deno signal callback `createDenoShutdownSignalRegistration(...)` when it is explicitly supplied as `shutdownRegistration`. Signal-triggered application-close failures are logged and swallowed by that helper; it sets no exit status and does not force termination. Hosts that need failure-status propagation or forced termination must omit `shutdownRegistration` and coordinate signals and shutdown themselves. The host-owned `createDenoFetchHandler(...)` path only translates and dispatches requests; it does not start a server, install signal handlers, own shutdown, or automatically perform websocket upgrades. The surrounding host must provide those lifecycle seams.
- Assuming NestJS HTTP or WebSocket server ownership carries over to Cloudflare Workers. Export the Worker `fetch(request, env, ctx)` entrypoint, treat `listen()` as a socketless dispatcher-binding boundary, and import `CloudflareWorkersWebSocketModule.forRoot()` before bootstrap so WebSocket ownership is frozen before listen. Fetch-time `env` is not bootstrap configuration; only independently available pre-registration values belong there. Read, validate, and narrow request bindings from `RequestContext` at an application-owned request boundary, then pass only application-shaped values into provider methods. The adapter registers accepted HTTP, SSE, and WebSocket lifecycle work with `ctx.waitUntil(...)`; it does not expose a live server for post-listen mutation.
- Assuming NestJS `SchedulerRegistry` returns mutable `CronJob` handles or that private scheduled methods are valid decorator targets. fluo exposes descriptor-based scheduling controls and requires scheduled decorators on public instance methods.
- Assuming `EmailModule.forRootAsync(...)` accepts NestJS `imports`, `useClass`, or `useExisting`, or assuming email providers are module-local by default. fluo email uses injected factory registration and defaults to global visibility unless `global: false` is set.
- Assuming notification channels are discovered from NestJS provider decorators/metadata, or assuming queue/event-bus resources are owned by the notifications module. fluo requires explicit `channels` and application-owned queue adapter/event publisher lifecycles.
- Assuming `SlackModule.forRootAsync(...)` accepts NestJS `imports`, `useClass`, or `useExisting`, or that Slack exposes a package-level multi-client registry or a NestJS `isGlobal` option. fluo Slack uses injected factory registration, `SlackService` for direct delivery, `SLACK_CHANNEL` for notifications channel integration, and `global?: boolean` for the default-global module visibility opt-out.
- Assuming Discord `forRootAsync(...)` accepts NestJS `imports`, `useClass`, or `useExisting`, assuming Discord providers are module-local by default, or importing internal provider helpers/tokens for custom wiring. fluo Discord uses injected factory registration, `DiscordService` for direct delivery, `DISCORD_CHANNEL` for notifications channel integration, private internal provider helpers, and `global?: boolean` for the default-global module visibility opt-out.

## CLI Starter and Generator Limits

Use the CLI to create a known-good fluo baseline, then finish NestJS migration with explicit module wiring and package adoption:

- `fluo new` application starters are limited to HTTP projects for exact runtime/platform pairs: Node.js with `fastify`, `express`, or `nodejs`; Bun with `bun`; and Cloudflare Workers with `cloudflare-workers`.
- `fluo new` microservice starters are limited to Node.js + `--platform none` for `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, and `grpc`. The CLI does not accept `redis` as a transport alias; use `redis-streams` or add `@fluojs/redis` manually after scaffolding.
- `fluo new --shape mixed` is the single-package Fastify HTTP + attached TCP microservice starter only. It is not a NestJS-style hybrid application generator for arbitrary transports or monorepo topologies.
- `fluo generate resource` is files-only/manual activation. It writes the generated slice and tests, but it does not import that module into a parent/root module automatically.
- `fluo generate` loads only the built-in `@fluojs/cli/builtin` collection. It does not scan NestJS schematics, app-local collections, workspace config files, or package-owned generator collections.

## tsconfig Changes

Migration MUST remove legacy NestJS-era decorator assumptions from `tsconfig.json`.

```json
{
  "compilerOptions": {
    "experimentalDecorators": false,
    "emitDecoratorMetadata": false
  }
}
```

- `experimentalDecorators` is not part of the required fluo baseline and MUST remain disabled.
- `emitDecoratorMetadata` is not used for DI wiring and MUST remain disabled.
- Code that depended on metadata emission or `reflect-metadata` MUST be migrated to explicit tokens and explicit registration.
- Bun migrations keep the same metadata rule: runtime-specific fetch hosting does not restore NestJS reflection metadata assumptions, so controllers, providers, and gateways must stay on fluo's standard decorator metadata stores plus explicit module/provider registration.

## CLI Migration Preview

`fluo migrate` runs in dry-run mode by default. Use it to inspect the NestJS-to-fluo codemod report before writing any files:

```bash
fluo migrate ./src
fluo migrate ./src --dry-run
fluo migrate ./src --json
fluo migrate ./src --only imports,injectable
fluo migrate ./src --skip testing
```

Preview is the default mode. `--dry-run` states that mode explicitly; `--apply` is the only switch that writes files, and the two options cannot be combined. Use `--only <comma-list>` or `--skip <comma-list>` to focus a narrower preview. Use `--apply` only after reviewing the report and warnings:

```bash
fluo migrate ./src --apply
fluo migrate ./src --apply --json
```

The canonical `--only` and `--skip` tokens are `imports`, `injectable`, `scope`, `bootstrap`, `testing`, and `tsconfig`. Legacy `inject-params` and `tests` inputs remain accepted for existing scripts, but JSON `transforms` and `appliedTransforms` always emit `injectable` and `testing`.

Human-readable output is the default. Add `--json` when CI jobs, dashboards, or migration reports need stable machine-readable output. JSON mode writes only the structured migration report to stdout on success. Parser errors and invalid flag combinations still write their message to stderr, return exit code `1`, and do not emit partial JSON.

The JSON report uses `schemaVersion: 1` and includes `mode` (`dry-run` or `apply`), `dryRun`, `apply`, enabled `transforms`, `scannedFiles`, `changedFiles`, aggregate `warningCount`, and per-file metadata. Each file entry records `filePath`, whether the file changed, applied transforms, warning count, and warning details with category labels and source line numbers.

Adapter-independent transforms (`imports`, `injectable`, `scope`, `testing`, and `tsconfig`) run without an HTTP adapter. Bootstrap migration is explicit: select `--platform express` to rewrite `NestFactory.create(AppModule)` with `ExpressHttpApplicationAdapter.create(...)`, and only when its matching `listen(port)` has exactly one numeric literal argument. Without `--platform express`, the bootstrap remains unchanged with a warning; unsupported bootstrap forms also remain unchanged with a warning. Install `@fluojs/platform-express` and `express` before compiling the migrated application. Select only the independent transforms when you want to leave bootstrap unchanged:

```bash
fluo migrate ./src --apply --only imports,injectable,scope,testing,tsconfig
```

The codemod can rewrite imports, remove `@Injectable()`, map provider scopes, migrate constructor parameter `@Inject(...)` usage, rewrite supported bootstrap/listen patterns, update test templates toward `@fluojs/testing`, update decorator compiler flags, and rewrite `baseUrl` path alias configuration. It does not remove the need for manual review. Treat every warning category as a post-codemod checklist item before accepting the migration.

When removing `@Injectable()`, the codemod retains required `import type` bindings and removes only the obsolete `@Injectable` import binding. It does not remove other NestJS runtime value imports: unconverted values such as `Optional` remain for manual review. Manually verify every remaining `@nestjs/common` import, then migrate or remove it before removing the NestJS dependency.

## HTTP migration boundaries

### Route grammar is narrower than NestJS

| NestJS route declaration | fluo migration |
| --- | --- |
| Wildcards and catch-alls such as `assets/*`, `:path*`, or `(.*)` | Define explicit routes instead. fluo supports only literal segments and full-segment `:param` placeholders; broad matching remains middleware-only. |
| Regex-like, optional, or mixed-segment parameters such as `:id(\\d+)`, `:id?`, or `report-:id` | Split the behavior into explicit routes and validate the bound value in application code. `*`, `?`, `+`, grouping tokens, brackets, braces, backslashes, and a `:` outside a complete `:param` segment are rejected. |

Do not infer HTTP wildcard support from NestJS's router. A fluo `ALL` method can select every HTTP method for one explicit path, but it does not widen the path grammar. See the [HTTP Catch-All Route Grammar Decision](../architecture/http-catch-all-route-grammar.md) before designing a catch-all migration.

### Global pipeline registration belongs at bootstrap

NestJS's application-wide pipeline calls map to `FluoFactory.create(...)` options, not to DI provider tokens:

```ts
const application = await FluoFactory.create(AppModule, {
  middleware: [new RequestLogMiddleware()],
  interceptors: [new EnvelopeInterceptor()],
  filters: [new ApiExceptionFilter()],
});
```

| NestJS registration | fluo migration |
| --- | --- |
| `app.use(...)` | Supply portable `middleware` at bootstrap. Do not move NestJS/Express `(req, res, next)` middleware unchanged into `FluoFactory.create(AppModule, { middleware })`: the portable contract is `handle(MiddlewareContext, next)`. Keep Express-specific handlers at the Express adapter boundary with `ExpressHttpApplicationAdapter.create({ nativeMiddleware: [...] })`. This application-wide chain runs in addition to module middleware. |
| `app.useGlobalInterceptors(...)` | Supply `interceptors` at bootstrap. |
| `app.useGlobalFilters(...)` | Supply `filters` at bootstrap. This is the only shipped filter registration: filters run in declared order before fluo's built-in error writer, and the first filter that returns `true` stops the chain. |
| `app.useGlobalGuards(...)` or `APP_GUARD` | No application-wide guard array exists. Put `@UseGuards(...)` explicitly on each controller or handler that requires it, and use an application-owned shared decorator or base-controller convention when that repetition is intentional. |

`APP_INTERCEPTOR`, `APP_FILTER`, `APP_GUARD`, and `APP_PIPE` are NestJS-specific provider tokens. Registering one as a fluo `providers` entry only makes it injectable; it does not configure a global HTTP pipeline. Use the bootstrap arrays above, explicit guard metadata, and fluo's binding/validation contracts instead of relying on `APP_*` discovery.

### Multipart files use the portable request seam

Do not carry `FileInterceptor`, `FilesInterceptor`, `@UploadedFile()`, `@UploadedFiles()`, or Multer-specific request objects into fluo. The host adapter supplies portable multipart values on `RequestContext.request.files`; read that array from the active request context and handle an absent array deliberately:

```ts
import { assertRequestContext } from '@fluojs/http';

const files = assertRequestContext().request.files ?? [];
```

Each file is a portable `FrameworkRequestFile` with `fieldname`, `originalname`, `mimetype`, `buffer`, and `size`. Keep storage, validation, and application policy outside adapter-specific upload interceptors.

## Queue-backed email notification batches

Replace parallel NestJS Bull producer calls with `Queue.enqueueMany(entries)` through `@Inject(getQueueToken(scope?))`. Each `QueueEnqueueManyEntry` retains its own `deduplicationKey`, but every entry must resolve to the same registered BullMQ queue. Queue validates the entire batch before one atomic `addBulk(...)` persistence call and returns backing job IDs in input order; existing `enqueue(job, options?)` calls remain compatible. The built-in `@fluojs/email/queue` notification adapter uses this atomic batch seam instead of parallel single-job enqueues.

## Event-bus migration limits

`@OnEvent(...)` supports public instance methods only. The only public publication path is `EventBusService.publish(event, options?): Promise<EventPublishResult>`. `EventBusModule.forRoot()` is global by default; pass `{ global: false }` to keep providers module-local. Handler and transport failures are logged and isolated, so the publish result resolves after attempts settle (or after shutdown-tracked background work is scheduled). The narrow `@fluojs/event-bus/integration` subpath is only a shutdown coordinator seam for first-party integration. The package requires Node.js `>=24.0.0 <27`.

## Related Docs

- [NestJS Parity Gaps](../contracts/nestjs-parity-gaps.md)
- [DI and Modules](../architecture/di-and-modules.md)
- [Decorators and Metadata](../architecture/decorators-and-metadata.md)
- [CQRS Contract](../architecture/cqrs.md)
- [i18n Ecosystem Bridge Decision](../reference/i18n-ecosystem-bridges.md)
- [fluo new Support Matrix](../reference/fluo-new-support-matrix.md)
- [Book Chapter 5: Routing and Controllers](https://github.com/fluojs/fluo-books/blob/main/book/beginner/ch05-routing-controllers.md)
- [Book Chapter 9: Guards and Interceptors](https://github.com/fluojs/fluo-books/blob/main/book/beginner/ch09-guards-interceptors.md)
- [Book Chapter 11: Request Pipeline Anatomy](https://github.com/fluojs/fluo-books/blob/main/book/advanced/ch11-request-pipeline.md)
- [Book Chapter 12: Execution Chain and Exception Chain](https://github.com/fluojs/fluo-books/blob/main/book/advanced/ch12-execution-chain.md)
