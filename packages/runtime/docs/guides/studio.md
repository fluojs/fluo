# Studio Devtools Bridge

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./studio.ko.md)

`@fluojs/runtime` can publish live Studio snapshots and request traces without reading `process.env` directly. `fluo dev --studio` remains the default Node path: the CLI starts the sidecar, creates tokenized Studio config, and injects it before the app imports runtime. Runtime reads those injected fields once, validates the HTTP(S) endpoint, and keeps a frozen private snapshot, so later mutation of the legacy process-global cannot change instrumentation inputs.

Package integrations can instead import `StudioDevtoolsRuntime` and its transport contracts from `@fluojs/runtime/devtools`, then pass a host-owned bridge through `studioDevtools` to `FluoFactory.create(...)`, or `FluoFactory.createApplicationContext(...)`. An explicit bridge takes precedence over CLI injection and needs no process-global mutation:

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { StudioDevtoolsRuntime } from '@fluojs/runtime/devtools';

const studioDevtools = new StudioDevtoolsRuntime({
  appId: 'my-bun-app',
  runtime: 'bun',
  transport: { publish: (event) => hostStudioTransport.send(event) },
});

const app = await FluoFactory.create(AppModule, { studioDevtools });
```

This package publishes a transport-neutral seam, not Bun, Deno, or Cloudflare Workers sidecar implementations. A non-Node host is live-Studio supported only when its owner supplies a bridge and executable host integration evidence; otherwise use the inspect/static artifact path. Live route descriptors include the exact `graphNodeId` of their route node; Runtime retains the existing node-ID format while Studio consumes this explicit correlation instead of reproducing it. Request traces intentionally omit bodies, cookies, and full headers, and runtime strips query strings/fragments from the trace `url` before publishing events so local tokens are not copied into Studio event history. Failed-request events use only the fixed `Request failed` message and never include raw exception text, names, stacks, causes, or stringified values.
