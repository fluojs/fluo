# Vite+ 검토: 기존 독립 검사 도구 유지

<p><a href="./vite-plus-evaluation.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

## 결정

저장소 스크립트와 전체·부분 CI 계획에서 `oxlint`, `oxfmt`, `vitest`를 유지합니다. `vite-plus`를 workspace에 추가하지 않으며, CLI starter, 공개 peer, 릴리스 게이트도 전환하지 않습니다. 이는 #4799의 저장소 도구 결정이며 [공개 Vite 및 Vitest 계약](./toolchain-contract-matrix.ko.md)은 바뀌지 않습니다. pnpm, `node --test`, 공개 export의 TSDoc, typegen, `tsc`에도 영향이 없습니다.

2026년 12월 30일에 Linux x64, Node `24.21.0`, pnpm `10.4.1` 환경에서 `ab0cd357b6c8b6e31932ac2a6839c77e4dbabdf1`을 기준으로 비교했습니다. 고정된 workspace를 후보별로 복사하고 정확한 Vite+ 버전을 독립적으로 설치했습니다. Workspace에서 해석된 버전은 Vite `8.2.4`, Vitest `4.1.12`, Oxlint `1.100.0`, Oxfmt `0.45.0`입니다. 버전 출력, 실행 파일 trace, package manifest를 대조해 각 명령이 실제 사용한 엔진과 Vite+가 번들한 엔진을 구분했습니다.

| Vite+ | 후보 패키지 | 전환을 막는 차이 |
| --- | --- | --- |
| `1.12.0` | Vite alias `@voidzero-dev/vite-plus-core@8.4.5000`, Vitest `5.1.2`, Oxlint `1.99.0`, Oxfmt `0.84.0` | 기존 Oxfmt 설정을 명시적으로 적용해도 기준선 파일 10개가 포맷 검사에서 실패합니다. 범위를 좁힌 Vitest 실행은 4개 테스트를 통과했지만 CI의 실제 선택 검사를 통과하지 못했습니다. 예를 들어 독립 collector의 `901944109_0_0`은 실행 report에서 `-175939065_0_0`입니다. 패키징한 Email 테스트도 assertion은 통과했지만 선택 검사는 실패했습니다. |
| `0.3.3` | Vite alias `@voidzero-dev/vite-plus-core@0.3.3`, Vitest `4.1.11`, Oxlint `1.83.0`, Oxfmt `0.68.0` | Workspace의 `vp lint`와 설정을 명시한 `vp fmt`는 기존 독립 도구를 호출합니다. 이 경로의 결과가 일치해도 번들의 동등성은 입증되지 않습니다. 번들 formatter는 기준선 파일 7개를 다르게 판정했습니다. 기본 `vp fmt`는 TypeScript 소스가 참조하는 `packages/vite/src/decorators-plugin.js`를 해석하지 못해 `vite.config.ts`를 읽지 못했습니다. 범위를 좁힌 Vitest 선택 검사는 통과했지만, 독립 prefix에서 전체 사례를 수집할 때 `happy-dom`을 해석하지 못했습니다. CLI는 완전한 목록 없이 `0`으로 종료했습니다. |
| `0.1.19` | `@voidzero-dev/vite-plus-core@0.1.19`, `@voidzero-dev/vite-plus-test@0.1.19`, Oxlint `1.60.0`, Oxfmt `0.45.0` | 번들 linter는 `jsx-a11y/interactive-supports-focus` 등 기존 설정 규칙을 거부합니다. 설정을 명시한 번들 Oxfmt에서는 검사한 기준선과 fixture 바이트가 일치했지만, workspace wrapper는 독립 실행 파일을 호출하고 기본 Vite+ 설정 로딩은 `0.3.3`과 같은 이유로 실패했습니다. 테스트 fork는 CI preload가 인식하는 `vitest.mjs`가 아닌 `dist/cli.js`로 실행되어 인증되는 선택 report를 남기지 않습니다. 독립 prefix의 전체 수집에서도 같은 `happy-dom` 오류가 발생했고, 완전한 목록 없이 `0`으로 종료했습니다. |

기존 설정과 추적 파일 범위를 명시해 포맷을 검사하고, 격리된 TypeScript, CSS, `package.json` fixture를 실제로 포맷한 바이트와 제외 대상 생성 파일을 비교했습니다. `1.12.0`의 기본 포맷 경로는 그 제외 대상 파일을 수정했습니다. 추적 파일 2,075개를 린트했을 때 번들 Oxlint `1.99.0`은 기준선 경고 59개의 규칙, 심각도, 위치와 일치했습니다. 번들 `1.83.0`은 51개를 보고했고 `eslint(no-unused-private-class-members)` 경고 8개를 놓쳤습니다. 의도적으로 넣은 `debugger`, `==` 진단과 실패하는 Vitest assertion은 음성 대조군으로 사용했습니다. 단일 fixture가 같거나 독립 도구를 설치해 둔 채 Vite+가 그 도구에 위임하도록 하는 것만으로는 동등성이 입증되지 않습니다.

고정된 planner와 receipt 검증기는 독립 `vitest run`과 기존 소유 스크립트를 인식합니다. Preload는 `[file, id, fullName]` tuple 목록을 독립적으로 수집하고 기록하며, `checkVitestSelection`은 실행된 사례와 정확히 일치할 것을 요구합니다. 명령 이름만 바꿔서는 이 계약을 이관할 수 없습니다. 테스트 요약이 성공하고 이름과 건수가 같아도 충분하지 않습니다. 모든 runner는 실패 assertion과 일치하는 파일이 없는 필터를 종료 코드 `1`로 전달했습니다. 모두 실제 `packages`의 global setup을 실행하고 [패키징한 Email 소비자 테스트](../../packages/email/src/node/packed-consumer-typecheck.test.ts) 2개를 통과했지만, 독립 Vitest와 `0.3.3`만 선택 검사도 통과했습니다. 이 실험은 릴리스 게이트를 대체하거나 Vite+로 전체 suite를 실행하지 않았습니다.

네 runner 모두 `packages` 678개, `examples` 16개, `tooling` 197개, `apps` 0개로 같은 workspace 파일 891개를 나열했습니다. 각 복사본에서 정확한 Git `HEAD`를 사용했을 때 전체 사례 목록은 독립 Vitest가 13,951개, `1.12.0`이 8,694개였습니다. Email 범위에서는 모든 runner가 파일 8개를 나열했습니다. 사례는 독립 Vitest, `0.3.3`, `0.1.19`에서 105개, `1.12.0`에서 90개였으며, `1.12.0` 목록에는 일부 매개변수화된 사례가 펼쳐지지 않은 템플릿으로 표시됐습니다. `packages`에 `--filesOnly --shard`를 적용하면 `1.12.0`은 170/170/169/169개를 나열했지만 독립 Vitest와 나머지 후보는 각 shard에 678개를 그대로 나열했습니다. 이는 목록 명령의 차이이며 실제 실행에서 해당 사례가 누락된다는 증거는 아닙니다. 필터를 적용해 실제로 실행한 `tooling`의 `1/2`, `2/2` shard는 각각 1개와 3개 사례를 선택했고, 실행 report는 독립 목록과 대조했습니다.

폐기 가능한 별도 복사본에 각 후보를 비공개 루트 dev dependency로 추가해 실제 pnpm lockfile을 해석한 결과, [현행 Changesets 의존성 분류기](../../tooling/release/changeset-lockfile.mjs)는 `package.json`과 `pnpm-lock.yaml`을 모두 미분류로 남겼습니다. `1.12.0`과 `0.3.3` lockfile에는 각각 공개 소유 패키지 46개도 산출됐습니다. 이는 해당 의존성 그래프에 대한 분류기 결과이며, 각 패키지에 릴리스할 소비자 변경이 있다는 증거가 아닙니다. 관련 없는 Changeset을 추가하거나 Vite+를 분류에서 면제하지 않습니다.

## 재현

위 checkout에서 고정 설치, 패키지 빌드 산출물, 준비된 React typegen을 포함해 후보별로 폐기 가능한 복사본을 만듭니다. 일부 테스트 모듈은 사례를 등록할 때 Git `HEAD`를 읽으므로 동적 수집에 사용하는 복사본에는 정확한 `HEAD`를 유지합니다. [기여자 설정](../../CONTRIBUTING.ko.md#로컬-개발-환경-설정)을 따라 각 복사본의 별도 prefix에 Vite+를 설치합니다. 다음 명령은 한 번에 하나의 복사본에서 실행합니다.

```sh
version=1.12.0                  # repeat with 0.3.3 and 0.1.19
prefix="$PWD/.vp-candidate"
mkdir -p "$prefix"
npm install --prefix "$prefix" --no-audit --no-fund --save-exact "vite-plus@$version"
vp="$prefix/node_modules/.bin/vp"
pnpm exec vitest --version
strace -f -e execve "$vp" lint --version
strace -f -e execve "$vp" fmt --version
(cd "$prefix" && "$vp" lint --version && "$vp" fmt --version)
strace -f -e execve "$vp" test list --filesOnly --project tooling
```

Workspace에서 해석된 실행 파일과 prefix 아래 설치된 manifest를 모두 확인합니다. 이 버전에서 `vp test --version`은 테스트 실행을 시작할 수 있으므로 실행 파일을 추적하는 `list`를 대신 사용합니다. 중단한 버전 프로브나 디렉터리 검사에서 파일 0개가 선택된 lint 결과는 비교 증거로 세지 않습니다.

두 경로에는 같은 격리 입력을 사용합니다.

- 같은 인수로 `pnpm exec oxlint -c .oxlintrc.json -f json <tracked-files>`와 `"$vp" lint`를 실행합니다. 검사 대상인 `tooling/ci/*.ts` fixture에 `debugger`와 `==`를 넣어 규칙, 심각도, 위치를 비교합니다. Workspace dispatch를 거치지 않는 번들 linter는 `"$prefix/node_modules/.bin/oxlint"`로 확인합니다.
- 준비된 workspace에서 `pnpm format:check`를 실행합니다. [`format.mjs`](../../tooling/ci/format.mjs)가 선택한 추적 파일을 `"$vp" fmt --check --config .oxfmtrc.json --no-error-on-unmatched-pattern -- <tracked-files>`와 prefix의 `oxfmt`에 넘깁니다. 필요한 경우 파일을 나누어 실행합니다. 격리된 복사본에서만 `--write`로 반복하고 실제 바이트 및 제외 파일을 대조한 뒤 다시 `--check`합니다. `"$vp" fmt --check <files>`는 기본 설정 차이를 확인하기 위해 별도로 실행합니다.
- `pnpm exec vitest list --filesOnly --json`과 `"$vp" test list --filesOnly --json`을 비교합니다. `--project`, `--shard=1/4`부터 `--shard=4/4`까지, `packages/email/` 필터를 각각 적용한 경우와 적용하지 않은 경우를 비교합니다. 실행하지 않고 사례를 수집하려면 `--filesOnly`를 뺍니다. 전체·부분 계획은 [`buildVerificationPlan`](../../tooling/ci/local-verification.mjs)에 `vite.config.ts`와 `packages/email/src/node/node.ts`를 각각 변경 경로로 넣어 확인합니다.
- 각 runner에서 `run --project tooling --maxWorkers=1`로 `tooling/governance/vite-compatibility-contract.test.ts`와 `tooling/ci/vitest-project-boundaries.test.ts`를 실행합니다. 같은 필터에 `--shard=1/2`, `--shard=2/2`도 적용합니다. `NODE_OPTIONS=--import=<absolute>/tooling/ci/verification-reporter.mjs`를 설정하고 `FLUO_TEST_OBSERVER`에 `directory`, `root`, `vitestFiles: { workspace: [...] }`, shard를 선택했다면 `shard`를 담은 JSON을 전달합니다. 생성된 JSON report를 [`verification-origin.mjs`](../../tooling/ci/verification-origin.mjs)의 `checkVitestSelection`에 전달합니다. 의도적으로 실패하는 assertion, 일치하는 파일이 없는 필터, `run --project packages --maxWorkers=1 packages/email/src/node/packed-consumer-typecheck.test.ts`로 반복합니다. Report가 없으면 성공이 아닙니다.
- 별도 소스 복사본의 루트 `devDependencies`에 정확한 후보를 추가하고 `pnpm install --lockfile-only --ignore-scripts --no-frozen-lockfile`을 실행합니다. `dependencyInputImpacts`와 기준 production-input snapshot으로 변경 전후 manifest와 lockfile을 비교합니다. 릴리스는 실행하지 않습니다.

실행 인계 자료는 원본 stdout, stderr, 독립 선택 및 실행 case ID, package lockfile, 바이트 샘플을 `.omo/vp-4799/`에 보관합니다. 일반 텍스트 `INDEX`에는 절대 파일 경로, 버전, 종료 상태, 명령을 기록했습니다. 이 산출물은 검토 checkout에만 존재하며 저장소 입력이나 릴리스 증거로 쓰이지 않습니다.
