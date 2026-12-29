# 프록시 뒤의 속도 제한

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./proxies.md)

`createRateLimitMiddleware({ limit, windowMs })`는 기본적으로 별도의 프로세스 로컬 메모리 저장소를 소유합니다. 선택적인 `RateLimitStore.consume(key, { now, windowMs })` 기능은 창 초기화·재설정·증가를 원자적으로 수행하고 현재 요청을 포함하는 독립적인 `{ count, resetAt }` snapshot을 반환합니다. `now`와 `resetAt`은 epoch 밀리초이며 `windowMs`는 밀리초 단위 기간입니다. 첫 요청은 `now + windowMs`에 끝나는 창을 시작하고 `now >= resetAt`인 요청은 새 창을 시작합니다. 거절된 요청을 포함해 모든 요청을 세며 활성 창의 만료 시각을 연장하지 않습니다. `limit`를 초과한 count는 초 단위로 올림한 `Retry-After`와 표준 `TOO_MANY_REQUESTS` 본문을 포함하는 429를 만듭니다.

내장 저장소는 한 프로세스에서 소비를 동기적으로 수행하므로 동시 요청의 초기화나 증가를 잃지 않습니다. 별도 저장소·프로세스·재시작 사이에는 예산을 공유하지 않습니다. 사용자 저장소는 snapshot을 직접 또는 promise로 반환할 수 있습니다. 기존 저장소를 이관하려면 `get`, `set`, `increment(key)`, `evict(now)`를 유지하고 `consume`을 추가하세요. 미들웨어는 eviction 후 이를 우선 사용합니다. 분산 구현은 하나의 transaction이나 script 등으로 backend의 초기화·재설정·증가를 원자적으로 수행하고 호출자의 시간 기준으로 일관된 count와 만료 시각을 반환해야 합니다. 개별 읽기와 쓰기를 따로 await하는 순서는 원자적이지 않습니다.

`consume`이 없는 기존 저장소는 원래의 `evict` 후 `get` 및 `set`/`increment` fallback으로 계속 지원합니다. 이 fallback은 동시 요청을 직렬화하지 않습니다. 한 프로세스에서도 동시 초기화가 count를 덮어쓸 수 있고 별도의 backend 호출로는 프로세스 간 원자성을 보장할 수 없습니다. 동시 quota 강제에 의존하기 전에 `consume`을 추가하세요. 저장소 실패는 429로 바꾸거나 메모리로 조용히 전환하지 않고 그대로 전파합니다.

기본 메모리 저장소는 `maxKeys`로 live key 개수를 제한하며 기본값은 5,000입니다. `createRateLimitMiddleware({ limit, windowMs, maxKeys })` 또는 `createMemoryRateLimitStore({ maxKeys })`로 구성합니다. 값은 양의 safe integer이거나 상한을 끄는 `Number.POSITIVE_INFINITY`여야 하며, 잘못된 값은 `RangeError`를 던집니다. `maxKeys`를 사용자 `store`와 함께 지정하면 무시하지 않고 `TypeError`를 던집니다. 만료된 entry를 먼저 정리하므로 창이 끝나면 용량이 다시 생깁니다. 저장소가 가득 찬 동안 새 key의 요청은 같은 429 `TOO_MANY_REQUESTS` 응답과 가장 이른 live 만료 시각까지 남은 `Retry-After`로 거절되며, entry를 만들지 않고 count에도 포함되지 않습니다. 새 key에 새 예산을 주려고 활성 카운터를 축출하지 않으며 이미 추적 중인 key는 정상적으로 계속 셉니다. `consume`은 이 거절을 `{ count: Number.POSITIVE_INFINITY, resetAt }`으로 보고하고, legacy `set`이 용량이 찬 상태에서 새 key를 추가하면 저장소 실패로 전파되는 `RangeError`를 던집니다. 이는 기존 구성의 기본 동작을 바꿉니다. 이전에는 한 창 안의 5,000개를 넘는 서로 다른 live key도 각각 예산을 받았습니다. 사용자 저장소는 이 옵션으로 제한되지 않습니다.

`createRateLimitMiddleware(...)`는 기본적으로 어댑터가 snapshot한 직접 transport 주소로 클라이언트 식별자를 해석합니다. `Forwarded`, `X-Forwarded-For`, `X-Real-IP`를 신뢰하려면 명시적인 hop 수, address/CIDR 목록 또는 predicate를 `trustProxy`로 구성하세요. 직접 peer가 해당 policy를 만족하지 않으면 forwarded data는 무시되며, malformed `Forwarded` data는 direct transport identity로 fail-closed 됩니다.

```ts
import { resolveHttpConnection } from '@fluojs/http';

const connection = resolveHttpConnection(context.request, {
  trustProxy: ['10.0.0.0/8', '2001:db8:feed::/48'],
});
```

`connection`은 immutable이며 선택된 `clientAddress`, direct `remoteAddress`, 신뢰된 `proxyChain`, `protocol`, `secure`, `host`, `hostname`, `port`를 노출합니다. Fetch-only adapter는 Web `Request` contract가 direct address를 제공하지 않으므로 해당 값을 undefined로 둘 수 있습니다. adapter가 제공한 `connection` snapshot이나 명시적 header가 없는 fetch-style HTTPS `Request`는 peer, host, port를 갖지 않으며 `resolveHttpConnection(...)`은 URL에서 HTTPS, `secure`, host, port를 추론하지 않습니다. 기존 `trustProxyHeaders: true` 설정은 광범위한 compatibility 전용이며 새 deployment에는 권장하지 않습니다. deployment boundary는 `trustProxy`로 정확히 기술하세요. 두 설정 모두 해당 header를 다시 쓰는 proxy를 제어할 때만 사용해야 합니다. 어댑터가 신뢰 가능한 proxy chain과 raw socket identity를 모두 제공하지 않는다면 shared fallback bucket 대신 명시적인 `keyResolver`를 설정하세요.
