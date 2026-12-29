# Runtime contract

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./runtime.md)

- App Router Route Handlers와 Pages Router API Routes
- Next.js 16.x (peer `>=16.0.0 <17`)
- Node.js `>=24.11.0 <27` hosting 전용; Edge Runtime 미지원
- `@fluojs/runtime` peer `>=3.0.0 <4`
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
