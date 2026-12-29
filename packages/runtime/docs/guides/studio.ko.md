# Studio Devtools Bridge

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./studio.md)

`@fluojs/runtime`은 `process.env`를 직접 읽지 않고 live Studio snapshot과 request trace를 publish할 수 있습니다. `fluo dev --studio`는 기본 Node 경로로 유지됩니다. CLI가 sidecar를 시작하고 tokenized Studio config를 만든 뒤 앱이 runtime을 import하기 전에 주입합니다. Runtime은 주입된 field를 한 번씩 읽고 HTTP(S) endpoint를 검증한 후 freeze된 private snapshot을 유지하므로 legacy process-global이 나중에 변경되어도 instrumentation input은 바뀌지 않습니다.

Package integration은 `@fluojs/runtime/devtools`에서 `StudioDevtoolsRuntime`과 transport contract를 import하고, host가 소유한 bridge를 `FluoFactory.create(...)`, 또는 `FluoFactory.createApplicationContext(...)`의 `studioDevtools`로 전달할 수 있습니다. 명시적 bridge는 CLI injection보다 우선하며 process-global mutation이 필요하지 않습니다.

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

이 package는 transport-neutral seam을 publish하며 Bun, Deno, Cloudflare Workers sidecar 구현을 제공하지는 않습니다. Non-Node host는 소유자가 bridge와 executable host integration evidence를 제공한 경우에만 live Studio를 지원합니다. 그렇지 않으면 inspect/static artifact path를 사용하세요. Live route descriptor는 해당 route node의 정확한 `graphNodeId`를 포함합니다. Runtime은 기존 node-ID 형식을 유지하고 Studio는 이를 다시 구현하는 대신 명시적 correlation을 소비합니다. Request trace는 body, cookie, 전체 header를 의도적으로 제외하며, runtime은 local token이 Studio event history에 남지 않도록 publish 전에 trace `url`에서 query string과 fragment를 제거합니다. Failed-request event는 고정된 `Request failed` message만 사용하며 raw exception text, name, stack, cause, stringified value를 포함하지 않습니다.
