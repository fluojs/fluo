# @fluojs/cli

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->

fluo 공식 CLI — 새 애플리케이션 부트스트랩, 컴포넌트와 React page type 생성, 런타임 검사 데이터 내보내기, 코드 변환을 지원합니다.

> **Deno 지원 종료.** Deno 스타터 생성과 Deno dev/build/start lifecycle 라우팅이 CLI에서 제거되었습니다. 명시적인 `--runtime deno`/`--platform deno` 생성 플래그와 `@fluojs/platform-deno` 의존 프로젝트의 `fluo dev`/`fluo build`/`fluo start`는 다른 런타임으로 대체하지 않고 마이그레이션 방향과 함께 실패합니다. 기본 경로는 Node.js + Fastify이며 배포 방식에 따라 Bun/Workers를 선택하세요. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.

<a id="사용-시점"></a>

## 개요

- **부트스트랩**: 표준적이고 검증 가능한 구조로 새 프로젝트를 시작할 때.
- **코드 생성**: 일관된 네이밍 규칙과 자동 연결 기능을 갖춘 모듈, 컨트롤러, 서비스, 레포지토리를 생성할 때.
- **코드 변환**: 기존 코드베이스를 fluo의 표준 데코레이터 모델에 맞출 때.
- **검사(Inspection)**: 런타임 snapshot 데이터를 내보내고 그래프 보기 또는 렌더링은 Studio 소유 헬퍼에 위임할 때.

## 설치

Bun이나 Workers 스타터를 생성할 때도 CLI에는 Node.js `^24.11.0 || ^26.0.0`이 필요합니다. 개발에는 `26.10.0`을 사용하세요.

```bash
pnpm add -g @fluojs/cli
```

설치 없이 직접 실행하려면:

```bash
pnpm dlx @fluojs/cli new my-app
```

## 빠른 시작

Node HTTP와 mixed starter는 이제 `FluoFactory.create(AppModule, { adapter })`
다음 `app.listen()`을 생성하며 `@fluojs/platform-nodejs`에서
`createConsoleApplicationLogger()`와 `createNodeShutdownSignalRegistration()`을
명시적으로 import합니다. Fastify/Express starter는 transitive import에
기대지 않고 직접 의존성을 선언합니다. Factory는 middleware 기본값과 시작 실패
정리를 소유하고 host callback은 process signal을 소유합니다. 기존 생성 앱은
[HTTP Factory migration](../../docs/getting-started/migrate-http-factory.ko.md)을
따르세요. Context-only/microservice API와 미이전 host별 starter recipe는 별도
계약을 유지합니다.

### 1. 새 프로젝트 생성

몇 초 만에 완전한 스타터 애플리케이션을 스캐폴딩합니다.

```bash
fluo new my-app --package-manager pnpm
cd my-app
pnpm dev
```

이 예제는 `pnpm`을 명시하므로 성공한 모든 스캐폴드는 같은 완료 블록으로 끝납니다.

```text
Done.
Next steps:
  cd ./my-app
  pnpm dev  # runs fluo dev
```

## Canonical command vocabulary

- 새 앱은 `fluo new`로 스캐폴딩합니다. `create`는 compatibility alias로 유지됩니다.
- 쓰기를 지원하는 명령의 preview에는 `--dry-run`을 사용합니다. 각 명령의 plan payload를 유지하면서 쓰기, dependency install, git initialization, CLI update 확인을 수행하지 않습니다.
- 읽기 전용 진단에는 `fluo doctor`를 사용합니다. `info`는 compatibility alias이고 `analyze`는 별도 project summary이며, 세 명령 모두 dependency install 또는 CLI self-update를 수행하지 않습니다. `fluo upgrade`는 latest CLI state와 migration guidance를 보고하지만 read-only가 아닙니다. Interactive TTY에서 새 버전을 찾으면 CLI update를 제안할 수 있고, 명시적 승인 뒤 package-manager global install을 실행할 수 있습니다. 다른 interactive non-preview 명령도 같은 승인형 self-update를 제안할 수 있습니다. `--dry-run` preview와 help/version 경로는 update check를 건너뜁니다.
- module과 resource generator의 slice test에는 `--with-slice-test`를 사용합니다. 기존 `--with-test` flag는 허용하지 않습니다.
- Development dependency의 canonical option은 `--dev`이며, `-D`는 입력 shortcut입니다.
- `--only`와 `--skip`에는 migration transform kind(`imports`, `injectable`, `scope`, `bootstrap`, `testing`, `tsconfig`)를 사용합니다. JSON `transforms`와 각 파일의 `appliedTransforms`도 같은 token을 사용합니다.
- `--install`과 `--no-install`은 programmatic installation setting보다 우선합니다. `--package-manager`는 scaffold 또는 package-workflow tool을 선택하며 실행에 영향을 줄 수 없는 lifecycle 명령에서는 거부됩니다.
- 프로젝트 루트나 하위 디렉터리에서 `fluo test`를 실행하면 설치된 Vitest로 테스트를 한 번 실행합니다. 테스트와 Node 빌드는 가장 가까운 `package.json`을 기준으로 프로젝트를 선택합니다. 워크스페이스에서 hoist하더라도 해당 프로젝트에 테스트용 `vitest`와 Node 빌드용 `vite`, `typescript`를 직접 선언하세요. 파일 필터, `-t`, `--watch`, `--coverage`는 Vitest에 전달됩니다. `fluo help test`와 `fluo test --help`는 설치 전에도 사용할 수 있습니다. 테스트를 실행할 때 Vitest를 다운로드하거나 전역 실행기를 사용하거나 CLI 업데이트를 확인하지 않습니다. [스타터 테스트 스크립트](./docs/guides/scaffolding.ko.md#starter-testing-scripts)를 참고하세요.
- 모든 `fluo new` 스타터에는 프로젝트 로컬 Oxlint와 Oxfmt가 포함됩니다. `--no-lint`와 `--no-format`으로 각 도구와 설정, 스크립트를 독립적으로 제외할 수 있습니다. 의존성 설치 방식은 바뀌지 않습니다.

Coordinated Node 24 릴리스를 준비한다면 패키지 업그레이드 전에 [소비자 마이그레이션 가이드](../../docs/getting-started/migrate-node24.ko.md)를 따르세요.

## 기본값과 제약 사항

지원하는 쓰기 명령은 `--dry-run`으로 의존성 설치나 Git 초기화 없이 미리 확인할 수 있습니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="2-기능-추가"></a>[2. 기능 추가](./docs/guides/generators.ko.md)
- <a id="주요-패턴"></a><a id="진단과-프로젝트-스크립트"></a><a id="runtime-connected-studio-devtool"></a>[진단과 프로젝트 스크립트](./docs/guides/diagnostics.ko.md)
- <a id="데코레이터-코드-변환"></a>[데코레이터 코드 변환](./docs/guides/codemods.ko.md)
- <a id="런타임-검사-inspection"></a>[런타임 검사 (Inspection)](./docs/guides/inspection.ko.md)
- <a id="react-page-type-generation"></a>[React 페이지 타입 생성](./docs/guides/react-typegen.ko.md)
- <a id="react-starter-session-composition"></a><a id="progressive-native-http-forms"></a><a id="navigation-permission"></a>[React 스타터의 세션과 기본 HTTP 폼](./docs/guides/react-starter.ko.md)
- [스타터 옵션과 출력](./docs/guides/scaffolding.ko.md)
- <a id="릴리스-계약"></a><a id="버전-확인"></a><a id="업데이트-확인"></a>[릴리스 계약 · 버전 확인](./docs/reference/releases.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- [Typegen 검증](./docs/typegen-verification.ko.md)

[fluo new 지원 매트릭스](../../docs/reference/fluo-new-support-matrix.ko.md)

## 관련 패키지

- **[@fluojs/runtime](../runtime/README.ko.md)**: 부트스트랩 안전 런타임 검사 중 inspection snapshot을 생산하는 기본 엔진입니다.
- **[@fluojs/studio](../studio/README.ko.md)**: `inspect --json` 출력을 확인하고 `inspect --mermaid`가 사용하는 canonical renderer를 제공하는 웹 기반 UI입니다.
- **[@fluojs/testing](../testing/README.ko.md)**: 통합 및 E2E 테스트를 위해 생성된 테스트 템플릿에서 사용됩니다.
- **[@fluojs/vite](../vite/README.ko.md)**: 생성된 starter의 Vite decorator transform plugin을 제공합니다.
- **[Canonical Runtime Package Matrix](../../docs/reference/package-surface.ko.md)**: 공식 런타임/패키지 조합을 보여주는 기준 문서입니다.

<a id="예제-소스"></a>

## 예제

- [cli.ts](./src/cli.ts) - 명령 디스패처 및 인자 파싱.
- [commands/new.ts](./src/commands/new.ts) - 프로젝트 스캐폴딩 구현.
- [commands/inspect.ts](./src/commands/inspect.ts) - 런타임 검사 export mode와 Studio 위임.
- [commands/typegen.ts](./src/commands/typegen.ts) - HTTP catalog/compiler projection과 deterministic artifact write/check/watch.
- [commands/migrate.ts](./src/commands/migrate.ts) - decorator codemod, JSON report, transform filter.
- [commands/package-workflow.ts](./src/commands/package-workflow.ts) - `fluo add`와 `fluo upgrade` workflow.
- [commands/scripts.ts](./src/commands/scripts.ts) - `dev`, `build`, `start` lifecycle command boundary.
- [update-check.ts](./src/update-check.ts) - interactive latest-version update check와 opt-out 처리.
- [new/](./src/new/) - starter matrix 해석, prompt, scaffold 실행.
- [dev-runner/](./src/dev-runner/) - Node restart-on-watch process boundary.
- [generators/](./src/generators/) - 템플릿 기반 파일 생성 로직.
- [transforms/](./src/transforms/) - 코드 변환 구현.
