# 릴리스 계약 · 버전 확인

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./releases.md)

## 릴리스 계약

공유 inspect report와 live envelope 선언은 [`@fluojs/diagnostics`](../../../diagnostics/README.ko.md)가 소유합니다. CLI는 project-local lazy runtime resolution, bootstrap/close, stdout/stderr 분리, JSON/report wrapping과 output write를 유지하고 Mermaid는 Studio root에 위임합니다. Sidecar는 부분 ingress와 unknown payload를 보관하고 자체 epoch/sequence를 생성하며 recursive body-like-field 거부를 유지합니다. 이를 완전한 wire reader와 동일화하지 않습니다. [선택적 data-only migration](../../../../docs/getting-started/migrate-diagnostics.ko.md)을 참조하세요.

- `@fluojs/cli`와 생성된 모든 Node HTTP, mixed, microservice, React SSR + Fastify 프로젝트는 Babel 8 compiler toolchain floor인 Node.js `>=24.11.0 <27`을 요구합니다. Node build target은 `node24`, Node starter typings는 `@types/node@^24.0.0`입니다. Bun starter는 native engine을 유지하고 Workers의 Node engine은 로컬 CLI/Wrangler tooling만 제한합니다. 업그레이드 전에 [Node.js 마이그레이션](../../../../docs/reference/node-support.ko.md)을 적용하세요.
- `@fluojs/cli`는 Node.js `>=24.11.0 <27`을 요구합니다. 생성된 Bun, Cloudflare Workers starter가 비 Node runtime을 대상으로 할 수는 있지만 CLI process 자체는 Node.js에서 실행됩니다. 생성된 Node HTTP 및 mixed 프로젝트는 listener-level RFC `QUERY`가 framework dispatch에 도달하도록 하고 생성 Babel 8 toolchain이 지원되는 engine 범위 안에 있도록 Node.js `>=24.11.0 <27`을 선언합니다. Node 24.11 미만과 Node 27 이상은 제외되며, Node microservice-only 프로젝트는 같은 `>=24.11.0 <27` 하한을 유지합니다.
- `inspect`는 검사를 실행할 때만, 그리고 검사 대상 프로젝트의 dependency tree에서만 `@fluojs/runtime`을 해석합니다. `fluo inspect`를 사용하기 전에 현재 Node.js 버전과 호환되는 runtime 버전을 설치하세요. 다른 CLI 명령은 CLI 전체 Node.js `>=24.11.0 <27` 범위에서 계속 사용할 수 있습니다.
- 대화형 `new` 흐름과 선택적인 대화형 `inspect --mermaid` 안내는 필요할 때만 `@clack/prompts`를 해석합니다. CLI가 지원하는 Node.js `>=24.11.0 <27` 전체 범위에서 대화형 및 비대화형 명령을 사용할 수 있습니다.
- CLI와 생성된 Node.js starter toolchain은 `tsx@^4.23.1`을 사용하며, 생성된 gRPC starter는 `@grpc/grpc-js@^1.14.5`를 요구합니다. 이 패치된 floor를 적용할 때 기존 project lockfile을 갱신하세요.
- 지원되는 설치 경로는 전역 패키지(`npm install -g @fluojs/cli`, `pnpm add -g @fluojs/cli`, `bun add -g @fluojs/cli`, `yarn global add @fluojs/cli`)와 무설치 실행 경로(`pnpm dlx @fluojs/cli ...`)입니다.
- 배포되는 `fluo` bin은 `package.json`에 선언된 `./bin/fluo.mjs` wrapper이며, 이 wrapper가 dist 빌드 CLI 엔트리포인트인 `../dist/cli.js`를 로드합니다.

## 버전 확인

Interactive update check를 실행하지 않고 설치된 CLI 버전을 확인합니다:

```bash
fluo version
fluo --version
fluo -v
```

## 업데이트 확인

`fluo`가 interactive TTY에서 실행되면 로컬 캐시를 사용해 공개 npm `latest` dist-tag의 `@fluojs/cli` 버전을 확인하므로 매 invocation마다 registry를 호출하지 않습니다. 더 새로운 버전이 있으면 CLI가 설치 여부를 묻습니다. 거절하면 현재 설치된 버전으로 기존 명령을 계속 실행하고, 승인하면 현재 설치를 소유한 것으로 보이는 package manager의 전역 업데이트 명령(`npm install -g`, `pnpm add -g`, `bun add -g`, `yarn global add`)을 사용한 뒤 같은 인자로 업데이트된 `fluo` 바이너리를 다시 시작합니다. 설치 도구를 추론할 수 없으면 Node.js 기본 전역 설치 경로를 소유하는 npm 기준으로 `npm install -g @fluojs/cli@<latest>`를 fallback으로 사용합니다.

`fluo new`와 alias인 `fluo create`는 일반 update-check cache가 아직 fresh하더라도 스캐폴딩 전에 interactive 최신 버전 확인을 새로 시도합니다. 이를 통해 첫 프로젝트 생성 경로가 방금 배포된 starter 동작과 더 잘 맞춰지며, `fluo dev`, `fluo build`, `fluo generate`, `fluo inspect` 같은 일상 명령은 기존처럼 일반 TTL이 만료될 때까지 cached latest-version 결과를 재사용합니다. 순수 help 및 version inspection 경로(`fluo help <command>`, `<command> --help`, `fluo version`, `fluo --version`, `fluo -v`)는 interactive update check를 실행하지 않고 즉시 출력합니다.

업데이트 확인은 CI, non-TTY 출력, npm-script context, 업데이트 후 재실행 context, registry/network 실패, 명시적 opt-out 경로에서는 건너뜁니다. 한 번만 끄려면 `--no-update-check`를 사용하고, 자동화에서 절대 prompt가 뜨면 안 되는 경우에는 `FLUO_NO_UPDATE_CHECK=1`을 설정하세요.
