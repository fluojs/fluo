# @fluojs/i18n

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 애플리케이션을 위한 프레임워크 비종속 국제화 코어 표면입니다.

<a id="사용-시점"></a>

## 개요

i18n 작업을 위한 안정적인 fluo-native 패키지 경계가 필요할 때 이 패키지를 사용하세요.

- `I18nModule.forRoot(...)`를 통한 애플리케이션 수준 모듈 등록.
- 명시적 로케일 번역 조회를 위한 프레임워크 비종속 `I18nService`.
- 모듈 없이 사용하는 독립형 `I18nService.create(...)` 진입점.
- 로케일 범위 메시지 카탈로그, 결정론적 폴백 처리, 보간법 및 누락된 메시지 훅.
- `@fluojs/i18n/icu`를 통한 선택적 ICU MessageFormat 복수형/select 포맷팅.
- 명시적 로케일을 사용하는 표준 `Intl` 포맷팅 헬퍼.
- `@fluojs/i18n/http`를 통한 명시적 HTTP `RequestContext` 로케일 헬퍼.
- `@fluojs/i18n/adapters`를 통한 WebSocket, gRPC, CLI, local storage, server-request abstraction용 opt-in non-HTTP locale adapter.
- `@fluojs/i18n/validation`을 통한 opt-in `@fluojs/validation` issue localization.
- `@fluojs/i18n/loaders/remote`를 통한 provider-backed remote catalog loading 및 opt-in cache wrapper.
- `@fluojs/i18n/typegen`을 통한 opt-in catalog key declaration generation 및 typed translation helper declaration.
- 공유 옵션, 카탈로그, 로케일, 번역 키 및 에러 타입.

`@fluojs/i18n`은 의도적으로 NestJS i18n, i18next, next-intl와 결합하지 않습니다. Root entry point는 TC39 `Intl` 기준에 가까운 표준 지향적 대안을 제공하고, ICU MessageFormat 지원은 dedicated `@fluojs/i18n/icu` subpath에 격리됩니다.

## 설치

Node.js에서 [지원하는 범위](../../docs/reference/node-support.ko.md)는 `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 `engines.node` 설치 제한을 두지 않습니다.

```bash
npm install @fluojs/i18n
```

Root entry point는 `@fluojs/core`에만 의존하고 Node.js engine floor를 선언하지 않으며 framework-agnostic bundle에서 안전하게 import할 수 있습니다. Optional subpath는 integration dependency를 optional peer로 유지합니다. `@fluojs/i18n/icu`를 opt-in하면 `intl-messageformat`, `@fluojs/i18n/http`를 opt-in하면 `@fluojs/http`, `@fluojs/i18n/validation`을 opt-in하면 `@fluojs/validation`을 함께 설치하세요. 기존 subpath 사용자는 이 dependency boundary 변경이 포함된 릴리스로 업그레이드하기 전에 해당 peer dependency를 application 또는 package manifest에 추가해야 합니다.

## 빠른 시작

기존 앱에 넣는 module 등록 fragment입니다. 서버 entrypoint는 포함하지 않으므로 앱의 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)과 decorator 설정을 유지하세요.

```ts
import { Module } from '@fluojs/core';
import { I18nModule } from '@fluojs/i18n';

@Module({
  imports: [
    I18nModule.forRoot({
      defaultLocale: 'en',
      supportedLocales: ['en', 'ko'],
    }),
  ],
})
class AppModule {}
```

`I18nModule.forRoot(...)`는 기본적으로 `I18nService`를 global provider로 export하므로 root package를 한 번 import한 뒤 sibling module에서도 shared service를 inject할 수 있습니다. Service를 i18n module을 import한 module 안에만 보이게 하려면 `global: false`를 전달하세요.

`I18nModule.forRoot(...)`는 module graph가 정의될 때 최종 option을 capture하는 동기 registration입니다. 비동기 catalog 또는 configuration loading은 `I18nModule.forRoot(...)` 전에 application-owned bootstrap boundary에서 완료하고, resolve된 catalog와 option을 해당 registration call에 전달하세요. 이 방식은 framework-agnostic root contract를 유지하며 NestJS dynamic-module runtime bridge나 `forRootAsync(...)` compatibility surface를 제공하지 않습니다.

## 핵심 API

`I18nModule.forRoot` · `I18nService` · `I18nService.create` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

플랫폼 전용 로더는 런타임에 종속되지 않는 루트와 별도 경로에서 가져오세요.

## 오류 판별

`isI18nError(...)`는 code 기반 처리 전에 버전이 있는 i18n 소유자 규약을 검증합니다. 따라서 원격 로딩, 취소, validation 현지화는 호환되는 중복 사본 오류를 보존하면서 일반 유사 객체와 호환되지 않는 버전을 거부합니다.

## 호환되는 서비스 사본

`I18nService`는 호환되는 동일 realm 패키지 사본 사이의 일반 class injection을 지원하며 option token은 격리된 상태를 유지합니다. `IcuI18nService`도 non-enumerable versioned owner capability와 완전한 lookup·formatting surface를 검증한 경우에만 호환되는 foreign service를 받습니다. foreign service의 catalog snapshot과 locale resolution을 유지하므로 fallback message는 해당 메시지를 제공한 locale로 format되고, `defaultValue` 및 missing-message 처리는 요청 locale을 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="catalog-aggregation-및-fallback-migration"></a>[Catalog Aggregation 및 Fallback Migration](./docs/guides/catalogs.ko.md)
- <a id="코어-번역"></a><a id="폴백-동작"></a>[코어 번역](./docs/guides/translation.ko.md)
- <a id="포맷팅"></a>[포맷팅](./docs/guides/formatting.ko.md)
- <a id="icu-messageformat"></a>[ICU MessageFormat](./docs/guides/icu.ko.md)
- <a id="http-locale-context-adapter"></a>[HTTP 요청 언어 설정](./docs/guides/http-locale.ko.md)
- <a id="non-http-locale-adapters"></a>[HTTP 이외의 언어 어댑터](./docs/guides/locale-adapters.ko.md)
- <a id="validation-error-localization"></a>[검증 오류 현지화](./docs/guides/validation.ko.md)
- <a id="node-filesystem-loader"></a><a id="remote-catalog-loader"></a>[로컬 파일과 원격 카탈로그 로딩](./docs/guides/loaders.ko.md)
- <a id="catalog-type-generation"></a>[카탈로그 타입 생성](./docs/guides/type-generation.ko.md)
- <a id="공개-api"></a><a id="코어-fluojsi18n"></a><a id="http-어댑터-fluojsi18nhttp"></a><a id="non-http-adapters-fluojsi18nadapters"></a><a id="validation-integration-fluojsi18nvalidation"></a><a id="icu-messageformat-fluojsi18nicu"></a><a id="파일시스템-로더-fluojsi18nloadersfs"></a><a id="remote-loader-fluojsi18nloadersremote"></a><a id="catalog-type-generation-fluojsi18ntypegen"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="ecosystem-bridge-evaluation"></a><a id="post-mvp-로드맵"></a>[Ecosystem Bridge Evaluation · Post-MVP 로드맵](./docs/concepts/ecosystem.ko.md)
- [네임스페이스 선언과 타입 생성 규칙](./docs/catalog-typegen.ko.md)

## 관련 패키지


- **`@fluojs/core`**: 이 패키지가 사용하는 module metadata와 shared framework error를 제공합니다.
- **`@fluojs/config`**: module registration 및 option snapshotting convention에 가장 가까운 package layout model입니다.
- **`@fluojs/validation`**: `@fluojs/i18n/validation`이 소비하는 opt-in validation issue contract를 제공합니다.

<a id="예제-소스"></a>

## 예제

- `packages/i18n/src/module.ts`
- `packages/i18n/src/service.ts`
- `packages/i18n/src/icu.ts`
- `packages/i18n/src/loaders/fs.ts`
- `packages/i18n/src/http.ts`
- `packages/i18n/src/adapters.ts`
- `packages/i18n/src/validation.ts`
- `packages/i18n/src/index.test.ts`
- `packages/i18n/src/loaders/remote.ts`
- `packages/i18n/src/typegen.ts`
