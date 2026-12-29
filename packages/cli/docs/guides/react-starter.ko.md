# React starter session composition · Progressive native HTTP forms

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./react-starter.md)

## React starter session composition

`fluo new my-react-app --starter react-vite-ssr`로 SSR/hydration과 Vite 개발 환경을 갖춘 React 앱을 생성합니다. `/catalog/session`의 sign-in과 `/catalog/session/products`의 authenticated CRUD, `/catalog/background`의 native `useForm` 작업은 HTTP/typegen/`Link`/`useForm` 사용 예제입니다. Queue, persistence, idempotency는 애플리케이션 책임이며 demo session과 process-local product는 production auth나 durable storage가 아닙니다.

실제 실행 receipt와 correctness/stability/cleanup 조건, 원래 수치 FAIL/INCONCLUSIVE, 1시간 수용 soak와 scheduled 2시간 default, PASS가 아닌 physical device 유보(#3906)는 [제품 수용 guide](../../../../docs/guides/react-product-acceptance.ko.md)에 있습니다. 수치 판정은 공개된 비차단 diagnostics이며 증거 품질 실패와 Fluo measured/warmup error는 계속 차단합니다. Generated `tests/background-interactions.spec.ts`의 listener started/release/cleaned barrier는 `FLUO_REACT_FORM_TEST_SERVER=1` test entry에서만 활성화되며 정상 startup에는 fault route를 설치하지 않습니다. 기존 앱의 form 이전은 [form migration](../../../../docs/getting-started/migrate-react-progressive-forms.ko.md)을 따르세요.

Generated React Vite starter의 `/catalog/session` fixture는 일반 HTTP origin/CSRF
보호 login/logout/permissions handler와 기존 provider/router session barrier를
사용합니다. Authentication SDK가 아닌 demo입니다.
명시적 `ReactModule.formResult({ ..., session })`는 브라우저의 `Set-Cookie` 접근에
의존하지 않습니다. 통지 경로는 `router.sessionChanged` 하나이며 prefetch-scope만
바꾸는 동작은 session boundary가 아닙니다.
앱은 기존 session-aware resource subtree에서 실제 MessageChannel operation과 effect
cleanup을 소유합니다. JavaScript 없이도 native POST/303/GET을 유지합니다.
`tests/session-transition.spec.ts`는 dev/production의 shipped runtime을 검증합니다.
[Migration](../../../../docs/getting-started/migrate-react-session-composition.ko.md)은 기존 consumer의
변경과 제한된 saved JSON 경계를 설명합니다.

## Progressive native HTTP forms

[Progressive form 계약](../../../../docs/contracts/react-progressive-forms.ko.md)은 기존 provider의 `useForm`과 root의
`ReactModule.formResult`를 하나의 native HTTP 경로로 연결합니다. DTO/guard/interceptor,
request scope, status/error는 HTTP가 계속 소유하며 native POST/303/GET을 유지합니다.
`saved`와 follow-up read 실패, validation/auth와 uncertain persistence를 구분하고
`retryRead()`는 GET만 수행합니다. busy activation은 skip하며 자동 POST retry/replay는 없습니다.
자동 form refresh는 다른 form의 input/error/focus와 shell을 유지하고 기존 명시적
`useRouter().refresh()`의 승인 후 page reset 의미는 바꾸지 않습니다.

## Navigation permission

Catalog 편집 화면에서 **Protect edits**를 켠 뒤 기존 `useForm` 입력을 수정하거나 제출합니다. 하나의 `useNavigationGuard` 결정 UI에서 **Stay here** 또는 **Proceed with navigation**을 선택합니다. Stay는 목적지 HTTP와 form 취소 없이 초안을 보존합니다. 승인 후 fresh HTTP가 목적지를 확정합니다. Pending POST 취소는 서버 rollback이 아니며 logout/401/403은 열린 결정부터 철회합니다. JS-disabled/native submit은 그대로입니다.

[Guard migration](../../../../docs/getting-started/migrate-react-navigation-guards.ko.md)과 [owning 계약](../../../../docs/contracts/react-navigation-payload.ko.md#navigation-permission)을 참고하세요.
