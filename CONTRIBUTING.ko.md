# fluo 기여 가이드

<p align="center">
  <a href="./CONTRIBUTING.md">English</a>
  &nbsp;&middot;&nbsp;
  <a href="./CONTRIBUTING.ko.md">한국어</a>
</p>

fluo는 표준 TypeScript 데코레이터와 명시적인 계약 규율을 기반으로 구축되었습니다. 이 가이드는 환경 설정, 변경 사항 검증, 그리고 관리자 워크플로우를 설명합니다.

## 로컬 개발 환경 설정

fluo는 `pnpm`으로 관리되는 모노레포 구조를 사용합니다.

1. **사전 요구 사항**: Node.js `^24.11.0 || ^26.0.0`과 pnpm 12 안정 버전을 사용하세요. 저장소 루트에서 `nvm use`를 실행하거나 버전 관리자로 `26.10.0`을 선택한 뒤 설치 전에 `node --version`으로 확인하세요. `.nvmrc`는 개발 버전을 선택하고 `engines.node`는 지원 범위를 표시합니다. 기본 CI와 릴리스 런타임은 바뀌지 않습니다.
2. **의존성 설치**:
   ```sh
   pnpm install
   ```
3. **모든 패키지 빌드**:
   ```sh
   pnpm build
   ```
4. **모노레포 전체 테스트 실행**:
   ```sh
   pnpm test
   ```

의존성을 설치하거나 lockfile을 갱신할 때는 [package.json](./package.json)의 `packageManager`에 지정된 버전을 사용하세요. 로컬 부분 검증은 이전 마이너 버전을 포함해 안정 버전 `12.x`를 모두 허용합니다. CI, 릴리스 빌드, 리드의 `pnpm test:node` 실행에는 pnpm `12.31.0`과 [환경 lock](./tooling/ci/environment.lock.json)에서 선택한 Node 버전이 필요합니다.

런처를 안전하게 확인할 수 없는 경우는 버전 불일치와 다릅니다. 사전 점검과 실제 명령에 동일한 직접 설치본이나 신뢰한 `dev exec` 환경을 사용하세요. 자동 전환 없이 이미 설치된 pnpm 12를 쓰려면 두 단계 모두 같은 셸에서 `export npm_config_manage_package_manager_versions=false`를 적용하세요. 점검에만 적용하지 마세요.

## 푸시 전 검증

CI 실행 코드·설정, manifest, lockfile을 포함한 모든 승인된 변경은
변경 동작에 맞는 집중 검사(필요한 typecheck와 실제 사용 경로 검사 포함)를
실행하고 결과를 보존한 뒤, 선택된 exact-head 리뷰를 마치고 PR을 생성하거나 업데이트합니다.
병합 전에는 최종 PR head의 canonical GitHub CI 계획이 통과해야 합니다.

PR 검증은 네 가지 dependency section에서 변경 workspace owner와 전이 reverse
dependents를 선택합니다. Clean build에는 선행 타입 선언과 명시적인 native, starter,
browser, packed consumer companion이 포함됩니다. 일반 문서만 바뀌면 runtime suite
없이 문서·governance 검증을 실행합니다. 패키지 내부 Markdown 변경도 해당 패키지 검증을
유지하면서 `pnpm verify:docs`를 선택합니다. Changeset만 바뀌면 release metadata로 처리합니다.
영문 전용 웹사이트는 [fluo-docs](https://github.com/fluojs/fluo-docs)에서 별도로 빌드하고 검증합니다.
Owner가 불명확하거나 dependency graph 또는
공통 검증 설정이 바뀌면 full profile을 실행합니다. `--full`, `CI_FORCE_FULL_VERIFY=1`,
`ci:full-verify` PR label로 전체 검증을 요청할 수 있으며 선택은 plan에 고정됩니다.
Extended 검증은 항상 전체 suite를 실행합니다. `Verify` 집계는 선택된 모든 결과와
artifact를 요구하며, 선택되지 않은 workflow group에 대해서만 skip을 허용합니다.

Test catalog는 검증 대상 checkout에서 Vitest와 공유하는 include/exclude로 읽습니다.
현재 apps에는 일치하는 Vitest suite가 없으므로 apps test command와 capability만
`no-suite` 사유로 명시적으로 제외합니다. 루트 문서 governance와 나머지 full plan 검증은
유지하며, 실제 apps 테스트가 생기면 자동으로 포함합니다.
선택된 command의 테스트가 0개이면 실패합니다. 마지막 테스트 삭제나 owner 밖 또는
test pattern 밖으로의 rename으로 coverage가 사라진 경우는 원래 없는 suite가 아니며
`coverage-loss` 거부 또는 실제 runner의 zero-match 실패로 차단합니다.
제외는 PASS가 아니고 frozen plan에 기록되며 required `Verify`는 문서 전용 계획과
비선택 matrix group이 있어도 실행됩니다.

전체 canonical 로컬 검증은 자동 게시 조건이 아니며 전체 로컬 receipt나 waiver는
필수가 아닙니다. Receipt 재검증 실패를 포함한 현 head의 적용 가능한 로컬 실패는
계속 fix-back이 필요합니다. 생략한 전체 로컬 CI는 미실행으로 보고하고 통과로
기록하거나 receipt를 만들지 않습니다. 전체 로컬 재현·진단이 명시적으로 요청된
경우에만 선택된 리뷰 후 clean worktree에서 실행합니다.

```sh
pnpm verify:local --base-ref <approved-base-sha>
```

이 명령은 고정된 Linux/arm64 container에서 공통 PR task profile을 실행하고
exact-head receipt를 기록합니다. Docker는 arm64 실행, Linux volume, host-network
Docker fixture를 지원해야 합니다. Apple Silicon과 GitHub `ubuntu-24.04-arm`은 native로 실행합니다.
`--plan`으로 계획을 확인하고 `--profile extended`로 보조 버전의 전체 검증을 실행합니다.
환경을 사용할 수 없으면 native 실행으로 대체하지 않고 실패합니다.
`pnpm verify`는 host-native baseline이며 canonical parity receipt가 아닙니다.
개별 개발 검증도 실행할 수 있습니다.

```sh
pnpm build
pnpm typecheck
pnpm format:check  # 파일을 수정하지 않고 포맷 검사
pnpm lint          # 포맷 검사, Oxlint, 공개 API TSDoc 검증
pnpm test
```

고정된 Oxfmt 스타일을 적용하려면 `pnpm format`을 실행하세요.
`pnpm verify`와 전체 CI 계획은 `pnpm lint`를 통해 포맷을 검사하고,
부분·문서 전용 CI 계획은 `pnpm format:check`를 직접 실행합니다. 모두 같은
저장소 포맷 범위를 사용하며, 포맷이 다르면 파일을 수정하지 않고 실패합니다.
Extended CI에서는 보조 런타임이 Oxlint와 공개 API TSDoc 검증을 직접 실행하므로
포맷 검사는 기본 런타임에서만 실행됩니다.
대상은 `packages/`, `integration-apps/`, `tooling/{babel,benchmarks,ci,docs,governance,testing}/`의
JS/TS(선언 파일과 JSX/TSX 포함), CSS, `package.json`과 `tooling/scripts/`의 공통 빌드 스크립트 3개,
루트 `package.json` 및 [`.oxfmtrc.json`](./.oxfmtrc.json)입니다.
생성 파일, 빌드 산출물, lockfile, 템플릿, 보호된 원문과 외부 fixture는 포맷하지 않습니다.

위의 독립 도구를 계속 사용합니다. [Vite+ 결정 기록](./docs/reference/vite-plus-evaluation.ko.md)에서
`vp lint`, `vp fmt`, `vp test`를 기존 검사 대신 사용하지 않는 이유를 확인할 수 있습니다.

전체·부분 린트는 [`.oxlintrc.json`](./.oxlintrc.json)을 공유합니다.
`packages/*/src/**/*.ts`, `integration-apps/react-vite-ssr/tests/**/*.ts`,
`tooling/**/*.{ts,mjs}`를 검사합니다. NestJS 벤치마크 소스, React 테스트의
typegen 생성 파일, `issue3941`에 보관된 TypeScript 증거는 계속 제외합니다.
디렉터리 검사에는 Git ignore 규칙도 적용됩니다. 부분 린트는 일치하는 파일이
없으면 성공하지만, 검사 대상 파일에 오류가 있으면 실패합니다.

Oxlint의 기본 규칙 그룹과 기존 Biome 권장 규칙 그룹은 다릅니다. 대응하는
규칙만 명시적으로 켰고, 미사용 코드와 타입 전용 import는 경고로 유지했으며,
기존에 명시적으로 비활성화한 제약은 추가하지 않았습니다. 동작이 정확히
일치하지 않는 규칙은 다음처럼 보완합니다.

- 이미 린트 대상인 React 프로젝트 파일에서 Hook 호출 순서와 의존성 위반을
  오류로 처리합니다. Oxlint는 이름으로 Hook을 식별하므로 GraphQL transport의
  `useServer` 같은 비 React 코드에는 이 규칙을 적용하지 않습니다.
- `no-inner-declarations` 대응 규칙은 ES module의 유효한 블록 스코프 함수도
  거부했습니다. `no-var`는 이런 함수를 허용하면서 블록 밖으로 새는 변수를
  방지하며, 최상위 `var`도 금지합니다.
- 선언 순서, 중복 매개변수, 명시적 `void` 반환 타입은 기존 TypeScript 검사를
  유지합니다. 콜백 반환값을 의도적으로 버리는 경우처럼 컴파일러가 허용하는
  코드는 리뷰에서 확인합니다.
- 대응 규칙이 잡지 못하는 타입 전용 export, optional chaining 제안, 불필요한
  `"use strict"`, 의심스러운 생성자 시그니처, prototype 내장 메서드 직접 호출은
  리뷰에서 확인합니다. 리터럴 키와 템플릿 문자열 같은 Biome 정보 수준
  스타일 진단은 경고로 높이지 않았습니다. CSS, GraphQL, Biome 설정 진단은
  현재 소스 검사 대상에 해당하지 않습니다.

Receipt는 clean source identity, profile, environment lock, 실측 runtime/browser
버전, task 결과와 evidence hash를 묶습니다. 이전 host-native receipt는 이 profile에
사용할 수 없습니다. Full primary Node 24는 package 4 shard, tooling 2 shard,
browser/native/docs/packed 검증을 유지하고, 24.11.0과 Node 26은 독립 build,
모든 package test와 starter smoke를 유지합니다. Affected PR은 관련 독립 compatibility
build/test와 runtime companion을 유지합니다. 별도 runtime-only 작업은 정확히 24.11.0에서 실행합니다.
보조 버전 전체 검증은 publish 전 정확한 release source에도 필수입니다.
GitHub 권한, artifact 전달, queueing, 외부 장애는 여전히 원격 증거가 필요합니다.

## 공개 API 문서화

`packages/*/src` 하위의 공개 API(public exports) 변경 시 저장소 전체의 TSDoc 최소 기준을 따라야 합니다.

- 변경된 모든 내보내기 심볼에 소스 레벨의 요약(summary)을 추가하세요.
- 내보낸 각 함수의 명명된 매개변수에 대해 `@param`을 추가하세요.
- `void`가 아닌 반환 타입을 가진 함수에 대해 `@returns`를 추가하세요.
- 호출자가 알 수 있는 동작, 진입점 사용법, 또는 생명주기 유의사항을 명확히 해야 할 경우 `@throws`, `@example`, `@remarks`를 사용하세요.
- README 예제는 시나리오 중심으로 유지하고, 소스의 `@example` 블록은 짧고 호버(hover) 시 읽기 편하게 유지하세요.

새로운 스타일을 고안하기 전에 다음의 저장소 내 참조 사례를 확인하세요.

- `packages/graphql/src/dataloader/dataloader.ts`
- `packages/cache-manager/src/decorators.ts`
- `packages/di/src/container.ts`
- [docs/contracts/public-export-tsdoc-baseline.ko.md](docs/contracts/public-export-tsdoc-baseline.ko.md)

`pnpm lint`에는 이제 `pnpm verify:public-export-tsdoc`이 포함되어 있어, PR 시점에 변경된 패키지 소스 파일에 대해서만 강제 적용됩니다.
밀린 TSDoc 누락분을 전수 조사해야 할 때는 `pnpm verify:public-export-tsdoc:baseline`을 사용하세요.

릴리스 준비 상태 검증은 이제 기본적으로 읽기 전용입니다.

- `pnpm verify:release-readiness`는 작업 트리를 더럽히지 않고 릴리스 게이트를 검증합니다.
- `pnpm generate:release-readiness-drafts`는 관리자가 쓰기 가능한 결과물이 필요할 때 `CHANGELOG.md` 초안 내용과 릴리스 준비 요약 아티팩트를 명시적으로 갱신합니다.

Changeset은 PR이 공개 `@fluojs/*` 패키지의 public behavior, API surface, package contents, release metadata에 영향을 줄 때 필요합니다. Docs-only 수정, test-only coverage, 배포 동작을 바꾸지 않는 examples, 소비자에게 보이는 영향이 없는 내부 refactor에는 보통 필요하지 않습니다. 애매하다면 PR에 release impact를 설명하면 maintainer가 적절한 semver intent를 고르는 데 도움을 줄 수 있습니다.

## 관리자 워크플로우

### 감독 하의 릴리스 오케스트레이션 (Supervised Release Orchestration)

fluo는 릴리스를 위해 `supervised-auto` 정책을 사용합니다.

1. **자동화**: 기여자는 릴리스 의도를 `.changeset/*.md`에 기록합니다. `main`에서는 `.github/workflows/release.yml`이 Version Packages PR을 생성하거나 갱신하고, 해당 PR이 merge된 뒤 변경된 공개 패키지를 npm trusted publishing/provenance와 함께 CI에서 배포합니다.
2. **감독**: 관리자는 Version Packages PR의 생성된 package changelog, package version bump, release-readiness 증거를 merge 전에 검토합니다. 중앙 감독자(supervisor)는 최종 검토와 정리 경계를 처리합니다.
3. **일관성**: 패키지에 수동으로 태그를 지정하거나 배포하지 마세요. 릴리스에 deprecated single-package workflow를 사용하지 마세요. 동작 계약과 릴리스 아티팩트의 무결성을 유지하기 위해 항상 정식 CI 전용 Changesets 흐름을 사용하세요.

### CLI 샌드박스 검증

`@fluojs/cli`나 코어 런타임 패키지를 수정할 때는 샌드박스 스크립트를 사용하여 엔드투엔드 동작을 확인하세요.

`packages/cli/` 내부:
- `pnpm sandbox:create`: 임시 디렉터리에 새로운 스타터 앱을 생성합니다.
- `pnpm sandbox:matrix`: 기본 앱, TCP 마이크로서비스, 혼합 스타터 기준선에 대해 대표적인 생성 프로젝트 스모크 테스트 수트를 실행합니다.
- `pnpm sandbox:verify`: 샌드박스 앱 내부에서 `build`, `typecheck`, `test`를 실행합니다.
- `pnpm sandbox:test`: 샌드박스 앱에 대해 통합 테스트를 실행합니다.
- `pnpm sandbox:clean`: 샌드박스 디렉터리를 제거합니다.

### 예제 검증

[독립 예제](https://github.com/fluojs/fluo-examples/blob/main/README.ko.md)는 배포 패키지를 사용합니다. `integration-apps/`의 회귀 테스트 앱들은 워크스페이스의 최우선 구성원이자 검증 대상입니다. 이들은 모노레포 의존성 그래프, TypeScript 타입 체크, 그리고 Vitest 테스트 실행에 참여합니다.

패키지를 빌드한 뒤 Vitest나 examples compiler를 직접 실행하기 전에
`pnpm prepare:react-typegen`을 실행하세요. 누락된 React 예제 artifact
`integration-apps/react-vite-ssr/src/generated/react-pages.ts`와
`integration-apps/react-vite-ssr/tests/typegen-fixture/generated/react-pages.ts`를 생성하며
두 파일은 Git에서 무시합니다. 기존 artifact는 덮어쓰지 않고 검사하므로 stale,
malformed, unsupported 출력은 계속 실패합니다. Compiler 입력을 변경한 뒤에는
예제의 `typegen`과 `typegen:fixture` script를 명시적으로 실행해 둘 다 재생성하고
`typegen:check`를 실행하세요. Root `typecheck`, 일반 테스트와 예제 script는
소비 전에 준비하며 CI consumer job도 package build/restore 후 준비합니다.
Build archive에는 package dist만 전달하고 이 artifact들은 포함하지 않습니다.

- **타입 체크**: `pnpm typecheck`에는 `tsc -p integration-apps/tsconfig.json --noEmit`이 포함됩니다. 예제들은 경로 매핑된 워크스페이스 패키지를 공유하므로, 에디터와 CI에서 예제 코드의 타입 오류를 포착할 수 있습니다.
- **테스트**: `pnpm test`는 `vitest run`을 실행하며, 여기에는 `vitest.config.ts`에 정의된 `examples` 프로젝트가 포함됩니다. 각 예제는 `src/app.test.ts`에 테스트를 가지고 있습니다.
- **의존성**: 각 예제는 `@fluojs/*` 패키지에 대해 `workspace:*` 의존성을 가진 `package.json`을 가집니다. 예제 의존성을 추가하거나 변경한 후에는 `pnpm install`을 실행하세요.

코어 패키지를 수정할 때는 예제가 여전히 통과하는지 확인하세요.

```sh
pnpm prepare:react-typegen
pnpm vitest run integration-apps/
pnpm typecheck
```

### 워크트리(worktree) 사용

멀티태스킹이나 이슈 격리 처리를 위해 `git worktree` 사용을 권장합니다.
- 표준 워크트리 경로는 `.worktrees/`입니다.
- `git worktree add -b issue-123 .worktrees/issue-123 origin/main`

## 동작 계약 (Behavioral Contracts)

fluo는 엄격한 동작 계약을 유지합니다. PR을 열기 전에 다음 사항을 확인하세요.

1. 영향을 받는 패키지의 `README.md`를 읽었는지 확인.
2. [docs/contracts/behavioral-contract-policy.ko.md](docs/contracts/behavioral-contract-policy.ko.md)를 확인했는지 확인.
3. 런타임 동작이나 API 표면이 변경된 경우 문서를 업데이트했는지 확인.
4. 계약에 영향을 주는 변경 사항에 대해 회귀 테스트(regression tests)를 추가했는지 확인.

## 이슈 접수

한 이슈에는 독립적으로 확인할 수 있는 변경 하나를 적으세요. **Problem**(현재 문제와 근거), **Expected change**(원하는 결과), **Preserve**(유지할 동작이나 범위 밖의 일), **Verification**(결과를 확인할 예시)을 알려 주세요. 내부 파일명이나 명령을 몰라도 됩니다. 이슈가 곧 작업 기준입니다. 기존 이슈도 내용이 충분하면 다시 작성하지 않습니다.

- 프레임워크나 CLI에서 재현 가능한 오류는 **Bug Report**를 사용하세요.
- 개발자 경험 개선이나 리팩토링 제안은 **DX/Maintainability Request**를 사용하세요.
- 논의가 필요한 문제라면 PR 전에 이슈를 여는 것을 권장하지만, 범위가 명확한 수정, 문서 업데이트, 작은 개선에는 이슈가 필수는 아닙니다.
- Codex나 Claude 같은 도구를 활용한 AI-assisted contribution도 환영합니다. 변경의 배경이 되는 이슈, discussion, 또는 짧은 문제 설명을 PR에 연결해 원래 컨텍스트를 유지해 주세요.
- 큰 기능 제안은 구현이 깊어지기 전에 이슈나 discussion을 열어 API 형태, behavioral contract, release impact를 maintainer와 먼저 맞추세요.

## PR 프로세스

- 모든 PR은 `main` 브랜치를 대상으로 해야 합니다.
- `.github/PULL_REQUEST_TEMPLATE.md`의 구조를 따르세요.
- 관련 이슈나 discussion이 있으면 연결하세요. 이슈가 없다면 PR 설명에 문제와 의도한 결과를 요약하세요.
- 영향받은 공개 패키지마다 새 `.changeset/*.md`에 버전 변경을 선언하세요. [내부 전용 변경](./docs/contracts/release-governance.ko.md#release-metadata-contract)은 생략하거나 `pnpm changeset --empty`를 사용하세요. 검사를 통과하려고 무관한 패키지 버전을 올리지 마세요.
- 푸시 전에 변경에 필요한 집중 검사와 선택된 리뷰를 완료하세요.
  전체 로컬 재현·진단이 명시적으로 요청된 경우에만 리뷰 후 `pnpm verify:local`을
  실행하고 인증된 exact-head receipt 또는 실패 근거를 첨부하세요.
  병합 전 전체 GitHub CI, mergeability, 병합 권한은 계속 필수입니다.
