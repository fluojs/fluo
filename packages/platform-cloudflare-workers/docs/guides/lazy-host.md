# Host-Owned Lazy Application

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lazy-host.ko.md)

Use a `CloudflareWorkerApplicationHost` only when this isolate must own lazy
bootstrap, generation replacement, retry, and close/drain recovery. It is a
different capability from direct application creation, not a second Factory.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const worker = CloudflareWorkerApplicationHost.create(AppModule);

export default {
  fetch: worker.fetch,
};
```

## Close Ownership and Lazy Restart

Cloudflare Workers does not provide a host-invoked shutdown callback to the exported `fetch` handler. When migrating NestJS shutdown hooks, choose an application-owned close trigger. An out-of-band lifecycle trigger, running outside any `worker.fetch` invocation, may call `await worker.close()` directly. A management route handled inside the same `worker.fetch` invocation must return its current response without awaiting `close()`, then observe it with `executionContext.waitUntil(worker.close())` or an equivalent non-self-awaiting mechanism; otherwise `close()` waits for that active request to drain and reaches the shutdown timeout. Exporting `worker.fetch` alone does not arrange a close call.

`worker.close(signal?)` and `generation.close(signal?)` (on the result of
`worker.ready(...)`) share the host-owned shutdown of that generation. Calls
that overlap share the first signal and result of that attempt. As soon as
shutdown starts, even before
runtime shutdown hooks finish, both `worker.fetch` and previously extracted
`generation.fetch` return JSON `503` (`SERVICE_UNAVAILABLE`) for new HTTP and
WebSocket upgrade requests. Already admitted requests keep running. If close starts while a fetch
waits for bootstrap and bootstrap succeeds, that fetch returns `503` instead
of dispatching to the closing generation or following its replacement.

`worker.ready(...)` waits for shutdown rather than returning a closing
generation. After a timed-out close, the host waits for the original drain and then
resumes shutdown on the same application with the first signal. Only after
shutdown completes can readiness or a later `worker.fetch(...)` start a fresh
generation, rerun bootstrap hooks, and reconstruct singleton providers. For an
env-aware host, the replacement reuses the first configuration returned by the factory
without calling it again. A failed normal shutdown or failed recovery
blocks restart and is reported by readiness. The released generation's `fetch`
still returns `503` and its `close()` cannot affect a replacement. A successful
`worker.close()` is intentionally restartable; applications that need terminal
behavior must own and enforce it explicitly.

If bootstrap fails before the host obtains a running generation, every
`ready()`, `fetch(...)`, or `close()` already waiting for that attempt receives
the original error. A later `ready()` or `fetch(...)` can try bootstrap again;
there is no generation for a follow-up `close()` to clean up.

If closing an acquired generation fails outside the timeout recovery described
above, the host retains that generation. New `fetch(...)` calls return the same
JSON `503` shutdown response, and `ready()` rejects with the close error. Neither
retries cleanup. The next explicit `worker.close(signal?)` retries the same
application's close, and overlapping close callers share that attempt's result.
The runtime decides which cleanup work remains. Only a successful close allows
the next `ready()` or `fetch(...)` to bootstrap a new generation.
