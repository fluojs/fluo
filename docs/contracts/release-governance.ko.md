# Versioning & Release Rules

<p><strong><kbd>한국어</kbd></strong> <a href="./release-governance.md"><kbd>English</kbd></a></p>

auth/auth-http 분리는 기존 Passport·HTTP Principal·JwtPrincipal import와 class/error/DI identity를 유지하는 additive release입니다. 새 패키지는 Changesets로 versioning하며 기존 패키지의 import 제거·strategy signature 강제 변경·Principal 축소에는 별도의 major 승인과 migration 계약이 필요합니다.

## Stability Tiers

| Tier | Version window | Release rule | Contract level |
| --- | --- | --- | --- |
| Experimental | `0.x` | 공개 API는 마이너 릴리스에서 바뀔 수 있습니다. 프리릴리스 버전은 반드시 `latest`가 아닌 dist-tag로 배포해야 합니다. | 안정 업그레이드를 보장하지 않습니다. |
| Preview | `0.x` 또는 프리릴리스 빌드 | 외부 사용을 전제로 하지만, 파괴적 변경은 여전히 `0.x` 마이너 버전 규칙을 따르고 `CHANGELOG.md`에 소비자 대상 업그레이드 요구사항을 남겨야 합니다. | 문서화된 동작이 테스트와 릴리스 노트와 함께 유지되어야 합니다. |
| Official | `1.0+` | 안정 릴리스는 `latest`로 배포합니다. 파괴적 변경은 메이저 버전 증가가 필요합니다. | 공개 API, 문서화된 동작, 릴리스 절차를 안정 계약으로 취급합니다. |

## Semver Rules

- 모든 공개 `@fluojs/*` 패키지는 Semantic Versioning을 따릅니다.
- `major`는 `1.0+`에서 파괴적 변경이 있을 때 필요합니다.
- `minor`는 하위 호환 기능 추가에 사용하며, `0.x` 단계의 파괴적 변경에도 같은 증가 규칙을 사용합니다.
- `patch`는 문서화된 동작을 유지하는 하위 호환 수정, 보안 수정, 문서 또는 툴링 변경에만 사용합니다.
- 공개 tooling 패키지에서 README에 문서화되는 CLI command, flag, 생성 starter mode 또는 script, inspect artifact/output mode, programmatic entrypoint 추가는 소비자에게 보이는 feature work이므로 `minor` release metadata가 필요합니다. `patch`는 새 caller path를 추가하지 않고 이미 문서화된 계약을 수정하거나 보존하는 경우에만 해당 surface를 언급할 수 있습니다.
- Official 패키지의 `engines.node`를 좁히는 것은 기존에 지원하던 runtime을 제거하므로 파괴적 변경입니다. 변경된 패키지 manifest 검사에서 `--base-ref`는 후보를 고르고, 이전에 발행한 `@fluojs/<name>@<version>` manifest tag를 비교 기준으로 사용합니다. 패키지의 지원 범위를 새로 좁힐 때는 `major` Changeset에 [Node 이관 선언](#release-metadata-contract)을 넣어야 합니다. `0.x`와 프리릴리스 Preview 패키지는 이 Official-tier major 규칙에서 제외됩니다.
- 프리릴리스 버전은 하이픈 접미사가 있는 버전입니다. 이런 버전은 `next`, `beta`, `rc` 같은 non-`latest` dist-tag로 배포해야 합니다.
- 프리릴리스 접미사가 없는 안정 버전은 `latest` dist-tag로 배포해야 합니다.
- 공개 배포 대상 패키지의 매니페스트는 내부 `@fluojs/*` 의존성에 대해 dependency, optional dependency, peer dependency, dev dependency 전부에서 `workspace:^`를 사용해야 합니다.

## Breaking Change Rules

- 기존 사용자 코드나 설정을 바꿔야 계속 동작하는 경우, API 형태 변경, 문서화된 동작 변경, 설정 형태 변경, 부트스트랩 순서 변경, 어댑터 계약 변경, 공개 패키지 제거를 파괴적 변경으로 취급합니다.
- 이전 released manifest에서 지원하던 Node.js version을 제외하는 더 좁은 `engines.node` range는 파괴적 변경으로 취급합니다.
- `0.x`에서는 파괴적 변경을 마이너 릴리스에서만 배포할 수 있고, 해당 릴리스는 `CHANGELOG.md`에 소비자 대상 업그레이드 요구사항을 포함해야 합니다.
- `1.0+`에서는 파괴적 변경을 메이저 릴리스로만 배포해야 합니다.
- 라이프사이클 순서, 종료 동작, 어댑터 동작, 준비 상태 동작, 공개 CLI 및 스타터 계약의 문서화된 보장을 바꾸는 경우 patch나 minor로 분류하면 안 됩니다.
- 파괴적 규칙이 바뀌면 구현, 테스트, governed 문서를 같은 변경에 함께 갱신해야 합니다.

## Graduation Requirements

패키지가 `1.0` 및 Official tier로 승격되려면 다음 조건이 계속 참이어야 합니다.

1. 패키지는 `packages/*` 아래의 기존 워크스페이스 패키지여야 하고, 공개 패키지 상태를 유지하며, `publishConfig.access`를 `public`으로 유지해야 합니다.
2. 패키지는 `docs/reference/package-surface.md`와 이 문서의 `## intended publish surface` 목록 양쪽에 모두 있어야 합니다.
3. public export는 저장소 TSDoc 기준을 충족해야 하고, 계약 문서는 영어와 한국어 parity를 유지해야 합니다.
4. 릴리스 검증은 canonical 저장소 명령을 통과해야 합니다: `pnpm build`, `pnpm typecheck`, `pnpm vitest run --project packages --maxWorkers=1`, `pnpm vitest run --project apps --maxWorkers=1`, `pnpm vitest run --project examples --maxWorkers=1`, `pnpm vitest run --project tooling --maxWorkers=1`, `pnpm --dir packages/cli sandbox:matrix`, `pnpm verify:platform-consistency-governance`, `pnpm verify:release-readiness`.
5. `CHANGELOG.md`는 `## [Unreleased]` 섹션을 유지해야 하고, 모든 `0.x` 파괴적 릴리스는 안정적인 `1.0+` 계약을 선언하기 전에 소비자에게 필요한 업그레이드 요구사항을 문서화해야 합니다.

## Release Metadata Contract

**개별 패키지의 신규 Node 지원 축소.** stable lane에서 이번 커밋이 비교 기준보다 Official 패키지의 Node 범위를 좁히고 이미 발행한 버전의 지원을 제거할 때는 새 `major` Changeset 본문을 다음 세 줄로 시작하세요. 아래는 `>=24.11.0 <27`을 `^24.11.0 || ^26.0.0`으로 바꾸는 예입니다.

```text
Migration:
Node-Removed: >=25.0.0 <26.0.0
Node-Replacement: ^24.11.0 || ^26.0.0

Upgrade the deployment runtime before replacing the previous release.
```

- YAML frontmatter 다음 본문 첫 줄에는 `Migration:`만 쓰고, 이어서 `Node-Removed:`와 `Node-Replacement:`를 순서대로 한 줄에 한 범위씩 적습니다. LF와 CRLF를 모두 허용합니다. 패키지별로 한 번만 선언하고 필드 줄을 반복하지 마세요. 선언이 없거나 일부만 있거나 중복되거나 위치가 다르면 실패합니다. 빈 줄 뒤에는 자유롭게 Markdown을 작성할 수 있습니다. 설명 문구는 선언한 버전을 대신하거나 바꾸지 않습니다.
- `Node-Removed`에는 발행 태그가 지원했지만 후보 버전에서 빠지는 정식 버전을 **빠짐없이, 제거되는 버전만** 적습니다. 분리된 구간이 여럿이면 모두 포함하세요. 계속 지원하는 `24.11.0`이나 발행 태그가 지원하지 않았던 버전은 포함하면 안 됩니다. 발행 태그에 Node 엔진 선언이 없으면 모든 정식 버전을 지원한 것으로 봅니다.
- `Node-Replacement`는 비어 있지 않아야 하며 범위 전체를 후보 버전에서 지원해야 합니다. 위 예에서 `>=26.0.0 <27`은 통과하지만 `>=25.0.0 <27`은 Node 26과 겹쳐도 실패합니다.
- 정식 버전 숫자(`M`, `M.m`, `M.m.p`) 앞에 필요하면 `=`, `<`, `<=`, `>`, `>=`, `^`, `~`를 붙입니다. 교집합을 구할 비교식은 공백으로, 대안은 `||`로 구분합니다. 한쪽 경계만 지정해도 됩니다. 각 대안은 정식 버전을 하나 이상 포함해야 합니다. 두 필드 안에 프리릴리스, 빌드 메타데이터, 와일드카드, 설명 문구를 넣지 마세요.

기존 릴리스 이력은 다시 작성하지 않습니다. 이미 반영된 대기 노트, 자동 생성된 major 항목과 후속 patch에는 기존 `Migration:` 문단이나 `Migration Guide` / `Upgrade Guidance` 섹션을 유지할 수 있습니다. 메타데이터만 바뀌면 같은 지원 축소에 대해 두 번째 major를 요구하지 않습니다. Changesets가 `CHANGELOG.md`에 작성자 정보와 들여쓰기를 추가할 수 있지만 두 필드는 같은 major 항목에 있어야 합니다. 과거 설명이나 생성 이력으로 신규 선언을 대신할 수 없습니다.

**Node 지원 정책 공동 변경.** stable lane은 비공개 `fluo` 루트가 `>=24.11.0 <27`에서 `^24.11.0 || ^26.0.0`으로 바뀌는 것을 공개 지원 정책 전환의 근거로 사용합니다. Node 25만 제거해도 파괴적 변경입니다. 비교 기준의 Official 패키지 중 영향을 받는 패키지는 `engines.node` 생략 여부와 관계없이 새 `major` Changeset에 Node 25 지원 종료와 지원되는 대체 정식 버전을 명시해야 합니다. 해당하는 경우 24.0~24.10 지원 종료도 기록하고 설치·개발·배포 이관 절차를 설명하세요. `@fluojs/auth-http`를 포함한 0.x 패키지 5개는 `minor`, 독립적인 Bun과 Workers 어댑터 2개는 메인테이너 문서 변경만 반영한 `patch`입니다. 무관한 루트 수정이나 이후 자동 생성된 버전 변경에는 이 검사를 적용하지 않습니다.

이번 전환에만 `Migration: Node.js 25 support is removed. Use Node.js ^24.11.0 || ^26.0.0.`을 독립 문단으로 쓰고 이관 절차는 다음 문단에 적으세요. 대체 버전은 정식 `X.Y.Z`, `^X.Y.Z`, 상한이 있는 `>=X.Y.Z <M` 또는 `>=X.Y.Z <M.N.P`, 이들을 `||`로 연결한 범위로 지정할 수 있습니다. 모든 구간의 모든 버전이 지원 대상이어야 하므로 `>=24.11.0 <27`과 `^25.0.0 || ^26.0.0`은 허용하지 않습니다. 과거 changelog에는 이 형식을 소급 적용하지 않습니다.

각 패키지의 major 선언과 이관 안내는 비교 대상 Git 커밋에 새로 추가한 동일한 `.changeset/*.md` 원본에서 확인합니다. 발행 태그는 이전 manifest를 확인하는 데만 사용하며 릴리스 노트를 다시 선택하지 않습니다. 기존 노트의 정렬 순서나 `--changeset-dir`은 이 근거를 바꾸지 않습니다.

Canonical release workflow는 Node `24.x`에서 publish하며 Node 26은 사용하지 않습니다. Release job은 정확히 checkout된 release commit의 공통 `extended` 검증을 먼저 요구하며 이전 정기 실행 결과로 대체할 수 없습니다. Profile별 실행 task와 expanded job 수는 [Node.js Support의 canonical 표](../reference/node-support.ko.md#support-matrix)를 따르며 scoped PR은 영향 범위에 따라 선택합니다. Full PR은 고정된 primary Node 24의 전체 검증을 유지하고, exact `24.11.0`과 고정된 Node 26에서는 runtime별 fresh build를 수행하는 package 4개 shard와 4종 starter smoke task 1개를 실행하며 기존 native, packed-consumer, docs gate를 유지합니다. 보조 버전의 전체 static/tooling/apps/examples/browser 검증은 매 PR에서 정기 실행 및 publish 전 extended profile로 이동합니다. Exact `24.11.0`은 workspace 설치와 Babel 없이 실행하는 필수 built-runtime 검증을 유지합니다. 로컬과 원격은 Linux/arm64 task catalog와 provenance-bound artifact를 공유합니다. [지원 및 마이그레이션](../reference/node-support.ko.md)을 참조하며, #3679는 기존 coordinated Node migration release를 계속 조정합니다.

Changesets(`.changeset/*.md`)는 canonical release metadata 도구입니다. 기여자는 PR 시점에 committed changeset 파일에 semver intent와 changelog text를 기록하고, Changesets GitHub Action은 이 파일들을 소비해 패키지 버전을 올리고, changelog를 생성하며, npm에 publish합니다. 패키지별 changelog는 자동으로 생성되고, 루트 `CHANGELOG.md`는 repo-wide narrative로 남습니다. GitHub Releases는 Changesets action이 자동으로 생성합니다.

저장소 내부만 바뀌면 Changeset을 생략하거나 `pnpm changeset --empty`로 릴리스가 필요 없다는 판단을 기록합니다. 생성된 Markdown에는 `---` 구분자 두 개만 있고 패키지와 요약이 없습니다. 0바이트 파일, 패키지 없는 설명, 중복 키, 잘못된 버전 선언은 빈 Changeset이 아닙니다. 빈 선언은 실제 릴리스와 함께 있어도 버전이나 변경 이력을 추가하지 않습니다.

비교 기준이 있으면 lane 가드와 릴리스 CLI가 공통 조상부터 현재 커밋까지의 변경을 검사합니다. 영향받은 공개 패키지마다 **이번 변경에서 새로 추가한** Changeset에 버전 선언이 있어야 합니다. 한 파일에 여러 패키지를 기록해도 됩니다. 대기 중인 기존 선언, 기존 파일 수정·이름 변경·복사·삭제, 다른 패키지 선언이나 빈 선언으로는 새 공개 변경을 충족하지 못합니다. 공유 배포 입력은 선언된 소비 패키지까지 검사합니다. 기존 선언을 소비하는 자동 버전 변경은 비교 기준의 Changesets 계획에 따라 하위 의존 패키지까지 확인하되, 함께 바뀐 소스에는 새 선언이 필요합니다.

패키지별 TypeScript 빌드 설정은 별도 producer가 추가 소비 패키지를 선언하지 않는 한 그 패키지가 소유합니다. CLI 생성기는 manifest에서 패키지 이름과 버전만 읽으므로 다른 manifest 필드 변경만으로는 CLI 릴리스가 필요하지 않습니다.

배포되지 않는 테스트·저장소 문서는 배포되는 fixture·템플릿·패키지 README와 구별합니다. 비공개 루트의 린트·포맷 명령과 배포 입력에서 독립된 린트·포맷·릴리스 검증 도구는 릴리스 없이 변경할 수 있습니다. lockfile이나 `devDependencies` 변경이 무조건 내부 변경인 것은 아닙니다. 미분류 입력은 영향받는 패키지나 비배포 근거를 선언해야 하며, 무관한 버전 변경으로 검사를 통과할 수 없습니다. 커밋 후 `pnpm verify:changeset-release-lane -- --lane=stable --base-ref=origin/main`으로 확인합니다. 비교 기준이 없으면 변경 범위가 아닌 대기 중인 메타데이터만 검사합니다.

비공개 workspace manifest에서 `description`만 바꿀 때는 두 리비전 모두 해당 경로를 비배포로 선언하고 명령·런타임 정의가 그대로여야 내부 변경으로 봅니다. 명시적인 배포 입력은 여전히 우선합니다.

루트 pnpm 버전, `pnpm-lock.yaml`의 패키지 매니저 문서와 `pnpm-workspace.yaml`은 `workspace-build`에 등록된 소비자에 영향을 줍니다. 릴리스 검사는 패키지 매니저 문서와 앱 의존성 그래프를 분리해서 검사합니다. 패키지 이름에 별도 선택 조건이 없고 정확한 버전을 지정하는 pnpm override는 두 리비전에서 각각 lockfile과 일치해야 합니다. pnpm 12는 `pnpm-workspace.yaml`, pnpm 10은 루트 manifest를 기준으로 합니다. 검사는 변경 전후 lockfile의 실제 해석을 따라 직접·전이 소비자를 찾습니다. 소유자를 확인할 수 없는 소비자, 지원하지 않는 선택자, 별개의 미분류 lockfile 설정이 있으면 여전히 실패합니다.

**비공개 Node 범위 전환.** 공개 패키지와 명시적 생산 입력의 소유자를 먼저 확인한 뒤, `engines.node`를 `>=24.0.0 <27` 또는 `>=24.11.0 <27`에서 `^24.11.0 || ^26.0.0`으로 바꾸는 경우만 비배포 변경으로 인정합니다. 공백을 제거하거나 SemVer로 해석하지 않고 문자열을 그대로 비교합니다. 다른 `engines` 키를 포함해 나머지 manifest 필드는 모두 같아야 합니다.

두 리비전에서 같은 경로가 동일한 Git 모드의 일반 파일로 등록돼 있고, `private: true`이며, 명령·런타임 정의의 다이제스트가 각 리비전의 실제 값과 일치해야 합니다. 대상은 이름이 `fluo`인 루트 `package.json`과 두 리비전 모두 `nonProduction`의 `testsOnly: false` 규칙에 해당하는 `integration-apps/*/package.json`뿐입니다. 그 밖의 변경은 별도의 lockfile 검사를 포함해 기존 판정 규칙을 따릅니다. 이 예외가 Node 지원 정책을 정하지는 않습니다. [Git 회귀 검사](../../.agents/skills/execute-lane/scripts/changeset-policy.test.mjs)를 참조하세요.

비어 있지 않은 각 changeset은 다음을 포함해야 합니다.

1. 영향받는 패키지 이름, published `@fluojs/*` package name을 사용합니다.
2. 패키지별 semver intent, `major`, `minor`, `patch` 중 하나입니다.
3. 변경 사항을 설명하는 summary.

Release reviewer는 semver metadata를 승인하기 전에 `.changeset/*.md`, generated package `CHANGELOG.md` section, 영향받은 package `README.md` 계약, 그리고 변경된 package `engines.node` range를 이전 published manifest tag와 비교해야 합니다. `verify:changeset-release-lane`은 위의 개별 패키지 선언 또는 별도의 공동 전환 지시를 검사합니다. Changesets가 pending metadata를 소비한 뒤 생성된 major version delta는 생성된 `CHANGELOG.md` section에 `### Major Changes`와 소비자 migration guidance가 있을 때만 유효한 release output입니다. `@fluojs/cli` entry가 README에 문서화된 공개 CLI, starter, inspect, programmatic surface를 add, expose, support, introduce, enable, provide한다고 설명하면 해당 entry는 `minor`여야 하며, Version Packages PR을 merge하기 전에 patch metadata를 수정해야 합니다.

changeset에 없는 패키지는 해당 릴리스에서 version이 올라가거나 publish되지 않습니다. Downstream dependent 패키지는 Changesets의 내부 dependency graph를 통해 평가되며, dependent 버전 bump는 versioning 단계에서 자동으로 계산됩니다.

`.github/workflows/release.yml`의 릴리스 workflow는 `main`에 push될 때 자동으로 트리거됩니다. 비어 있지 않은 대기 Changeset이 있으면 Changesets action이 "Version Packages" PR을 열어 버전을 올리고, changelog를 업데이트하며, 소비된 Changeset을 제거합니다. 빈 선언만 대기 중이면 고정된 action은 버전 PR을 열거나 publish하지 않고 선언을 남깁니다. 반면 로컬 `pnpm changeset version`은 패키지 버전을 변경하지 않고 빈 선언을 소비합니다. Version Packages PR을 merge하면 publish 단계가 트리거되어 npm token 기반 인증과 provenance로 영향받는 패키지를 npm에 publish하고, scoped git tag와 GitHub Release를 생성합니다. publish step은 같은 `secrets.NPM_TOKEN` 값을 Changesets action용 `NPM_TOKEN`과 `actions/setup-node`가 생성한 npm user config path용 `NODE_AUTH_TOKEN`으로 모두 전달합니다.

`main`은 단일 stable release lane입니다. `main` 대상 pull request와 release workflow는 모두 changeset lane gate를 실행합니다. `.github/workflows/release.yml`은 Changesets action이 Version Packages PR을 만들거나 publish하기 전에 checkout된 `main` commit에서 `pnpm verify:release-readiness`를 실행한 다음 `pnpm verify:changeset-release-lane -- --lane=stable --base-ref=${{ github.event.before }}`를 실행합니다. Stable gate는 `patch`, `minor`, `major` changeset과 generated package version delta를 모두 허용하되 release metadata 형태를 계속 검증합니다. 변경된 각 manifest의 `engines.node`는 패키지의 이전 published tag와 비교하며, Official package narrowing에는 `major` metadata 및 `Migration:` 안내가 필요합니다. Stable patch, minor, major release는 모두 canonical `main` Changesets GitHub Actions workflow를 통해 stable dist-tag policy로 publish합니다.

`major` changeset을 포함한 PR은 merge 전에 explicit maintainer approval과 consumer-facing migration note가 필요합니다. 이 승인 경로를 피하려고 semver intent를 낮추면 안 됩니다. 위 규칙상 breaking change라면 `major` changeset을 유지하고 migration impact를 문서화합니다.

Prerelease workflow는 Changesets prerelease mode(`changeset pre enter <tag>`)를 사용합니다. 필요할 때 dedicated branch에서 prerelease mode에 진입하고, stable 릴리스 전에 `changeset pre exit`로 종료합니다.

### main 푸시 검증

읽기 전용 `readiness`와 `extended-verification`은 같은 푸시 SHA를 병렬로 검증합니다. `readiness`는 패키지를 한 번 빌드하고 테스트가 `dist`를 바꾸기 전에 보관한 뒤, 같은 체크아웃에서 Bun 검사와 릴리스 준비 검사 전체를 실행합니다. 준비 검사에 성공해야 빌드 사본을 업로드합니다. 정기 실행 결과로 두 검사를 대신할 수 없습니다.

쓰기 및 OIDC 권한은 `release`에만 있습니다. 두 검사가 모두 성공하면 같은 Node 버전으로 고정 의존성을 설치하고 원본 실행, 커밋, 아티팩트 ID, 이름, 다이제스트를 확인합니다. 테스트 전 사본의 다이제스트까지 검증한 뒤 깨끗한 체크아웃에 패키지 출력을 복원합니다. 증거가 없거나 일치하지 않으면 stable 릴리스 검사와 Changesets 실행 전에 중단합니다. 워크플로 단위의 직렬화는 유지하며 진행 중인 배포를 취소하지 않습니다.

## Production Input Declarations

루트 `.nvmrc`는 로컬 개발용 Node `26.10.0`만 선택합니다. 이 파일을 직접 지정한 `nonProduction` 규칙(`testsOnly: false`)은 manifest, 인접 파일이나 다른 선택기에 적용되지 않습니다.

**범위와 소유자.** 소비자에게 보이는 변경의 Changeset 의무는 tarball에 직접 들어가는 파일뿐 아니라 배포 파일을 생성하거나 런타임에서 읽는 저장소 입력에도 적용됩니다. 내부 선언은 [`tooling/governance/package-production-inputs.json`](../../tooling/governance/package-production-inputs.json)이 소유하며, 이 절이 선언·신뢰·유지보수 계약을 정합니다. 각 공개 패키지와 producer의 `owner`는 입력 완전성을 검토할 책임자입니다. 초기 소유자는 `.github/CODEOWNERS`의 `@ayden94`를 따릅니다. 이 내부 계약 도입만으로 package runtime/API/publish 설정이나 버전을 바꾸지 않습니다.

**선언 형식.** 닫힌 version `1` 자료형은 `packages`, `producers`, `manifests`, `nonProduction`을 가집니다. 패키지는 생산 입력과 비배포 범위를, producer는 소비 공개 패키지와 build/generation/runtime reader의 전이 입력 및 실행 코드·설정 정의를 기록합니다. root/tooling/sibling consumer도 포함합니다. 경로는 저장소 상대 exact file 또는 `/`로 끝나는 directory prefix이며 glob, 상위 경로 이동, 중복과 없는 경로는 거부합니다. directory 입력의 `excludeTests`는 `.test.*`, 선택적인 `excludeTestFixtures`는 `.test-fixture.*` module에만 적용되는 명시적 규칙이고, `excludeDirectories`는 해당 입력 아래 존재하는 literal directory prefix만 허용합니다. 비배포 규칙의 `testsOnly`가 `true`이면 같은 test module 범위로 제한됩니다.

**판정 순서와 실패.** 공유 검증기 [`package-production-inputs.mjs`](../../tooling/governance/package-production-inputs.mjs)는 실제 issue head와 비교 base의 Git object를 읽습니다. 패키지 경계나 테스트·fixture·Markdown 이름보다 declared production 입력을 먼저 조회합니다. 개별 생산 입력이나 다른 producer의 입력 선언은 directory/test 제외와 `nonProduction`을 덮어씁니다. packed dist/bin/assets, manifest/runtime metadata, package-root README/LICENSE 및 starter/template의 소비자 영향도 유지합니다. 유효한 비배포 근거가 없는 변경은 보수적으로 consumer-visible입니다. 누락·잘못된 선언, public package inventory 불일치, 읽기 실패, 지원하지 않는 packaging 근거와 stale 정의는 면제 근거가 아니며 governance 검증도 nonzero로 실패합니다.

Node 회귀 검사인 `tooling/babel/babel8-baseline.test.ts`와 `tooling/release/node-engine-range.test.ts`는 각각 정확한 파일 경로로 `testsOnly: true`를 선언합니다. 같은 디렉터리의 다른 파일이나 향후 개발용 런타임 버전 선택 파일에는 적용되지 않습니다. 새 선택 파일은 도입할 때 소유자를 선언합니다.

**유지보수와 한계.** 구조 검사는 임의 프로그램의 입력 완전성이나 비의존성을 증명하지 않습니다. package/build 소유자는 새 reader, 복사, import, 동적 경로 계산 또는 directory discovery가 실제 읽는 exact path나 충분한 directory 범위를 선언하고 검토해야 합니다. 문자열 검색 무일치, 테스트 이름, 외부 파일 부재 또는 선언 자체를 그 증명으로 사용하지 않습니다. 실행·설정 파일은 실제 bytes의 SHA-256으로, root/workspace manifest는 명령과 runtime layout의 의미 있는 projection으로 freshness를 확인합니다. 새 manifest나 생산 명령·lifecycle 연결, producer/config 정의가 바뀌면 근거를 갱신하고 소유자가 재검토합니다. payload, package version, dependency version 값만 바뀌어도 모든 producer 정의를 다시 고정하도록 만들지는 않습니다.

기존 입력·producer·consumer·정의의 삭제나 축소로 release impact를 지우지 않습니다. 현재 head는 모든 freshness 검사를 통과해야 합니다. coverage를 비교하는 과거 선언은 구조·inventory·경로·digest 형식을 검증하되 실행 코드와 manifest digest가 과거 bytes와 일치할 필요는 없습니다. 후속 커밋이 coverage를 유지하면서 stale 근거를 복구할 수 있기 때문입니다. classifier는 이 비교 base의 근거도 유지하고, governance는 제거·축소 또는 사용할 수 없는 과거 선언을 거부합니다. 새로운 선언이 없는 old base는 비배포의 증거가 아닙니다. 최초 선언의 구조 검증 성공도 old-base diff 면제를 뜻하지 않습니다. 그런 제외가 필요하면 merge 이후 유효한 선언이 있는 새 main에 대해 정식으로 재-preflight하며, Changeset 검사를 피하려고 진행 중인 lane의 고정 base나 engine을 바꾸지 않습니다.

선택적인 `definitionScopes`는 실행 코드·설정 정의만 담는 literal directory prefix를 지정합니다. 그 안에 새 tracked 파일이 생기면 실제 digest 항목이 없을 때 검증이 실패합니다. 현재 workflow 정의 inventory도 이 범위로 유지합니다. payload와 version 데이터는 `inputs`에 두며 이 정의 snapshot 범위에 넣지 않습니다.

**실행 근거.** plan은 build나 임의 선언 코드를 실행하지 않습니다. 기존 `pnpm verify:platform-consistency-governance`가 동일 검증기를 호출합니다.

```bash
node tooling/governance/package-production-inputs.mjs
pnpm verify:platform-consistency-governance
```

[`package-production-inputs.test.ts`](../../tooling/governance/package-production-inputs.test.ts)는 구조·경로·inventory·freshness·생산 우선순위·이전 입력 보존을 검증하고, [`verify-platform-consistency-governance.test.ts`](../../tooling/governance/verify-platform-consistency-governance.test.ts)는 실제 runner의 거부 전파를 검증합니다. CLI의 Git/worktree 회귀는 실제 monorepo의 비배포 테스트와 base부터 존재하는 계산된 root/sibling consumer, test 모양 입력의 산출물과 Changeset 전이를 함께 확인합니다. 새 reader와 그 입력·근거를 함께 갱신하는 것이 올바른 변경이며, `files` 밖이거나 `.test.mjs`라는 이유만으로 생산 입력을 면제하는 것은 잘못된 변경입니다.

## Deno deprecation advisory and registry metadata

Deno 지원은 제거되었습니다. `@fluojs/platform-deno`, `@fluojs/websockets/deno`, CLI Deno 대상을 [#3938](https://github.com/fluojs/fluo/issues/3938)에 따라 활성 워크스페이스에서 삭제했으며 아래 publish catalog에서도 `@fluojs/platform-deno`를 제거합니다. README URL은 아카이브 안내로 남고 이전 구현은 Git history와 npm tarball에 보존됩니다. [Canonical 이전 가이드](../getting-started/migrate-from-deno.ko.md)를 따르세요.

1단계에서는 호환성을 유지하는 폐기 안내를 제공했으며 `@fluojs/platform-deno`의 최종 공개 릴리스는 `2.0.2`입니다. 제거 전 source revision의 WebSockets와 CLI 버전은 `2.0.3`과 `4.0.1`이었지만, workspace 버전만으로 어떤 릴리스가 안내를 실행했는지 증명하지 않습니다. 2단계에서는 public subpath, starter 입력과 lifecycle 실행 계약을 제거하므로 `@fluojs/websockets`와 `@fluojs/cli`에 **MAJOR** Changeset(WebSockets 3, CLI 5)이 필요합니다. 두 공유 패키지 전체를 폐기하지 않습니다.

Phase 1의 canonical release workflow는 Changesets action 뒤에 `node tooling/release/deprecate-platform-deno.mjs`를 실행했습니다. Helper는 public npm의 `latest` version과 description이 advisory workspace manifest와 일치한 뒤에만 `@fluojs/platform-deno@*`에 npm deprecation metadata를 적용했고, 불일치는 metadata write 없이 `pending-advisory-release`를 반환했습니다. Write 전에 canonical migration guide가 raw GitHub URL로 공개 접근 가능한지 확인했으며 기존 `secrets.NPM_TOKEN`에서 전달받은 `NODE_AUTH_TOKEN`을 사용했습니다. Local publish 경로가 아닙니다.

1단계 canonical Changesets workflow에는 배포 후 일회성 npm 폐기를 위한 helper가 포함되어 있었습니다. 실제 안내 버전, 공개 이전 가이드와 prerelease를 포함한 모든 배포 버전을 확인하도록 설계되었습니다. 별도의 2026-11-03 npm registry 조회에서 18개 버전 전체의 deprecation metadata를 확인했습니다. 이는 최종 registry 상태의 증거이며, 어떤 workflow나 행위자가 변경했는지의 증거는 아닙니다. 상태 확인을 마친 2단계에서는 완료된 일회성 helper와 release step을 제거합니다. 로컬 publish나 unpublish를 추가하지 않습니다.

## intended publish surface

`@fluojs/diagnostics`는 Preview(`0.x`) portable 계약 패키지입니다. 공유 선언 소유권과 reader API는 기존 public import와 version-1 artifact를 유지하며 filter, transport, lifecycle 및 기능 status 정책은 기존 패키지에 남습니다.

- `@fluojs/diagnostics`
- `@fluojs/auth`
- `@fluojs/auth-http`
- `@fluojs/cache-manager`
- `@fluojs/cli`
- `@fluojs/config`
- `@fluojs/core`
- `@fluojs/cqrs`
- `@fluojs/cron`
- `@fluojs/email`
- `@fluojs/discord`
- `@fluojs/di`
- `@fluojs/drizzle`
- `@fluojs/event-bus`
- `@fluojs/graphql`
- `@fluojs/http`
- `@fluojs/i18n`
- `@fluojs/jwt`
- `@fluojs/metrics`
- `@fluojs/microservices`
- `@fluojs/mongoose`
- `@fluojs/notifications`
- `@fluojs/openapi`
- `@fluojs/passport`
- `@fluojs/persistence`
- `@fluojs/platform-bun`
- `@fluojs/platform-cloudflare-workers`
- `@fluojs/platform-express`
- `@fluojs/platform-fastify`
- `@fluojs/platform-nextjs`
- `@fluojs/platform-nodejs`
- `@fluojs/prisma`
- `@fluojs/queue`
- `@fluojs/react`
- `@fluojs/redis`
- `@fluojs/runtime`
- `@fluojs/serialization`
- `@fluojs/slack`
- `@fluojs/socket.io`
- `@fluojs/studio`
- `@fluojs/terminus`
- `@fluojs/testing`
- `@fluojs/throttler`
- `@fluojs/validation`
- `@fluojs/vite`
- `@fluojs/websockets`

## Enforcement

버전 규칙, 릴리스 거버닝 문서, 공개 배포 대상 패키지가 바뀌면 다음 명령을 실행합니다.

```bash
pnpm build
pnpm typecheck
pnpm vitest run --project packages --maxWorkers=1
pnpm vitest run --project apps --maxWorkers=1
pnpm vitest run --project examples --maxWorkers=1
pnpm vitest run --project tooling --maxWorkers=1
pnpm --dir packages/cli sandbox:matrix
pnpm verify:public-export-tsdoc
pnpm verify:platform-consistency-governance
pnpm verify:release-readiness
pnpm verify:changeset-release-lane -- --lane=stable
pnpm generate:release-readiness-drafts
pnpm changeset status --since=main
```

- `pnpm verify:platform-consistency-governance`는 heading parity와 governed 문서 일관성을 검사합니다.
- `pnpm verify:release-readiness`는 canonical build, typecheck, 분리된 Vitest, sandbox, package-surface 동기화, publish-safety 검사를 다시 실행합니다.
- `pnpm verify:changeset-release-lane -- --lane=stable --base-ref=<ref>`는 PR CI와 Changesets action이 stable Version Packages PR을 만들거나 publish하기 전 단계에서 pending changeset과 generated package version delta를 검증합니다.
- `pnpm verify:public-export-tsdoc`는 governed 패키지에 적용되는 public export 문서 기준을 강제합니다.
- `pnpm generate:release-readiness-drafts`는 메인테이너가 릴리스 노트를 준비할 때 release-readiness summary 초안과 `CHANGELOG.md`의 draft release block을 갱신합니다.
- `pnpm changeset status --since=main`은 Version Packages PR을 merge하기 전에 Changesets가 version할 package와 semver bucket을 미리 보여줍니다.
