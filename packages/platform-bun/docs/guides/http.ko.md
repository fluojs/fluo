# Early Hints 미지원

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http.md)

<a id="주요-패턴"></a>

Bun은 Fluo의 Web 표준 response facade를 사용하므로 `context.response.earlyHints`가 없습니다. 사용 전에 capability 존재 여부를 확인하세요. Adapter는 Early Hints를 조용히 무시하거나 early field를 final `Response`에 복사하지 않습니다. 애플리케이션 코드가 관찰 가능한 HTTP `103`을 emit해야 한다면 Node.js, Express, Fastify adapter를 사용하세요.

### 스트리밍 멀티파트 소비

애플리케이션 bootstrap에서 `multipart: { strategy: 'stream' }`을 설정하면 멀티파트 데이터를 점진적으로
받습니다. 멀티파트 route에서 `RequestContext.request.body`는 `AsyncIterableIterator<MultipartPart>`입니다.
field part는 `kind: 'field'`, `name`, `value`, `headers`를, file part는 `kind: 'file'`, `name`, `filename`,
`contentType`, `headers`, 그리고 `stream`의 single-consumer `ReadableStream<Uint8Array>`를 제공합니다. 다음
part를 요청하기 전에 각 file stream을 끝까지 소비하거나 cancel하세요.

Runtime route dispatch는 route를 위해 만든 iterator를 소유하며 handler가 끝난 뒤 자동으로 `return()`을 호출해
active source를 cancel하고 release합니다. Standalone `parseMultipartStream(...)` consumer는 이 책임을 직접
집니다. iterator를 끝까지 소비하거나 일찍 끝낼 때 `return()`을 호출하세요.

### 바이트 범위와 캐시 검증

Bun은 fetch dispatch를 통해 공유 `@fluojs/http` 단일 byte-range 및 `If-Range` contract를 보존합니다. Conditional-request 평가가 cache validator를 선택한 뒤 유효한 `Range: bytes=` 요청은 portable `206` identity-byte response를 만들고, `If-Range`는 선택된 validator를 재사용합니다. Malformed 또는 multi-range field는 전체 response를 유지하고 충족 불가능한 range는 body 없는 `416`을 만들며, `HEAD`는 stream을 소비하지 않고 GET metadata를 반영합니다.

### Filesystem 정적 에셋

Bun 지원 filesystem source를 portable middleware와 함께 사용하세요. `root`는 Vite client output처럼 파일이 들어 있는 기존 디렉터리여야 합니다. `app.listen()` 전에 Factory bootstrap의 middleware에 등록합니다.

```typescript
import { createStaticAssetsMiddleware } from '@fluojs/http';
import { BunHttpApplicationAdapter, createBunFileSystemAssetSource } from '@fluojs/platform-bun';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: BunHttpApplicationAdapter.create({ port: 3000 }),
  middleware: [createStaticAssetsMiddleware({
    prefix: '/assets',
    source: createBunFileSystemAssetSource({ root: './dist/client' }),
  })],
});
await app.listen();
```

Source는 검증한 파일을 snapshot으로 만든 뒤 정확한 byte, length, MIME type, strong `ETag`, `Last-Modified`를 반환하고 symlink를 통한 root 이탈도 거부합니다. 없는 파일은 이후 경로로 넘깁니다. 선택적인 `precompressed: true`는 request가 허용하는 `.br` 또는 `.gz` sibling을 고르고 `Vary: Accept-Encoding`을 설정합니다. 공유 middleware는 dotfile 및 trailing-slash index policy(기본값은 각각 `ignore`, 비활성), cache control, body 없는 `HEAD`, conditional `304`/`412`, 단일 range `206`/`416`, 요청 정리를 소유합니다.

안전한 filesystem open에는 macOS 또는 `/proc/self/fd`에 procfs가 mount된 Linux가 필요합니다. 이를 사용할 수 없는 환경에서는 root 이탈 방지 없이 경로를 제공하지 않고 실패합니다.
