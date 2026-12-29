# Experimental RSC Prototype · RSC Graduation Policy

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rsc.ko.md)

## Experimental RSC Prototype

> **Experimental contract:** `@fluojs/react/experimental/rsc` can change before an explicit
> graduation issue makes any RSC API stable. Do not import these APIs from the root package or treat
> them as semver-stable React framework internals.

The prototype supports **exactly** `react@19.2.6`, `react-dom@19.2.6`, and a matching Flight renderer
version. Version ranges and canary versions are not supported. If an application selects
`react-server-dom-webpack`, pin it to the same exact version; this package does not install, import,
or wrap that renderer. The stable root peer range remains broader for applications that do not use
the experimental RSC subpath.

Call `inspectReactRscEnvironment(...)` before enabling an RSC endpoint. It reports stable diagnostics
when any React version differs, the runtime does not provide Web `ReadableStream`, or the
application-owned build adapter does not provide both the client-reference manifest and explicit
server-to-client module map.

```ts
import {
  REACT_RSC_SUPPORTED_VERSION,
  inspectReactRscEnvironment,
} from '@fluojs/react/experimental/rsc';

const support = inspectReactRscEnvironment({
  reactVersion: '19.2.6',
  reactDomVersion: '19.2.6',
  flightRendererVersion: REACT_RSC_SUPPORTED_VERSION,
  runtime: { name: 'node', webStreams: typeof ReadableStream !== 'undefined' },
  build: {
    name: 'application-rsc-build',
    clientReferenceManifest: true,
    serverClientModuleMap: true,
  },
});
```

`createReactRscManifest(...)` defines the initial bundler-neutral module graph seam. Client-reference
keys resolve to `{ id, chunks, name, async? }` metadata. Each server module id maps export names back
to those client-reference keys. The helper returns a defensive snapshot, rejects unknown mapping
targets with diagnostics, and never scans files or generates bundles. Translating this seam into a
specific React Flight renderer manifest remains the application build adapter's responsibility.

```ts
import { createReactRscManifest } from '@fluojs/react/experimental/rsc';

const manifest = createReactRscManifest({
  clientReferences: {
    Counter: {
      id: 'client:counter',
      chunks: ['assets/counter.js'],
      name: 'Counter',
    },
  },
  serverClientModuleMap: {
    'server:dashboard': {
      Counter: 'Counter',
    },
  },
});
```

The application also owns Flight encoding. Return `createReactFlightResponse(...)` from an ordinary
fluo HTTP controller or React `@Path(...)` handler after the selected renderer has produced encoded
text, bytes, or a Web `ReadableStream<Uint8Array>`. The existing dispatcher still owns route
metadata, middleware, guards, interceptors, request scopes, errors, and adapter response writing;
the helper adds the fixed `text/x-component; charset=utf-8` content type and does not create a
parallel router.

Streamed Flight payloads use the same lifecycle guarantee as stable SSR: an early response-sink
close or a failed write/drain cancels the unfinished reader exactly once, releases its lock, and
preserves the sink failure for the ordinary HTTP error pipeline.

```ts
import { Controller, Get } from '@fluojs/http';
import { createReactFlightResponse } from '@fluojs/react/experimental/rsc';

@Controller('/rsc')
class RscController {
  @Get('/dashboard')
  dashboard() {
    const payload = applicationFlightRenderer.render({ page: 'dashboard' });
    return createReactFlightResponse(payload);
  }
}
```

The RSC manifest and Flight response helpers do not provide a Flight encoder/decoder, a Webpack or
Vite RSC plugin, automatic module graph discovery, client bundle generation, file routes, route
segments, or a React-owned URL matcher. The [Server Function transport](./server-functions.md) is a separate opt-in
prototype on the same unstable subpath.

## RSC Graduation Policy

`@fluojs/react/rsc` is not currently exported. The canonical
[React RSC graduation policy](../../../../docs/contracts/react-rsc-graduation.md) records the evidence that
must exist before the experimental APIs can become stable: exact React/renderer compatibility,
versioned manifest and Server Function transport contracts, browser/server bundle separation,
SSR/CSR/prerendering behavior, hydration mismatch and error recovery, safe transfer rules for
private/auth/cookie-bearing data, HTTP route ownership, #2506 navigation isolation, executable
runtime/bundler coverage, bilingual docs, and Changesets release evidence.

When every gate is approved, `@fluojs/react/rsc` becomes the canonical implementation while
`@fluojs/react/experimental/rsc` remains a tested re-export for the documented deprecation window.
The stable package root remains RSC-free. The policy currently marks graduation as blocked, so this
documentation change neither adds the stable subpath nor starts the deprecation window.
