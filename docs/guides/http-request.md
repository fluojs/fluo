# HTTP routing, guards and responses

[한국어](./http-request.ko.md)

A controller prefix can contain parameters, as in `@Controller('/posts/:postId/comments')`; Fluo does not provide a parent/child Controller nesting API. Use `@Route` for a custom method such as `QUERY`. `ALL` is a wildcard, not a way to handle `CONNECT` tunneling or declare custom OpenAPI operations.

Guards run before DTO binding and receive one context:

```ts
import { type GuardContext } from '@fluojs/http';

export class TenantHeaderGuard {
  canActivate(context: GuardContext) {
    return typeof context.requestContext.request.headers['x-tenant'] === 'string';
  }
}
```

Use `FrameworkRequest.isAborted()` when an adapter cannot allocate a cancellation signal. The synchronous-only fallback for hosts without async context storage does not propagate through application-owned asynchronous work. The fast path preserves transient controller identity. During managed SSE cancellation, an interrupted `waitForDrain()` must not strand the iterator or request scope.

## Framework-Managed vs Handler-Owned Responses

For WebSocket upgrades, Node guards receive a native request (`request.headers.authorization`); Bun and Workers use `request.headers.get('authorization')`. For room broadcasts, `WebSocketRoomService` is an interface, not an injection token. Use `@Inject(NodeWebSocketGatewayLifecycleService)` on Node or the runtime-specific token on Bun and Workers. The Node backpressure policy does not extend to fetch-style runtimes.

Once the response is committed, the serializer returns the value it received from `next.handle()` unchanged. Other interceptors may still transform the chain result; the dispatcher skips a second success-response write.
