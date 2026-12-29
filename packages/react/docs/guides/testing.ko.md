# Consumer Testing Loop

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./testing.md)

기존 React, HTTP, testing, TypeScript, browser seam을 하나의 layered consumer loop로 사용하세요. 반복 setup은
일반 fixture로 이미 격리할 수 있고 request test의 대상은 real dispatcher여야 하므로 React-specific testing
helper를 추가할 필요가 없습니다.

1. **Render-policy unit**: Pure policy 및 metadata helper를 직접 호출합니다. Browser bootstrap 없이
   broad-to-specific layout order, nearest fallback 또는 metadata precedence, configuration diagnostic을 검증합니다.
2. **Request dispatch**: 작성한 module을 `Test.createApp({ rootModule })`로 만들고 explicit `@Path(...)` route를
   `app.request(...).send()`로 요청한 뒤 `finally`에서 app을 닫습니다. Direct `ReactElement` return과
   missing-renderer diagnostic을 포함해 real HTTP dispatcher, request scope, response ownership, application
   renderer를 함께 검증합니다.
3. **Generated-route compilation**: Bootstrapped `HandlerDescriptor` catalog에서 generate하고 positive/negative
   consumer fixture에 TypeScript를 실행하며 CI에서 `fluo typegen ... --check`를 실행합니다. Positive fixture는
   known route id와 complete param을 사용하고 negative fixture는 unknown id, missing/extra param 및 stale,
   malformed, missing, unsupported-version artifact를 검증합니다.
4. **Hydration**: 같은 application component를 server에서 render하고 `hydrateRoot(...)`로 hydrate합니다.
   Positive fixture는 diagnostic 없이 interaction이 동작해야 합니다. 의도적으로 mismatch한 fixture는
   `onRecoverableError`를 capture해 mismatch reporting 자체의 regression을 막습니다.
5. **Production browser 및 progressive enhancement**: Build asset을 대상으로 Playwright를 실행하고
   console/page error에서 실패하게 합니다. 별도 `javaScriptEnabled: false` context에서 native form을 일반
   `POST` → `303` → `GET` flow로 submit합니다.

Executable reference는 [`src/render-policy.test.ts`](../../src/render-policy.test.ts), [`src/direct-page-return.test.ts`](../../src/direct-page-return.test.ts),
[`packages/cli/src/commands/typegen-navigation.test.ts`](../../../cli/src/commands/typegen-navigation.test.ts), [`integration-apps/react-vite-ssr/src/app.test.ts`](../../../../integration-apps/react-vite-ssr/src/app.test.ts),
[`integration-apps/react-vite-ssr/src/hydration.test.ts`](../../../../integration-apps/react-vite-ssr/src/hydration.test.ts),
[`integration-apps/react-vite-ssr/tests/production-hydration.spec.ts`](../../../../integration-apps/react-vite-ssr/tests/production-hydration.spec.ts)입니다.
