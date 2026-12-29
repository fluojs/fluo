# Bounded Body Parsing

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./body-parser.md)

`CloudflareWorkerAdapterOptions`는 runtime Web factory의 HTTP 소유 `bodyParser`
정책을 상속합니다. `CloudflareWorkerHttpApplicationAdapter.create(...)`와 host
configuration은 `'text'`, `'default'`, 사용자 callback을 받으며 생략하면 기존 MIME
기반 파싱과 limit을 유지합니다.

```typescript
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';

const adapter = CloudflareWorkerHttpApplicationAdapter.create({
  bodyParser: 'text', maxBodySize: 1_048_576, rawBody: true,
});
```

Header와 native Request identity를 보존하고 runtime clone 경로는 원본 body를 읽을
수 있게 남깁니다. Multipart는 독립적으로 유지합니다. 파싱은 HTTP middleware/guard보다
먼저이므로 text만으로 인증 순서를 보장하지 않습니다. Callback 위임, 오류, 빈 body,
cancellation 협력은 [HTTP 계약과 matrix](../../../http/docs/reference/body-parser.ko.md#bounded-body-parser-policy)를
참고하세요. [`src/body-parser.test.ts`](../../src/body-parser.test.ts)는 공통 wire fixture로 실제 adapter를 실행하고
`waitUntil` lifecycle을 관찰합니다. 로컬 Web conformance이며 deployed Cloudflare isolate
테스트를 했다는 주장은 아닙니다.
