# Vite Oxc 평가: 데코레이터 변환만으로는 metadata가 준비되지 않는다

<p><a href="./vite-oxc-preload.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

**기본값은 `fluoDecoratorsPlugin()`으로 유지한다.** [#4952](https://github.com/fluojs/fluo/issues/4952)에서 ESM 필드의 동작이 Babel 기준과 일치한 후보는 Vite `8.4.6` / Rolldown `1.6.0` 조합에서 일반 훅보다 먼저 Oxc로 변환하고 preload까지 자동 주입한 경우뿐이다. Vite 기본 변환만으로는 일치하지 않았다. [#4887](https://github.com/fluojs/fluo/issues/4887)의 이 실험은 [도구 계약](./toolchain-contract-matrix.ko.md)이나 [Vite peer 범위](../../packages/vite/README.ko.md)를 바꾸지 않는다.

## 결과

SSR·dev·Vitest 표는 2027년 1월 1일 HEAD `09dd04ba379a2fa6e470f0ffe3cdcc41181b8d20`에서 [비교 실행기](../../tooling/governance/vite-oxc-preload/run.mjs)를 실행한 결과다. [Vite 플러그인](../../packages/vite/src/decorators-plugin.ts)과 [DTO fixture](../../packages/vite/test-fixtures/vite8-field-decorator.ts)를 포함한 프레임워크 패키지는 기준 커밋 `9d76730a1e68322588e9b562fd282291c5913041`과 동일하다. 기준 커밋에는 실행기가 없었다. 표는 두 커밋이 아니라 한 HEAD에서 변환 방식들을 비교한다.

실행 환경은 macOS arm64, Node `24.21.0`, npm `11.19.0`, pnpm `12.31.0`, Vitest `4.1.12`, TypeScript `6.0.2`, Babel core/decorators/TypeScript preset `8.0.6` / `8.0.2` / `8.0.1`이다. 같은 최소 앱에 TypeScript `target: ES2022`, `experimentalDecorators: false`, Vite SSR `target: node24`를 적용했다. `native`에는 관찰용 훅만 둔다. `off`와 `on`은 모두 일반 훅 전에 `target: node24`로 `transformWithOxc`를 호출하고 `on`만 누락된 preload를 추가한다. 둘 다 Babel을 호출하지 않는다.

`@`는 데코레이터 구문이 남았다는 뜻이고 `JS`는 사라졌다는 뜻이다. SSR은 일반 훅 → 최종 진입점, 새 Node 프로세스의 종료 코드를 표시한다. Dev는 클라이언트와 서버의 일반 훅, `ssrLoadModule` 결과를 표시한다. Vitest는 일반 훅과 종료 코드를 표시한다. 표의 앱 소스에는 **import가 없으며** Vitest에도 setup preload를 두지 않았다.

| Vite / Rolldown | 변환            | SSR build → Node      | Dev          | Vitest           |
| --------------- | --------------- | --------------------- | ------------ | ---------------- |
| 두 조합 모두    | Babel           | JS → JS, 0            | JS, 성공     | JS, 0            |
| 8.2.4 / 1.2.7   | native, off, on | @ → @, 1 (구문)       | @, 구문 오류 | @, 1 (구문)      |
| 8.4.6 / 1.6.0   | native          | @ → JS, 1 (metadata)  | JS, 누락     | JS, 1 (metadata) |
| 8.4.6 / 1.6.0   | off             | JS → JS, 1 (metadata) | JS, 누락     | JS, 1 (metadata) |
| 8.4.6 / 1.6.0   | on              | JS → JS, 0            | JS, 성공     | JS, 0            |

- **호환성 실패:** SSR 빌드는 모두 산출물을 반환했다. Babel이 없는 `8.2.4`에서 Node는 명시적 preload가 있어도 평가 전 `@mark` 또는 `@FromBody`에서 실패했다(`SyntaxError: Invalid or unexpected token`). 별도로 Oxc를 `useDefineForClassFields: false`로 직접 호출하면 필드 데코레이터가 실행되지 않고 사라졌다. 구문 제거만으로 성공을 판정할 수 없다.
- **음성 대조군:** SSR 진입점마다 `Symbol.metadata`가 없는 새 Node 프로세스를 사용했다. `8.4.6`의 native와 off는 `mark`를 한 번 호출했지만 평가 시점에 Fluo 심볼이 없었고 클래스 자체에도 `Symbol.metadata` 키의 metadata가 없었다. import가 없거나 `@fluojs/core/metadata-preload`의 `import type` 또는 `import '@fluojs/core'`만 있을 때 같은 검증이 실패했다. 명시적 `import '@fluojs/core/metadata-preload'`는 통과했다. 두 조합의 Babel과 `8.4.6`의 `on`에서는 네 경우 모두 통과했다. 런타임 preload import, 모듈 로드, 데코레이터 호출은 각각 한 번이었고 클래스 자체의 metadata는 `mark: 'name'`을 담은 `context.metadata`와 같은 객체였다. 번들링 전 훅에서도 중복 import를 확인한다.
- **독립 DTO:** 기존 [fixture](../../packages/vite/test-fixtures/vite8-field-decorator.ts)는 두 조합의 Babel과 `8.4.6`의 세 Oxc 경로에서 주입 여부와 무관하게 `propertyKey: 'name'`, `source: 'body'`, `key: 'display_name'`을 반환했다. [HTTP](../../packages/http/src/decorators.ts)가 직접 `ensureMetadataSymbol()`을 호출한다.

## 재현

[잠금 파일을 고정해 설치한 workspace](../../CONTRIBUTING.md#local-development-setup)에서 순서대로 실행한다. workspace는 `pnpm@12.31.0`을, [격리된 Babel fixture](../../packages/vite/test-fixtures/babel8/package.json)는 `pnpm@10.4.1`을 지정한다. 마지막 명령은 fixture가 지정한 버전으로 전환할 수 있도록 한다.

```sh
pnpm --filter-prod '@fluojs/http...' --filter @fluojs/vite --workspace-concurrency=1 run build
node tooling/governance/vite-oxc-preload/run.mjs
pnpm --filter @fluojs/vite exec vitest run -c vitest.config.ts --maxWorkers=1 src/index.test.ts src/transform-options.test.ts src/transform-boundary.test.ts src/source-map-preservation.test.ts
env -u npm_config_manage_package_manager_versions pnpm --filter @fluojs/vite exec vitest run -c vitest.config.ts --maxWorkers=1 src/vite8-rolldown.test.ts src/declaration-boundary.test.ts
```

빌드와 [실행기](../../tooling/governance/vite-oxc-preload/run.mjs)는 `0`으로 종료했다. 실행기는 `.omo` 아래 별도 임시 디렉터리에 각 조합과 Vitest를 npm으로 직접 설치하고 로컬 빌드 패키지를 연결한다. HEAD, 실제 경로, 자식 프로세스 결과를 출력하고 `finally`에서 임시 설치를 정리한다. 레지스트리 또는 캐시가 필요하며 npm 전이 의존성 버전은 고정하지 않는다. [검증 코드](../../tooling/governance/vite-oxc-preload/probe.mjs)는 8개 실험군에서 [Node 평가 40회](../../tooling/governance/vite-oxc-preload/evaluate.mjs)를 포함해 성공 19회, 구문 실패 15회, 예상한 metadata 실패 6회를 구분한다. 예상과 다르면 실행기가 실패한다.

표의 각 행은 두 번째 명령의 출력에서 `head`와 Vite/Rolldown 버전 및 모드가 적힌 줄로 찾는다. 8개 실험군 모두 `.omo/preload-<vite>-<suffix>/node_modules/` 아래의 실제 경로를 출력하고 `probe exit 0`으로 끝났다. import가 없는 `bare` 항목에서 `normal`과 `emitted`를 비교하고, `evaluate.mjs`에서 `built.mjs`를 실행한 Node 종료 코드를 확인한다. `dev`는 두 훅의 결과를, `normal:test`와 `node_modules/vitest/vitest.mjs`는 각각 Vitest 훅과 종료 코드를 보여 준다. 자식 프로세스의 종료 코드 `1`이 표의 예상과 일치하면 실행기 실패가 아니다.

세 번째 명령은 `0`으로 종료했다(65건 통과). **별도 fixture 비교:** 마지막 명령만 기준 커밋 `9d76730a1e68322588e9b562fd282291c5913041`과 실행기를 추가한 커밋 `6cf1566816c51907435ea4958597fbc79d34a89f`에서 기존 Vite 테스트를 비교한다. 두 커밋 모두 `0`으로 종료했다(5건 모두 통과).

설치 실패를 재현하려면 마지막 명령의 `env -u npm_config_manage_package_manager_versions`를 `env npm_config_manage_package_manager_versions=false`로 바꾼다. 이렇게 하면 fixture가 지정한 pnpm 버전으로 전환되지 않는다. 두 커밋 모두 pnpm 12가 고정된 overrides를 거부해 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`로 종료했다(종료 코드 `1`, 선언 테스트 2건 통과, 통합 테스트 3건 건너뜀). 이 실패는 Oxc 변환이 아니라 강제한 환경 설정에 따라 발생했다.

## 한계

[실험 전용 어댑터](../../tooling/governance/vite-oxc-preload/plugins.mjs)는 `.ts`, JSX를 포함한 `.tsx`, `.mts`, `.cts`, query/hash 제거, 앱과 test/spec 선택, 선언 파일과 `node_modules` 제외, 맵 정책과 매핑 및 원본 내용을 확인한다. 이는 훅 수준의 검증이며 모든 확장자의 런타임 동등성을 뜻하지 않는다. `.cts`에서 Babel은 `require`를, 어댑터는 ESM import를 출력한다. 브라우저 실행, HMR, 전체 스타터, 맵의 정확한 위치, 다른 Node 버전은 검증하지 않았다.

Vite 6.2와 7(둘 다 미실행), 8 모두 [기존 Babel 경로](../../packages/vite/src/decorators-plugin.ts)를 유지한다. 두 조합만으로 최소 지원 버전을 정할 수 없다. 어댑터는 사용자 지정 `babelConfigFile`을 거부하므로 [경로·file URL·resolver 선택, 원인을 보존하는 설정 오류와 지연 로드 시 peer 누락 진단](../../packages/vite/docs/babel-configuration.ko.md)을 대체하지 못한다. 실제 프로젝트에서는 [Vitest setup preload](../contracts/testing-guide.ko.md)를 유지한다. 기본값 변경 전 비호환 경로를 해결하거나 해당 경로에 Babel을 유지하고 최신 `main`에서 다시 검증해야 한다.
