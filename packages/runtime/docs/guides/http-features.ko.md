# 스트리밍 멀티파트 소비 · Optional Early Hints capability

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http-features.md)

## 스트리밍 멀티파트 소비

큰 업로드 파일을 `Uint8Array`로 실체화하지 않고 standalone raw `Request` 또는 request-like body에서
소비할 때는 `@fluojs/runtime/web`의 `parseMultipartStream(...)`을 사용하세요. 기존
`parseMultipart(...)` API는 명시적인 buffered mode로 유지됩니다. 요청마다 정확히 하나의 mode를
선택해야 하며, 같은 body를 buffered와 streaming으로 함께 파싱하면
`MultipartBodyConsumedError`로 reject됩니다.

```typescript
import {
  parseMultipartStream,
  type MultipartFilePart,
} from '@fluojs/runtime/web';

for await (const part of parseMultipartStream(request, {
  maxFieldSize: 1 * 1024 * 1024,
  maxFields: 20,
  maxFiles: 4,
  maxFileSize: 20 * 1024 * 1024,
  maxHeaderSize: 8 * 1024,
  maxTotalSize: 25 * 1024 * 1024,
})) {
  if (part.kind === 'field') {
    continue; // part.name 및 part.value
  }

  const file: MultipartFilePart = part;
  await store(file.stream); // 다음 part를 읽기 전에 끝까지 소비하거나 cancel
}
```

Node.js, Express, Fastify, Web 애플리케이션 dispatch에서는 bootstrap의
`multipart.strategy: 'stream'`으로 opt in하세요. route는 `RequestContext.request.body`에서 같은
`AsyncIterable<MultipartPart>`를 받으며, adapter dispatch는 route가 소비하기 전 iterator만 만들고
pull 또는 buffering을 수행하지 않습니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    multipart: {
      strategy: 'stream',
      maxTotalSize: 25 * 1024 * 1024,
    },
  }),
  logger: createConsoleApplicationLogger(),
});

@Controller('/uploads')
class UploadController {
  @Post('/')
  async upload(_input: undefined, context: RequestContext) {
    for await (const part of context.request.body as AsyncIterable<MultipartPart>) {
      // 다음 part로 진행하기 전에 각 file stream을 소비합니다.
    }
  }
}
```

Streaming mode에는 제한된 field/header 기본값이 적용됩니다. Buffered `parseMultipart(...)`는
`maxFieldSize`, `maxFields`, `maxHeaderSize`를 명시할 때만 해당 제한을 적용하여 기존 field/header
acceptance를 유지합니다.

`MultipartFilePart.stream`은 parser가 제어하는 backpressure를 가진 Web
`ReadableStream<Uint8Array>`입니다. Complete request가 도착하기 전에 file body를 yield하며,
active file stream이 다음 chunk를 필요로 할 때만 요청 chunk를 읽습니다. File stream cancel, request
abort, parser failure, 모든 size/count/header limit은 active source를 cancel하고 parser를 해제합니다.
Parser는 native Fetch `Request`와 native async-iterable Node/Express/Fastify request stream을 직접 또는
`MultipartRequestLike` wrapper로 받으며 adapter-native multipart object나 temporary-file API를 노출하지 않습니다.

## Optional Early Hints capability

Runtime은 adapter가 소유하는 optional `context.response.earlyHints` capability를 보존하면서 이를 필수 response method surface로 만들지 않습니다. Node.js, Express, Fastify response는 writer를 제공하고 Web 표준 response factory는 이를 생략하므로 Bun, Deno, Workers, custom Fetch host가 unsupported임을 사용 전에 감지할 수 있습니다. Early write는 final status, header, body, commit ownership과 독립적입니다. 자세한 내용은 [`@fluojs/http` Early Hints 계약](../../../http/docs/guides/early-hints.ko.md#early-hints)을 참고하세요.

## Conditional request bootstrap

Runtime bootstrap은 `@fluojs/http`의 `conditionalRequest` option을 받습니다. Resolver는 명시적인 representation 존재 여부와 optional validator를 반환하며 middleware와 guard 뒤, interceptor와 controller 호출 전에 실행됩니다. Resolver shape, RFC 9110 precedence, `HEAD` 규칙은 [`@fluojs/http` Conditional Requests 계약](../../../http/docs/guides/conditional-requests.ko.md#conditional-requests)을 참고하세요.

## Access log observer

`createAccessLogObserver(...)`를 bootstrap `observers` option으로 전달하면 portable request lifecycle record를 애플리케이션 소유 structured logging으로 라우팅할 수 있습니다. Observer는 native adapter에서도 complete fallback path를 선택해 dispatcher lifecycle을 보존합니다. Trusted client identity와 header allowlist 요구사항은 [`@fluojs/http` Access logging 계약](../../../http/docs/guides/observability.ko.md#access-logging)을 참고하세요.

## Framework-managed response와 handler-owned response

일반 request path는 framework-managed 방식입니다. Handler가 값을 반환하면 interceptor가 그 값을 변환할 수 있고, runtime response writer가 최종 결과를 commit합니다. `@fluojs/serialization`의 `SerializerInterceptor`가 반환 DTO에 적용되는 경로도 이 경로입니다.

고급 handler는 `RequestContext.response.send(...)`, `redirect(...)`, 또는 수동 streaming helper를 호출해 response ownership을 직접 가질 수 있습니다. Response가 commit되면 `SerializerInterceptor`는 등록된 경우 serialization을 우회하고 `next.handle()`에서 받은 값을 그대로 반환합니다. 이 동작이 chain 결과를 고정하지는 않으므로 다른 interceptor는 chain 결과를 계속 변환할 수 있습니다. 이와 별개로 dispatcher는 commit된 response를 확인하고 두 번째 success-response write를 건너뛰므로 최종 interceptor-chain 결과를 쓰지 않습니다. 따라서 직접 응답을 쓰는 코드는 commit 전에 안전한 최종 payload를 만들어야 하며 serializer가 이후에 형태를 바꿀 수 없습니다.
