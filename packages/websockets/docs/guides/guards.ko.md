# pre-upgrade guard와 기본 제한값

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./guards.md)

`NodeWebSocketModule.forRoot(...)`를 사용하면 핸드셰이크 전에 익명 업그레이드를 거절하고, 공통 연결/페이로드 제한을 조정할 수 있습니다.

```typescript
import { UnauthorizedException } from '@fluojs/http';

NodeWebSocketModule.forRoot({
  limits: {
    maxConnections: 500,
    maxPayloadBytes: 65_536,
  },
  upgrade: {
    guard(request) {
      const authorization = request.headers.authorization;

      if (authorization !== 'Bearer demo-token') {
        throw new UnauthorizedException('Authentication required.');
      }
    },
  },
});
```

옵션을 생략하면 `@fluojs/websockets`는 동시 연결 수, inbound payload 크기, pending message buffer, shutdown cleanup에 bounded default를 적용합니다. 기본값은 `maxConnections: 1000`, `maxPayloadBytes: 1 MiB`, `buffer.maxPendingMessagesPerSocket: 256`, `shutdown.timeoutMs: 5000`, Node heartbeat interval `30s`, Node backpressure `maxBufferedAmountBytes: 1 MiB`와 drop behavior입니다. 또한 server-backed Node listener는 `heartbeat.enabled`를 명시적으로 `false`로 두지 않는 한 heartbeat timer를 활성화합니다. Node shutdown은 terminal admission gate를 설정하고 upgrade guard가 없는 경우까지 포함해 일치하는 upgrade를 `ws`에 넘기기 직전에 gate를 다시 확인합니다. 애플리케이션 shutdown 시 추적 중인 websocket 클라이언트를 닫고, `shutdown.timeoutMs` 범위 안에서 `@OnDisconnect()` cleanup이 마무리될 수 있도록 bounded 기회를 제공합니다. 해결되지 않은 cleanup은 shutdown을 무기한 막지 않고 해당 timeout 안에서 로그로 남습니다. 모든 runtime은 queue된 disconnect cleanup이 settle될 때까지 connection별 lifecycle state를 유지하므로, shutdown 직전에 client close가 queue한 `@OnDisconnect()`도 같은 bounded drain에 포함됩니다. 공식 fetch-style runtime module(`@fluojs/websockets/bun`, `@fluojs/websockets/cloudflare-workers`)은 `Request` typed upgrade guard를 노출하며, 애플리케이션 shutdown 중 동일한 bounded close와 disconnect cleanup 동작을 제공합니다. Bun, Cloudflare Workers는 shutdown 중에도 adapter-owned binding을 유지하므로 host가 request routing 소유권을 보존하고 새 upgrade에는 runtime의 terminal response를 반환합니다. Terminal socket error 또는 room broadcast send 실패가 발생하면 fetch-style socket을 code `1011`로 닫고 `@OnDisconnect()` cleanup을 완료합니다. Cloudflare Workers 애플리케이션 shutdown 중 새 upgrade 시도는 HTTP dispatch로 넘어가지 않고 JSON `503` shutdown response로 거절됩니다.

`@fluojs/websockets/node` guard는 Node의 `IncomingMessage`를 받습니다. Fetch-style subpath는 Web standard `Request`를 받으므로, 재사용 가능한 옵션 객체를 작성할 때는 subpath별 `WebSocketModuleOptions` 타입을 선택하세요. Guard는 `true`, `undefined`, 또는 return 없음으로 upgrade를 허용하고, `false` 또는 `{ status, body? }` 형태의 `WebSocketUpgradeRejection`으로 거절하거나 `UnauthorizedException` 같은 `HttpException` 계열 오류를 throw할 수 있습니다. Throw된 HTTP exception은 socket이 accept되기 전에 동일한 pre-handshake rejection response로 변환됩니다.
