# 독립 Oxc 데코레이터 평가: 기본 변환은 Babel 유지

[English](./oxc-decorators.md)

[#4887](https://github.com/fluojs/fluo/issues/4887)의 [#4951](https://github.com/fluojs/fluo/issues/4951)에서 **명시적으로 preload한** 사례는 두 변환기의 결과가 같았다. 하지만 그대로 교체할 수는 없다. Oxc의 필드 출력물에는 Babel이 요구하지 않는 런타임 의존성이 필요하다. 두 독립 변환기 모두 Fluo preload를 넣어 주지 않는다. [툴체인 계약](./toolchain-contract-matrix.ko.md)은 유지한다.

## 재현

2027년 1월 1일 macOS arm64에서 `9d76730a1e68322588e9b562fd282291c5913041`의 프레임워크와 컴파일러 입력으로 [probe](../../tooling/governance/oxc-decorators/run.mjs)를 실행했다. 저장소 루트에서 frozen 설치를 마치고 다음 순서로 실행한다(실행 도구 Node `24.21.0`, pnpm `12.31.0`, npm `11.19.0`, TypeScript `6.0.2`).

```sh
pnpm --filter '@fluojs/testing...' --filter '@fluojs/validation...' build
node tooling/governance/oxc-decorators/run.mjs
pnpm exec vitest run --project tooling tooling/babel/babel8-baseline.test.ts --maxWorkers=1
```

세 명령 모두 종료 코드 `0`이었다(기준 테스트 5개). probe에 npm 레지스트리 접근과 `curl`, `tar`가 필요하다. 공식 Node 배포본을 `SHASUMS256.txt`와 대조하고, `.omo/oxc-*/consumer`에만 설치한 뒤 checkout 패키지를 연결한다. `.mts` 입력을 `.ts`로 복사하고 `view.tsx`와 함께 엄격한 `tsc --noEmit`으로 검사한다. HEAD, 버전, 경로, 해시, 관찰값과 자식 프로세스 종료 상태를 출력하고 임시 디렉터리를 제거한다. helper 부재 대조군을 위해 workspace 루트에 Oxc runtime을 호이스팅하지 않는다.

[측정 코드](../../tooling/governance/oxc-decorators/measure.mjs)는 `NODE_OPTIONS`와 `NODE_PATH`를 비우고 `node-v<version>-darwin-arm64/bin/node --enable-source-maps`로 매번 별도 프로세스에서 변환기를 실행한다. Node(`24.11.0`, `26.10.0`) × 대상(`es2022`, `node24`) 조합마다 Babel/Oxc의 preload 실행은 `0/0`, 미사용 대조군은 `0/0`으로 종료했다. `0`은 예상한 실패까지 관찰값이 맞았다는 뜻이다. **대조군은 전환 통과로 세지 않는다.**

- 기준: [workspace Babel 설정](../../tooling/babel/babel.config.cjs), core `8.0.6`, TypeScript preset `8.0.1` 다음 decorators `8.0.2`(`2023-11`). 대상별 preset이 없어 각 Oxc 대상에 동일한 기준을 실행한다.
- 후보: `oxc-transform@0.165.1`, ESM, `decorator: { legacy: false, lower: true }`, `jsx: 'preserve'`, `@oxc-project/runtime@0.165.1`. 동일한 실험 입력에만 변환기를 바꾸고 프레임워크 `dist`는 Babel 빌드를 유지한다.

## 결과가 같은 경로

- [Pack](./vite-plus-pack.ko.md)의 [FieldProbe](../../tooling/governance/oxc-decorators/field.mts): `seed!`, `init:seed → extra:seed! → next:seed!`, 활성 metadata 객체 자체의 `packProbe=label`.
- [클래스와 멤버](../../tooling/governance/oxc-decorators/members.mts): `class:Parent → class:Child → method → method → accessor:12` 순서였다. 상속 메서드는 `24`, setter 호출 후 `34`를 반환했다. 평가 전에 `@fluojs/core/metadata-preload`를 불러오면 `Parent`와 `Child`가 각자 `Symbol.metadata` 객체를 소유했다. 자식 객체의 프로토타입은 부모 객체였고 `Plain`은 자체 객체 없이 상속만 받았다. `Service`는 [WeakMap 식별자](../../packages/core/src/metadata/framework-service.ts) `{ id: '@fluojs/probe/Service', version: 1 }`와 별개로 자체 객체를 소유했다.
- [Validation](../../tooling/governance/oxc-decorators/validation.mts): 장식된 `name!: string`은 인스턴스 자체 필드가 됐다. preload를 쓰면 `Ada`는 `Input`으로 구체화됐고 이름 누락과 숫자는 `name`의 `REQUIRED`, `STRING` 오류로 거부됐다.
- [HTTP](../../tooling/governance/oxc-decorators/http.mts): `Test.createApp`에서 정확한 `@Inject` 토큰을 해석했다. 가상 `POST /probe/hello`는 `display_name`을 DTO에 바인딩하고 `201`과 `{ greeting: 'hi Ada', dto: true }`를 반환했다. `42`는 `400`, `GET`은 `404`였다. 리스너가 아닌 dispatch 측정이다.
- 두 소스맵 모두 TS 입력을 담았다. 장식된 메서드의 예외 첫 프레임은 `Child.fail`의 `members.ts:50:11`을 가리켰다. 두 도구 모두 `class Broken { @field name = ; }`을 `1:30`에서 거부했다(1부터 계산). Babel은 `BABEL_PARSE_ERROR`를 던지고 Oxc는 `errors` 항목을 반환했다. 오류 복구 출력은 실행하지 않는다.

## 대조군과 전환 보류 경로

1. preload 없이 HTTP **전에** `validation.mts`를 실행한다. 두 변환기 모두 `seed!`와 서비스 식별자를 남기지만 metadata 키는 [Core](../../packages/core/src/metadata/shared.ts)의 `Symbol.for('fluo.symbol.metadata')`가 아닌 `Symbol.for('Symbol.metadata')`였다. `Symbol.metadata`가 없고 Core가 자체·상속 metadata를 읽지 못해 이름 누락과 숫자가 그대로 통과했다. 이후 [HTTP import](../../packages/http/src/decorators.ts)가 심볼을 설치해 대조군도 뒤의 HTTP 검사를 통과했다. 앞서 평가한 DTO를 복구하거나 자동 주입을 증명한 것은 아니다.
2. 격리 소비자의 상위 디렉터리에서 생성된 `field.ts.mjs`를 import한다. Babel의 인라인 helper는 동작했고 Oxc는 `@oxc-project/runtime`을 찾지 못해 `ERR_MODULE_NOT_FOUND`가 발생했다. 전체 Oxc 입력이 `decorateElement`, `runInitializers` 등 helper 8개를 import했다. 번들 없는 소비자를 전환하기 전에 helper 제공 방법을 결정해야 한다.
3. [데코레이터가 있는 TSX](../../tooling/governance/oxc-decorators/view.tsx)만으로 파서 차이를 재현할 수 있다. 기본 Babel은 `17:19`에서 JSX를 거부했고(1부터 계산) Oxc는 보존했다. [Vite 플러그인](../../packages/vite/src/decorators-plugin.ts)처럼 JSX 문법을 켜되 preload 플러그인을 **제외하면** Babel도 JSX를 보존했다. 같은 TypeScript JSX 후처리(`h`)로 두 출력 모두 `label:ADA`를 반환했다. 브라우저나 Vite 빌드 검사는 아니다.

자동 주입, Vite+, 패키징한 소비자는 검증하지 않았다. 상위 이슈에서 helper와 preload 재현 결과를 함께 판단하고 선행 조건을 해결한 뒤 최신 `main`에서 다시 검증한다.
