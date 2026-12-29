# Host가 소유하는 lazy 애플리케이션

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./lazy-host.md)

이 isolate가 lazy bootstrap, generation 교체, retry, close/drain recovery를
소유해야 할 때만 `CloudflareWorkerApplicationHost`를 사용하세요. 이는 직접
애플리케이션 생성과 다른 capability이며 두 번째 Factory가 아닙니다.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const worker = CloudflareWorkerApplicationHost.create(AppModule);

export default {
  fetch: worker.fetch,
};
```

## close 소유권과 lazy 재시작

Cloudflare Workers는 exported `fetch` 핸들러에 host가 호출하는 shutdown callback을 제공하지 않습니다. NestJS shutdown hook을 마이그레이션할 때는 application-owned close trigger를 선택하세요. `worker.fetch` 호출 밖에서 실행되는 out-of-band lifecycle trigger는 `await worker.close()`를 직접 호출할 수 있습니다. 같은 `worker.fetch` 호출 안에서 처리되는 management route는 `close()`를 await하지 않고 현재 response를 반환한 뒤 `executionContext.waitUntil(worker.close())` 또는 동등한 non-self-awaiting mechanism으로 close를 관찰해야 합니다. 그렇지 않으면 `close()`가 자기 자신의 active request drain을 기다리다 shutdown timeout에 도달합니다. `worker.fetch`만 export한다고 해서 close 호출이 마련되지는 않습니다.

`worker.close(signal?)`와 `worker.ready(...)`가 반환한 `generation.close(signal?)`는
해당 generation에 대해 host가 소유하는 동일한 종료 경로를 사용합니다. 같은 종료
시도에 합류한 호출은 첫 호출의 signal과 결과를 공유합니다. 종료가 시작되면 runtime shutdown hook이 아직 끝나지
않았더라도 `worker.fetch`와 미리 추출한 `generation.fetch`는 새 HTTP 및 WebSocket
upgrade 요청에 JSON `503`(`SERVICE_UNAVAILABLE`)을 반환합니다. 이미 수락한 요청은
계속 실행됩니다. fetch가 bootstrap을 기다리던 중 close가 시작되고 bootstrap이
성공하면, 종료 중인 generation이나 그 대체 generation으로 요청을 넘기지 않고
`503`을 반환합니다.

`worker.ready(...)`는 종료 중인 generation을 반환하지 않고 종료가 끝날 때까지
기다립니다. 종료가 timeout되면(timed-out close) host는 원래 drain이 끝날 때까지 기다린 뒤 같은
application의 종료를 최초 signal로 재개합니다. 종료를 완료해야 readiness나 이후
`worker.fetch(...)`가 새 generation을 시작해 bootstrap hook을 다시 실행하고 singleton
provider를 다시 생성할 수 있습니다. Env-aware host는 처음 반환된 configuration을
재사용하며 factory를 다시 호출하지 않습니다. 일반 종료나 recovery에 실패하면
재시작을 차단하고 readiness에 실패를 전달합니다. 해제된 generation의 `fetch`는 계속
`503`을 반환하며, 그 generation의 `close()`는 대체 generation에 영향을 주지 않습니다.
성공한 `worker.close()`는 의도적으로 재시작 가능합니다. Terminal behavior가 필요한
application은 해당 상태를 명시적으로 소유하고 강제해야 합니다.

Host가 실행 중인 generation을 얻기 전에 bootstrap이 실패하면, 같은 시도를
기다리던 `ready()`, `fetch(...)`, `close()` 호출은 원래 오류를 받습니다. 이후
`ready()`나 `fetch(...)`는 bootstrap을 다시 시도할 수 있으며, 후속 `close()`가
정리할 generation은 없습니다.

위에서 설명한 timeout recovery 이외의 오류로 확보한 generation의 종료가 실패하면,
host는 해당 generation을 보존합니다. 새 `fetch(...)`는 동일한 JSON `503` shutdown
response를 반환하고 `ready()`는 종료 오류로 reject됩니다. 두 호출 모두 정리를
재시도하지 않습니다. 다음 명시적 `worker.close(signal?)`가 같은 application의
close를 다시 호출하며, 겹치는 close 호출은 해당 시도의 결과를 공유합니다.
어떤 정리 작업이 남았는지는 runtime이 결정합니다. 종료가 성공한 뒤에만 다음
`ready()`나 `fetch(...)`가 새 generation을 bootstrap할 수 있습니다.
