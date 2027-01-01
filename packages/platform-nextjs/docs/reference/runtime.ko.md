# Runtime contract

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./runtime.md)

- App Router Route Handlers와 Pages Router API Routes
- Next.js 16.x (peer `>=16.0.0 <17`)
- Node.js `^24.11.0 || ^26.0.0` 호스팅 전용; Edge Runtime 미지원
- 현재 체크아웃에서 어댑터 2.0.0을 패킹하면 `@fluojs/runtime` peer가 `workspace:^`에서 `^3.1.3`으로 변환됩니다.
- 출시 예정인 어댑터 3.x에는 Runtime 4.x가 필요합니다. 발행 후 [어댑터와 Runtime, 직접 사용하는 Fluo 패키지를 함께 업그레이드하세요](../../README.ko.md#설치). 두 peer 조건과 직접 의존성의 버전이 이미 맞으면 어댑터만 추가할 수 있습니다.
- Turbopack 전용 `next.config.ts`의 `withFluoNextBackend()`
- request-lazy dynamic backend module import
- App Router exports: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`
- Pages Router default `NextApiHandler` export와 `bodyParser: false`
- HTTP method 지원 범위는 Next.js routing으로 제한됩니다. Adapter는 이 host
  boundary를 넘어 `QUERY`나 다른 custom method 지원을 추가하지 않습니다
- Web-standard `Request`와 `Response`
- Raw WebSocket upgrade seam 없음
- Custom server 또는 process signal ownership 없음
- 기본 per-closure recipe는 catch-all bundle마다 별도 lazy application을 사용.
  명시적으로 같은 key의 `defineNextApplication`을 사용하는 소비자는 같은 JS
  global(`globalThis`) 안에서만 공유하며,
  [opt-in 계약](../guides/application-accessor.ko.md#process-local-application-accessor)을 따름.
  서로 다른 process, worker, serverless instance, JS global은 계속 격리됨

Application이 raw Node.js transport ownership, WebSocket upgrades, independently hosted backend를 요구하면 Fluo Node 또는 Fastify platform adapter를 사용하세요.
