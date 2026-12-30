# Vite+ Run 평가: 로컬 작업 캐시

<p><a href="./vite-plus-run.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

## 결정

기본 CI에는 Vite+ Run을 도입하지 않는다. 로컬 지연을 줄일 필요가 있다면, 명시적 입력을 선언하고 무캐시 결과를 독립적으로 확인할 수 있는 결정적 파일 생성 작업에 한해 선택적으로 검토한다. 배포·발행, 변경 가능한 외부 상태를 읽는 작업, CI 검증 증거는 캐시하지 않는다. 캐시 적중은 이전 결과의 재생이지 검증이 실행됐다는 증거가 아니다. #4801 평가는 [툴체인 계약](./toolchain-contract-matrix.ko.md)이나 [독립 lint·format·test 도구 유지 결정](./vite-plus-evaluation.ko.md)을 바꾸지 않는다.

## 측정 작업과 대조 조건

빌드된 Fluo CLI의 [`fluo inspect --json`](../../packages/cli/docs/guides/inspection.ko.md)을 로컬 애플리케이션 모듈에 실행했다. Fluo는 모듈을 부트스트랩하고 HTTP 라우트를 컴파일한 뒤 포트를 열지 않고 애플리케이션을 닫는다. 래퍼는 CLI JSON의 `routes` 배열만 `out/routes.json`에 쓴다. 타임스탬프가 있는 스냅샷과 실행 시간은 작업 산출물이 아니다. 모듈 import에 실패하면 래퍼는 파일을 쓰지 않고 실패 상태를 전달한다.

격리된 pnpm workspace에는 정확히 `vite-plus@1.12.0`을 설치하고, 형제 패키지 `@probe/routes`를 `workspace:*`로 연결했다. 준비된 Fluo CLI/runtime/HTTP 빌드와 설치된 의존성은 고정했고, 이 실험에서는 해당 항목을 별도로 키에 포함하지 않았다. 작업 설정은 다음과 같다.

- `cache.input`: 작업 래퍼, 앱 소스, 앱의 `route.config.json`, `vite.config.mjs`, 루트 manifest, workspace manifest, 실제 해석된 `pnpm-lock.yaml`, `@probe/routes`의 manifest와 로드되는 소스. 파일을 명시한 것이며 Vite+의 자동 입력 탐지를 시험한 것은 아니다.
- `cache.env`: 값이 라우트에 반영되는 `FLUO_RUN_PROBE_ROUTE`. 산출물에 영향을 주는 변수는 `untrackedEnv`로 전달하지 않는다.
- `cache.output`: `out/routes.json`. 작업 캐시는 켜고 스크립트·원격 캐시는 껐다. 무캐시 대조군은 같은 작업을 `--no-cache`로 실행하며, 다른 도구나 구현을 쓰지 않는다.

새 로컬 캐시에서 시작해 **매 실행 전** 산출물을 삭제했다. 실행기의 `-vv` hit/miss/disabled 상태, 종료 코드, HTTP 메서드와 경로, 전체 파일의 SHA-256을 확인했다. 각 변경은 기준 상태와 비교했고, 입력 지문을 대조해 의도한 파일 또는 변수 하나만 달라졌는지 확인했다. Lockfile에는 유효한 YAML 주석만 추가했으며, 재설치하거나 의존성 해석 결과를 바꾸지 않았다. 이 경우에 확인한 것은 파일 바이트 변경에 따른 무효화이지 의존성 업그레이드의 정확성이 아니다.

## 측정 결과

2026년 12월 30일 11:24~11:25 UTC에 `336aab5938fb6a4731764a33f026ce0de6a50e2d`에서 측정했다. 환경은 Linux x64(`7.0.0-48-generic`, Intel Core i5-9400), Node `24.21.0`, pnpm `10.4.1`, Fluo CLI `4.0.1`, Vite+ `1.12.0`이다. Vite+ 버전 출력에는 Vite `8.4.5`, Rolldown `1.5.1`, Vitest `5.1.2`, Oxfmt `0.84.0`, Oxlint `1.99.0`, tsrs `7.1.0`, tsdown `0.23.11`이 표시됐지만, 작업 자체는 Fluo CLI만 실행했다. 측정 시간은 설정 로드, 작업 실행 또는 복원, 로그 수집을 포함한 `vp run` 프로세스의 전체 시간이다. 설치, 입력 변경, 산출물 삭제, 실행 후 해시 계산은 제외했다.

| 기준 상태 실행 방식 | 결과 | 실행 시간 (ms) |
| --- | --- | --- |
| 새 캐시 | miss, 종료 `0` | 411.5 |
| 예열 후 산출물 삭제 | hit 및 복원, 종료 `0` | 214.9, 208.3, 206.7 |
| 명시적 `--no-cache` | disabled, 종료 `0` | 392.8, 395.4, 399.2 |

예열 중앙값은 **208.3 ms**, 무캐시 중앙값은 **395.4 ms**로 약 **47% 단축**됐다. Cold 실행 1회는 무캐시 중앙값보다 **16.1 ms 느렸다**. 일곱 실행의 산출물은 모두 동일했다(254바이트). 한 장비에서 얻은 소수 표본이므로 통계적으로 확립된 지연이나 CI 절감 효과로 해석하지 않는다.

아래 각 성공 변형의 결과 순서는 **miss → 복원 hit → 무캐시**다. 세 실행 모두 `0`으로 종료했으며, 해당 변형에서 같은 바이트를 생성했다.

| 유일하게 바꾼 입력 | 유효한 `GET` 경로 | 실행 시간 (ms) | 바이트 | 산출물 SHA-256 |
| --- | --- | --- | ---: | --- |
| 기준 상태 | `/source/config/env/dep` | 위 표 참조 | 254 | `223f1ab5c5d7ec5628daa5663e52f8838d572d01a1b1faabb5ce7de258e79713` |
| `app.mjs` | `/edit/config/env/dep` | 405.7 / 209.6 / 399.0 | 250 | `339ed83a70557fc4f2c920b501ca72e82694d33504019c40f58dceb5b6544da8` |
| `route.config.json` | `/source/settings/env/dep` | 407.7 / 213.3 / 401.0 | 258 | `e0d52b1f292fb941b5fbe62c58960e761fb5c7f520b0c9c849fd137b67527327` |
| `FLUO_RUN_PROBE_ROUTE` | `/source/config/other/dep` | 407.1 / 207.0 / 394.9 | 258 | `68223ff19cf44cca01890884c5d6f2a5debfd82e9d18ec15e7827c92e9f41b9d` |
| `pnpm-lock.yaml` 바이트 | `/source/config/env/dep` | 405.3 / 212.4 / 387.8 | 254 | `223f1ab5c5d7ec5628daa5663e52f8838d572d01a1b1faabb5ce7de258e79713` |
| `packages/routes/index.mjs` | `/source/config/env/linked` | 417.0 / 213.7 / 389.2 | 260 | `ddb619374144f34c383097e4878b435fda69d69bb77fca43be86125c0128db5a` |
| 새 라우트로 복구한 `app.mjs` | `/repaired/config/env/dep` | 406.3 / 213.5 / 411.9 | 258 | `39ee0be8eb05d16499bb0a4eb009c12a9f8000e5cc4aec062cb8ad8ef7719358` |

- **실패와 복구:** `app.mjs`의 통제된 import 오류는 두 번 모두 miss였다(399.9, 402.1 ms). `--no-cache`도 실패했다(386.7 ms). 세 실행 모두 주입한 오류를 출력하고 산출물 없이 `1`로 종료했다. 직전 정상 상태로 되돌리자 hit가 나면서 기준 산출물이 212.8 ms에 복원됐다. 새 라우트로 복구했을 때는 위 표처럼 miss가 난 뒤 새 산출물이 복원됐다. 모든 과거 키가 남는다고 가정하지 않는다. 다른 성공 변형을 실행한 뒤 기준 상태로 되돌린 경우에는 여러 차례 miss가 났다.
- **의도적으로 불완전한 키:** 별도 작업에서 결과에 영향을 주는 같은 변수를 `untrackedEnv`로 전달했다. 초기 실행(411.8 ms) 후 변수 값만 바꾸자 **stale hit**가 나면서(219.3 ms) 기준 해시가 복원됐고, 무캐시 대조군(403.3 ms)은 환경 변수 변경 시의 해시를 생성했다. 세 실행 모두 `0`으로 종료했다. 종료 코드나 hit만으로는 무결성을 확인할 수 없다는 대조 사례다.

명시한 키를 사용한 검증 범위에서는 stale hit가 관찰되지 않았다. 다른 작업에 적용하려면 산출물에 영향을 주는 소스, 설정, 환경 변수, lockfile, 의존성 및 빌드 산출물, 런타임·툴체인 입력을 모두 키에 넣거나 고정된 캐시 범위에 격리한다. 이 경계 중 하나라도 달라지면 다시 검증한다. 자동 추적, 장비 간 재사용, 원격 캐시의 무결성, 다른 작업이나 버전의 동작은 확인하지 않았다.

## 재현

저장소 루트에서 [기여자 환경 설정](../../CONTRIBUTING.ko.md#로컬-개발-환경-설정)에 따라 frozen install과 패키지 빌드를 준비한다. 아래 명령은 pnpm 10과 호환되는 Node.js 버전을 사용한다. 이미 준비했다면 처음 두 명령은 생략한다. 격리된 설치에는 레지스트리 접근이 필요하지만, 작업 자체는 네트워크 서비스가 필요하지 않다.

```sh
pnpm install --frozen-lockfile
pnpm build
node docs/reference/vite-plus-run.mjs
```

[재현기](./vite-plus-run.mjs)와 [fixture](./vite-plus-run-fixture.mjs)는 추적되지 않는 사전 입력 없이 필요한 실험 파일을 생성한다. 상태, 라우트, 해시가 기대와 다르면 0이 아닌 코드로 종료한다. 출력된 새 `.omo/issue-4801/run-*` 경로는 Git에서 제외되며, `summary.json`(절대 경로를 포함한 명령, 버전, 시간, 상태, 해시), 격리 workspace와 해석된 lockfile, 원본 `logs/*.stdout`·`logs/*.stderr`, 변경한 입력의 지문, 성공한 실행별 `logs/*.routes.json`을 담는다. 이는 로컬 평가 기록이며 CI 또는 릴리스 증거가 아니다.
