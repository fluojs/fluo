# 명확한 소스 우선순위

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./environment.md)

설정은 `runtimeOverrides` → `processEnv` 옵션으로 전달한 환경 스냅샷 → env 파일 → `defaults` 순서로 병합됩니다.

`@fluojs/config`는 주변 환경 변수를 자동으로 스캔하지 않습니다. 환경 기반 값을 우선순위에 포함하려면 부트스트랩 경계에서 `processEnv` 스냅샷을 명시적으로 전달하세요.

명시적인 `envFilePaths` 목록이 우선합니다. 한 파일에는 한 항목 목록을, 계층화에는 순서가 있는 목록을 사용하세요. 상대 경로는 `cwd` 기준으로 해석합니다. 목록을 생략하면 `cwd`를 명시했거나, `watch: true`이거나, `defaults`, `processEnv`, `runtimeOverrides`를 모두 전달하지 않았을 때만 `<cwd>/.env`를 읽습니다. `envFilePaths: []`는 항상 파일 로드를 해제합니다. `envFile`과 `envFilePath`는 제거되었고 JavaScript consumer도 TypeScript consumer와 같은 migration 안내를 받도록 `INVALID_CONFIG`로 실패합니다. `parse`를 사용하면 flat key/value 파일을 위한 custom parser로 dotenv parsing을 대체할 수 있습니다. 누락된 env file은 load 시 빈 입력처럼 처리됩니다. watch mode에서는 parent directory도 관찰하므로 나중에 파일을 생성해도 reload를 트리거할 수 있습니다.

## 업그레이드: Env 파일 로드 해제 유지

기존 README에서 `defaults`, `processEnv`, `runtimeOverrides` 중 하나를 명시하기만 하면 파일을 읽지 않는다고 안내했기 때문에 `envFilePaths`를 생략한 호출을 확인하세요. `cwd`를 명시하거나 `watch: true`를 사용하면, 이런 인메모리 소스를 전달하더라도 목록을 생략할 때 `<cwd>/.env`를 읽습니다. 인메모리 입력만 사용하려는 호출에는 `envFilePaths: []`를 명시하세요.

```ts
ConfigModule.forRoot({
  watch: true,
  defaults: { PORT: '3000' },
  envFilePaths: [],
});

ConfigModule.load({
  cwd: '/path/to/app',
  defaults: { PORT: '3000' },
  envFilePaths: [],
});
```

이 설정은 `ConfigModule.load(...)`와 `ConfigReloadManager.create(...)`에도 적용됩니다. 파일 입력이 의도된 호출은 기존 명시적 목록을 유지하거나 문서에 설명된 기본 선택 규칙을 계속 사용해도 됩니다.

## 순서가 있는 다중 env file loading

`envFilePaths`는 명시적으로 순서가 정해진 env file 목록 하나를 받습니다. 목록은 낮은 우선순위에서 높은 우선순위로 병합되어 단일 env-file tier를 구성하므로, 여전히 `defaults`보다 위에 있고 `processEnv`와 `runtimeOverrides`보다 아래에 있습니다.

```ts
const config = ConfigModule.load({
  envFilePaths: ['.env', '.env.production', '.env.production.local'],
  processEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
  },
  schema: EnvSchema,
});
```

contract는 다음과 같습니다.

- 뒤쪽 entry가 앞쪽 entry를 이깁니다. plain object는 여전히 deep merge되고 array는 여전히 교체됩니다.
- 상대 경로 entry는 `cwd`(기본값 `process.cwd()`) 기준으로 해석되고, 절대 경로 entry는 그대로 사용됩니다.
- 누락된 파일은 아무 값도 기여하지 않으며 load를 실패시키지 않습니다.
- `envFilePaths: []`는 기본 `<cwd>/.env` fallback을 포함해 env-file loading 자체를 명시적으로 해제합니다.
- `envFilePaths`가 유일한 파일 입력 option입니다. `envFile: '.env.local'` 또는 `envFilePath: '.env.local'`은 `envFilePaths: ['.env.local']`로 이행하세요. 해석 결과가 중복된 경로나 빈 entry는 계속 `INVALID_CONFIG`로 실패합니다.
- schema는 개별 파일이 아니라 완전히 병합된 결과를 한 번만 검증합니다.
- watch mode에서는 서로 다른 parent directory마다 watcher를 하나씩만 시작하고, 목록에 포함된 파일이 변경되면 전체 목록을 다시 계산하며, 우선순위가 높은 파일을 삭제하면 남은 파일로 fallback합니다. 검증 실패 시에는 마지막 유효 snapshot을 유지합니다.
- 자동 profile 탐색은 패키지 밖에 남습니다. 정확한 목록과 순서는 caller가 결정합니다.

패키지는 `NODE_ENV`에서 env file 이름을 유도하지 않습니다. 환경별 계층화가 필요하다면 bootstrap boundary에서 목록을 직접 구성하세요.

Standalone reload에는 같은 명시적 파일 목록으로 manager 하나를 만드세요.

```ts
const reloader = ConfigReloadManager.create({
  envFilePaths: ['.env', '.env.local'],
  watch: true,
  schema: EnvSchema,
});
```

`ConfigModule.forRoot({ watch: true })`는 주입된 service 자동 reload를 위한 module-registration 경로입니다. 같은 등록이 manual `reload()`, success/error subscription, listener failure rollback, terminal `close()` 동작을 가진 하나의 `CONFIG_RELOADER` instance를 노출하므로 같은 파일에 두 번째 reload manager를 등록하지 마세요.

Root `@fluojs/config` 패키지를 import하는 것만으로는 Node filesystem, path, crypto builtin을 해석하지 않습니다. `ConfigService`, option type, 또는 명시적 in-memory 입력을 쓰는 `ConfigModule.load(...)` consumer는 non-Node runtime에서도 지원됩니다. Env-file, 기본 `.env`, watch 실행은 Node 전용이며 `process.getBuiltinModule(...)`을 제공하는 host가 필요합니다. 지원하지 않는 host에서는 eager import failure 대신 문서화된 `CONFIG_RUNTIME_UNAVAILABLE` error가 발생합니다.
