# fluo new 지원 매트릭스

<p><a href="./fluo-new-support-matrix.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

> **Deno: 제거됨.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, CLI Deno 대상을 활성 워크스페이스에서 제거했습니다([#3938](https://github.com/fluojs/fluo/issues/3938)). 공개된 `@fluojs/platform-deno` 18개 버전 전체(최종 `2.0.2`)가 deprecated입니다(2026-11-03 관측). 아래 Deno 자료는 아카이브 기록이며 유지보수되는 API가 아닙니다. [Deno 이전 가이드](../getting-started/migrate-from-deno.ko.md)를 따르세요.

## 현재 스타터 범위 vs 더 넓은 생태계 지원

| 표면 | 현재 상태 | `fluo new`에 실제로 연결된 항목 | 다음 단계 |
| --- | --- | --- | --- |
| **애플리케이션 스타터** | **스캐폴딩됨** | `--shape application --transport http --runtime node --platform fastify|express|nodejs`로 생성되는 Node.js + HTTP, `--runtime bun --platform bun`으로 생성되는 Bun, `--runtime cloudflare-workers --platform cloudflare-workers`로 생성되는 Cloudflare Workers | `--platform`을 생략하면 Fastify가 기본 스타터 기준선으로 유지되며, Express, raw Node.js, Bun, Cloudflare Workers를 새 애플리케이션 선택지로 권장합니다. 명시적 `--runtime deno`/`--platform deno` 요청은 제거되어 다른 런타임을 자동 선택하지 않고 이전 안내와 함께 실패합니다(제거 changeset 기준 CLI 5. Changesets가 권위적). |
| **React SSR + Vite 스타터** | **스캐폴딩됨** | `--starter react-vite-ssr`로 생성되는 Node.js + Fastify HTTP. 명시적인 client/server entry, 분리된 Vite config, manifest-fed hydration, HTTP-owned page router, 집중된 SSR/hydration/browser test를 생성합니다. | 검증된 HTTP-first React 경로에는 이 named starter를 사용합니다. Manifest loading과 데코레이터 선언은 각각 `src/main.ts`, `src/app.ts`에 유지하고, JSX 렌더링은 `.tsx` 모듈에 두며, real anchor와 full-document navigation을 생성합니다. RSC, Server Functions, file routing, client route table, prefetch, data cache는 제외합니다. |
| **마이크로서비스 스타터** | **스캐폴딩됨** | `--shape microservice --transport tcp --runtime node --platform none`으로 생성되는 Node.js + 비HTTP 플랫폼 + TCP, `--transport redis-streams`로 생성되는 Redis Streams, `--transport nats`로 생성되는 NATS, `--transport kafka`로 생성되는 Kafka, `--transport rabbitmq`로 생성되는 RabbitMQ, `--transport mqtt`로 생성되는 MQTT, `--transport grpc`로 생성되는 gRPC | `--transport`를 생략하면 TCP가 가장 단순한 기본 스타터 기준선으로 유지됩니다. Redis Streams, NATS, Kafka, RabbitMQ, MQTT, gRPC는 transport별 dependency/env/proto 구성을 갖춘 runnable starter로 제공되며, `@fluojs/redis` 같은 더 넓은 메시징 패키지는 스캐폴딩 이후에 선택하는 생태계 옵션으로 남고 추가 `fluo new --transport` 값은 아닙니다. |
| **mixed 스타터** | **스캐폴딩됨** | `--shape mixed --transport tcp --runtime node --platform fastify`로 생성되는 Node.js + Fastify HTTP 앱 + 연결된 TCP microservice | 이것이 공개된 유일한 혼합 스타터 변형입니다. |
| **더 넓은 어댑터/런타임 생태계** | **일부는 스캐폴딩됨, 일부는 문서 전용** | `@fluojs/platform-fastify`, `@fluojs/platform-express`, `@fluojs/platform-nodejs`, `@fluojs/platform-bun`, `@fluojs/platform-cloudflare-workers`는 기존 애플리케이션 스타터 경로를 가지며 `@fluojs/platform-deno`는 아카이브되었습니다(제거, 공개 버전 전체 deprecated). 그 외 런타임/패키지 조합은 더 넓은 생태계 문서 범주에 남습니다. | 남아 있는 문서 전용 어댑터는 스캐폴딩 이후나 수동 구성에서 아래 런타임/패키지 문서를 사용해 채택하세요. |

## 생성 toolchain

모든 non-Deno starter는 Vite `^8.2.2`, Vitest `^4.1.11`, `@vitest/coverage-v8` `^4.1.11`을 선언합니다. 생성된 ESM Vite config는 `build.rolldownOptions`를 사용합니다. Standard starter는 `vite.config.ts`의 `fluoDecoratorsPlugin()`을 유지하고, React SSR은 이를 `vite.server.config.ts`에 두며 데코레이터 선언은 `.ts`, JSX는 `.tsx` 파일에 유지합니다. `vitest.config.ts`는 별도 `@fluojs/testing/vitest` transform을 유지합니다. Direct Oxc/esbuild decorator processing은 지원하지 않습니다.

대표 sandbox matrix는 React SSR, Node HTTP, TCP microservice, mixed 프로젝트를 설치하고 build, typecheck, test합니다. 애플리케이션 build 전에 설치된 `fluo dev`가 실제 HTTP 및/또는 TCP 요청에 응답하고 child/watcher를 종료하는지 검증합니다. React는 Vite로 SSR entry를 변환하고 development server에서 client module/stylesheet를 제공하며, production `dist`나 manifest 없이 browser hydration과 server/client 수정 반영도 검증합니다. 생성된 `dev` script도 동일한 진입점으로 위임합니다. HTTP를 지원하는 scenario는 alias가 있는 decorated DTO field를 생성된 Vitest로 실행하고, 같은 fixture를 생성된 Vite config로 build한 뒤 bundle을 실행해 metadata와 request binding을 검증합니다. React는 production browser hydration도 검증합니다. CLI와 Node 프로젝트, Workers 로컬 도구에는 Node.js `^24.11.0 || ^26.0.0`를 사용하세요(개발 기본값 `26.10.0`). Bun은 자체 engine을 유지하며 Workers는 isolate에 배포합니다. 기존 프로젝트는 자동 변경되지 않습니다. Transform 소유권은 [toolchain contract matrix](./toolchain-contract-matrix.ko.md)를 참조하세요.

## 해석 규칙

| 규칙 | 의미 |
| --- | --- |
| **스타터 문서** | `fluo new` 범위는 현재 제공되는 스타터 계약으로만 읽습니다. |
| **참조 문서** | 런타임/패키지 참조 문서는 shipped starter preset 바깥의 더 넓은 생태계 지도로 읽습니다. |
| **애플리케이션 명령** | Fastify, Express, raw Node.js, Bun, Cloudflare Workers에 대한 명시적 `fluo new --shape application --transport http --runtime ... --platform ...` 명령을 runnable starter 계약으로 읽습니다. |
| **Named starter 명령** | `fluo new my-app --starter react-vite-ssr`를 runnable Node.js + Fastify React SSR 계약으로 읽습니다. `--starter`를 생략하거나 `--starter standard`를 사용하면 기존 backend matrix가 보존됩니다. |
| **마이크로서비스 명령** | 문서화된 `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, `grpc` 변형을 runnable starter 계약으로 읽습니다. 그 밖의 어댑터/패키지 언급은 더 넓은 생태계를 설명합니다. |
| **plan preview** | `fluo new ... --dry-run`은 같은 resolved starter 계약을 사용하는 non-writing preview로 읽습니다. 선택된 named starter와 recipe, package manager, install/git 선택, dependency 세트를 출력하지만 파일 생성, dependency 설치, git 초기화, CLI update 확인은 수행하지 않습니다. |

## 명시적 지원 스타터 값

- `--shape application --transport http`는 위에 적힌 runtime/platform 조합을 통해 `fastify`, `express`, `nodejs`, `bun`, `cloudflare-workers` 스타터를 지원하며 `deno`는 이전 안내와 함께 거부됩니다.
- `--starter`는 정확히 `standard`, `react-vite-ssr`를 지원합니다. React 변형은 `application/node/http/fastify/standard/single-package`로 고정되며, 호환되지 않는 shape/runtime/platform/transport 선택은 starter 범위를 조용히 넓히지 않고 실패합니다.
- `--shape microservice --transport`는 정확히 `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, `grpc`만 지원합니다.
- 지원되는 `fluo new --transport` 스타터 값에는 `redis`가 포함되지 않습니다. 유지보수되는 Redis 기반 스타터가 필요하면 `redis-streams`를 사용하고, 더 넓은 Redis 통합 선택지가 필요하면 스캐폴딩 후 `@fluojs/redis`를 추가하세요.
- `--shape mixed`는 `--transport tcp --runtime node --platform fastify` 조합 하나만 공식 지원합니다.
- `--topology`는 현재 application, microservice, mixed shape 모두에서 single-package starter 계약입니다. Multi-package monorepo 생성은 현재 `fluo new` 범위가 아닙니다.
- `--tooling`은 현재 유지보수되는 `standard` preset으로 해석됩니다. 다른 build/test preset은 더 넓은 로드맵 항목이며 accepted starter contract가 아닙니다.
- Runtime/platform 쌍은 정확해야 합니다. 예를 들어 Node.js application starter는 `--runtime node --platform fastify|express|nodejs`를 사용하고, Bun, Cloudflare Workers application starter는 각각 matching runtime/platform 쌍을 사용하며 Node platform과 섞어 쓰는 alias가 아닙니다.

## NestJS 마이그레이션에서 읽는 법

NestJS에서 마이그레이션할 때는 이 매트릭스를 CLI가 스캐폴딩할 수 있는 범위와 직접 배선해야 하는 범위의 경계로 읽으세요. `fluo new`는 위에 나열된 starter recipe를 만들 수 있지만, 모든 NestJS platform, hybrid topology, monorepo layout, schematic family를 스캐폴딩하지는 않습니다. 스캐폴딩 이후에는 package 문서를 따라 더 넓은 패키지를 채택하고 application code에서 module을 명시적으로 배선하세요.

## 기준 출처

- `packages/cli/src/new/starter-profiles.ts`와 `packages/cli/src/new/resolver.ts`는 named starter와 현재 스캐폴딩되는 `fluo new` 매트릭스의 기준 소스입니다.
- [Package Surface](./package-surface.ko.md#canonical-runtime-package-matrix)는 더 넓은 런타임/패키지 생태계의 기준 소스입니다.
- [Bootstrap Paths](../getting-started/bootstrap-paths.ko.md), [Package Chooser](./package-chooser.ko.md), [NestJS에서 마이그레이션하기](../getting-started/migrate-from-nestjs.ko.md)는 제공 중인 스타터 매트릭스와 더 넓은 패키지 생태계를 구분해야 할 때 이 문서로 연결되어야 합니다.
