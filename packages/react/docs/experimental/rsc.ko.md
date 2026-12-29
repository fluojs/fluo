# Experimental RSC Prototype · RSC Graduation Policy

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./rsc.md)

## Experimental RSC Prototype

> **Experimental contract:** `@fluojs/react/experimental/rsc`는 명시적인 graduation issue가 RSC API를
> 안정화하기 전까지 변경될 수 있습니다. 이 API를 root package에서 import하거나 semver-stable React
> framework internal로 간주하지 마세요.

Prototype은 **정확히** `react@19.2.6`, `react-dom@19.2.6`, 그리고 같은 버전의 Flight renderer를
지원합니다. Version range와 canary version은 지원하지 않습니다. 애플리케이션이
`react-server-dom-webpack`을 선택한다면 같은 exact version으로 고정하세요. 이 package는 해당 renderer를
설치하거나 import하거나 감싸지 않습니다. Experimental RSC subpath를 사용하지 않는 애플리케이션을 위한
stable root peer range는 더 넓게 유지됩니다.

RSC endpoint를 활성화하기 전에 `inspectReactRscEnvironment(...)`를 호출하세요. React version이 하나라도
다르거나, runtime이 Web `ReadableStream`을 제공하지 않거나, application-owned build adapter가
client-reference manifest와 명시적인 server-to-client module map을 모두 제공하지 않으면 stable diagnostic을
반환합니다.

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

`createReactRscManifest(...)`는 초기 bundler-neutral module graph seam을 정의합니다. Client-reference key는
`{ id, chunks, name, async? }` metadata를 가리키고, 각 server module id는 export name을 해당
client-reference key에 매핑합니다. Helper는 defensive snapshot을 반환하고, 존재하지 않는 mapping target을
diagnostic으로 거부하며, file scan이나 bundle 생성을 수행하지 않습니다. 이 seam을 특정 React Flight
renderer manifest로 변환하는 일은 application build adapter의 책임입니다.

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

Flight encoding도 애플리케이션이 소유합니다. 선택한 renderer가 encoded text, byte 또는 Web
`ReadableStream<Uint8Array>`를 만든 뒤 일반 fluo HTTP controller나 React `@Path(...)` handler에서
`createReactFlightResponse(...)`를 반환하세요. 기존 dispatcher가 route metadata, middleware, guard,
interceptor, request scope, error, adapter response writing을 계속 소유합니다. Helper는 고정된
`text/x-component; charset=utf-8` content type만 추가하며 별도 router를 만들지 않습니다.

Streamed Flight payload도 stable SSR과 같은 lifecycle guarantee를 사용합니다. Response sink가 일찍 닫히거나
write/drain이 실패하면 완료되지 않은 reader를 정확히 한 번 cancel하고 lock을 해제하며, sink failure는 일반
HTTP error pipeline에 그대로 전달합니다.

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

RSC manifest와 Flight response helper 자체는 Flight encoder/decoder, Webpack 또는 Vite RSC plugin,
automatic module graph discovery, client bundle generation, file route, route segment, React-owned URL
matcher를 제공하지 않습니다. [Server Function transport](./server-functions.ko.md)는 같은 불안정 subpath에 별도로 opt-in하는
prototype입니다.

## RSC Graduation Policy

`@fluojs/react/rsc`는 현재 export되지 않습니다. Canonical
[React RSC graduation policy](../../../../docs/contracts/react-rsc-graduation.ko.md)는 experimental API를
안정화하기 전에 필요한 evidence를 기록합니다. 여기에는 exact React/renderer compatibility, versioned
manifest 및 Server Function transport contract, browser/server bundle separation, SSR/CSR/prerendering
behavior, hydration mismatch 및 error recovery, private/auth/cookie-bearing data의 safe transfer rule,
HTTP route ownership, #2506 navigation isolation, executable runtime/bundler coverage, bilingual docs,
Changesets release evidence가 포함됩니다.

모든 gate가 승인되면 `@fluojs/react/rsc`가 canonical implementation이 되고
`@fluojs/react/experimental/rsc`는 문서화된 deprecation window 동안 테스트되는 re-export로 남습니다.
Stable package root는 계속 RSC-free입니다. 현재 정책은 graduation을 blocked로 표시하므로 이 문서 변경은
stable subpath를 추가하지 않고 deprecation window도 시작하지 않습니다.
