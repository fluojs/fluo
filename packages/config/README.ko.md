# @fluojs/config

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 애플리케이션을 위한 설정 로드, 병합, 검증, 타입 안전한 런타임 접근을 제공하는 패키지입니다.

Coordinated Node 24 릴리스를 준비한다면 패키지 업그레이드 전에 [소비자 마이그레이션 가이드](../../docs/getting-started/migrate-node24.ko.md)를 따르세요.

<a id="사용-시점"></a>

## 개요

- `.env` 파일과 명시적인 `processEnv` 스냅샷을 하나의 설정 스냅샷으로 합쳐야 할 때
- 여러 소스의 우선순위를 명확하게 유지한 채 설정을 병합해야 할 때
- 애플리케이션 시작 전에 설정을 검증해서 잘못된 상태로 부팅되는 일을 막고 싶을 때
- `ConfigService`를 통해 설정 값을 타입 안전하게 읽고 싶을 때

## 설치

호스트에 `process.cwd()`가 없으면 기본 `.env` 로딩이 `CONFIG_RUNTIME_UNAVAILABLE`로 실패합니다. 파일을 읽지 않으려면 `envFilePaths: []`와 메모리 값을 전달하세요.

```bash
npm install @fluojs/config
```

패키지는 의도적으로 package-wide `engines.node`를 선언하지 않습니다. `ConfigService`, merge/validation/clone 동작, `ConfigModule.load({ defaults, processEnv, runtimeOverrides })`는 portable하며 `process.cwd()`, 기본 `.env` path, Node filesystem/path/crypto builtin을 해석하지 않습니다. Env-file loading, 기본 `.env` loading, watch mode는 Node 전용 기능입니다. 이 경로는 지원 범위 Node.js `^24.11.0 || ^26.0.0`의 `process.getBuiltinModule(...)`을 통해 builtin을 lazy하게 해석하며 host가 해당 경계를 제공하지 않으면 in-memory option을 사용하거나 Node.js에서 실행하라는 guidance와 함께 `CONFIG_RUNTIME_UNAVAILABLE`을 던집니다. 이 guard는 feature capability를 확인하며 Node version 비교나 portable root import 차단을 추가하지 않습니다.

## 빠른 시작

아래는 기존 앱에 넣는 설정/module fragment입니다. 이 예제에는 `zod`를 별도로 설치하고 `.env` 또는 `process.env.DATABASE_URL`에 유효한 URL을 제공하세요. 검증된 snapshot을 다시 등록할 때 `envFilePaths: []`로 파일 재로딩을 끕니다.

`ConfigModule.load(...)`로 application boundary에서 검증된 스냅샷 하나를 만든 뒤, 그 스냅샷을 주입용으로 등록하세요.

```ts
import { ConfigModule } from '@fluojs/config';
import { Module } from '@fluojs/core';
import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().default(3000),
});

const config = ConfigModule.load({
  envFilePaths: ['.env'],
  processEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
  },
  defaults: { PORT: '3000' },
  schema: EnvSchema,
});

@Module({
  imports: [ConfigModule.forRoot({ envFilePaths: [], runtimeOverrides: config })],
})
class AppModule {}
```

`envFilePaths`가 유일한 파일 입력입니다. 한 파일에는 한 항목 목록을, 계층화에는 순서가 있는 목록을 사용하세요. 기본 dotenv parser 대신 다른 flat-file parser가 필요하다면 `parse`를 전달하세요.

등록 후에는 `ConfigService`를 주입해서 값을 읽습니다.

```ts
import { Inject } from '@fluojs/core';
import { ConfigService } from '@fluojs/config';

@Inject(ConfigService)
class MyService {
  constructor(private readonly config: ConfigService) {
    const port = this.config.get('PORT');
    const dbUrl = this.config.getOrThrow('DATABASE_URL');
  }
}
```

## 핵심 API

`ConfigModule.forRoot` · `ConfigService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

등록은 동기 방식이며 기본 범위는 전역입니다. 원격 값을 먼저 읽고 지역 범위에는 `global: false`를 사용하세요.

## 호환되는 서비스 사본

`ConfigService`와 `ConfigReloadManager`는 호환되는 동일 realm `@fluojs/config` 사본의 일반 class injection을 지원합니다. `CONFIG_RELOADER`는 이름별로 격리된 symbol 계약을 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-기능"></a><a id="nestjs-등록-마이그레이션"></a>[NestJS 등록 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="명확한-소스-우선순위"></a><a id="업그레이드-env-파일-로드-해제-유지"></a><a id="순서가-있는-다중-env-file-loading"></a>[명확한 소스 우선순위](./docs/guides/environment.ko.md)
- <a id="객체-단위-딥-머지"></a><a id="부트스트랩-전-검증"></a>[객체 단위 딥 머지](./docs/guides/merging.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="런타임-접근과-리로드-비용-모델"></a>[런타임 접근과 리로드 비용 모델](./docs/concepts/reload.ko.md)
- [리로드와 watch 상세](./docs/reload-and-watch.ko.md)

[NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.ko.md)

## 관련 패키지

- `@fluojs/runtime`: configuration loading을 transitive하게 제공하지 않습니다. `ConfigModule.forRoot(...)`를 사용하거나 `ConfigService`를 주입하는 애플리케이션은 `@fluojs/config`를 direct dependency로 선언해야 합니다.
- Standard Schema validator: Zod, Valibot, ArkType 및 호환 schema 라이브러리를 `schema` 옵션으로 전달할 수 있습니다.

<a id="예제-소스"></a>

## 예제

- `packages/config/src/load.ts`
- `packages/config/src/options.ts`
- `packages/config/src/module.ts`
- `packages/config/src/service.ts`
- `packages/config/src/load.test.ts`
- [구성 및 환경](../../docs/architecture/config-and-environments.ko.md)
- [개발 리로드 아키텍처](../../docs/architecture/dev-reload-architecture.ko.md)
