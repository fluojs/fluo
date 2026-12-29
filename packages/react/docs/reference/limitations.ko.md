# 현재 제한 사항

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./limitations.md)

공식 starter의 demo session과 process-local private product는 production authentication이나 durable storage가 아닙니다. [제품 수용 guide](../../../../docs/guides/react-product-acceptance.ko.md)는 원래 수치 FAIL/INCONCLUSIVE, 필수 correctness/stability/cleanup, 1시간 수용 soak와 scheduled 2시간 default를 구분합니다. 원래 수치 판정은 공개된 비차단 diagnostics이며, 증거 품질 실패와 Fluo measured/warmup error는 계속 차단 조건입니다. Physical mobile/tablet 검증은 #3906으로 유보되었으며 PASS가 아닙니다. [장시간 세션 guide](../../../../docs/guides/react-long-session-reliability.ko.md)와 실제 receipt를 확인하세요. Shipped code나 이 README만으로 현재 checkout의 제품 수용 통과를 판단할 수 없습니다.

현재 이 패키지가 제공하지 않는 것은 다음입니다.

- `useForm` 밖의 임의 mutation 뒤 자동 재검증. 이 mutation은 application이 결정한
  시점에 `router.invalidate()` 후 `router.refresh()`를 await하세요. 확인된 `useForm`
  save는 HTTP-approved follow-up을 자동 실행하며 background save는 coalesced fresh
  current-page read를 공유합니다. 공식 starter는 network/5xx 및 복구 가능한 매핑된
  import 실패를 보존하지만 low-level provider의 기본값은 document fallback입니다.
- stable RSC root 또는 `@fluojs/react/rsc` subpath. RSC는 명시적으로 불안정한
  `@fluojs/react/experimental/rsc` prototype에서만 제공합니다.
- 자동 `"use server"` transform/export discovery 또는 built-in Flight renderer/build plugin
- SPA document swapping, 일반 client data/loader cache, 자동 navigation prefetching
- Next.js App Router, TanStack route tree, Angular `Routes[]`, file-route scanner, React-owned
  `routes: []` table
- 자동 client bundle 생성
- versioned header/media/custom route 또는 selection provenance 없는 route의 href 생성.
  Unversioned 및 provenance-backed URI route는 지원합니다.
- filesystem scanning 또는 자동 manifest file discovery. 이미 로드한 manifest 값을 `@fluojs/react/vite`에 넘기세요.
- `bootstrapScriptContent`로 임의 data를 자동 serialize하는 기능
- `renderToPipeableStream(...)` 같은 Node 전용 `react-dom/server` pipeable stream root API
- Next.js-style segment `loading`, `error`, `notFound`, template 또는 layout ancestry semantic.
  `@SuspenseFallback(...)`은 SSR-descendant Suspense metadata만 제공합니다.
- generic page error-presentation policy 또는 page-local not-found renderer. Optional HTML은
  global/application HTTP representation이며 page ancestry나 matching semantic을 추가하지 않습니다.
