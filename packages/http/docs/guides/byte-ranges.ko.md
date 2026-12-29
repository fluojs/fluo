# 바이트 범위 응답

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./byte-ranges.md)

`Uint8Array` 또는 `ArrayBuffer`를 반환하면 `GET`의 유효한 일반 응답 status가 `200`일 때만 RFC 단일 `bytes` 범위 응답이 자동으로 활성화됩니다. Route `successStatus` metadata는 handler가 설정한 status보다 우선하며, `403`을 포함한 모든 유효 non-200 status는 범위 slicing이나 `Content-Range` 없이 전체 응답을 유지합니다. 유효한 범위는 `206`, `Accept-Ranges: bytes`, `Content-Range`, 정확한 identity-byte `Content-Length`를 생성합니다. malformed 또는 multi-range field는 전체 representation으로 fallback하고, 충족 불가능한 범위는 `Accept-Ranges: bytes`, `Content-Range: bytes */<size>`, `Content-Length: 0`을 포함한 body 없는 `416`을 반환합니다. 지나치게 큰 십진수 end offset과 suffix length는 정밀도 손실 없이 representation 경계로 제한하며, 지나치게 큰 start, 역순 경계, 0 suffix는 계속 충족 불가능합니다. `HEAD`, `POST`, unsafe, custom method는 `Range`를 무시합니다.

portable `ReadableStream`에는 정확한 전체 크기와 함께 `createByteRangeResponse(...)`를 사용하세요. `HEAD`가 stream을 만들지 않아야 하면 factory를 전달합니다.

```ts
import { createByteRangeResponse } from '@fluojs/http';

return createByteRangeResponse(
  () => file.stream(),
  { contentType: 'image/png', size: file.size },
);
```

dispatcher는 먼저 일반 conditional request를 평가합니다. 그 다음 `If-Range`는 정확한 strong `ETag` 또는 선택된 `Last-Modified` date와 1초 정밀도에서 정확히 일치하는 HTTP date일 때만 partial response를 허용하며, 더 오래되거나 더 최신인 date를 포함한 그 외에는 전체 representation을 보냅니다. partial response는 range offset과 length를 보존하도록 identity byte를 유지하고 Node compression을 건너뜁니다. 선택된 encoded byte를 포함해 명시적 byte-range response와 정적 에셋에도 같은 규칙이 적용됩니다. Migration: 이제 `HEAD`는 모든 `Range` field를 무시하고 전체 representation metadata를 반환합니다. 정상적인 6 byte representation은 `200`, `Content-Length: 6`을 유지하며 `Content-Range`, body, stream factory 호출이 없습니다. 선택한 범위를 확인하려면 `GET`을 사용하세요. Conditional 및 bodyless status 결정은 유지됩니다. Byte, 정확한 size, filesystem resource는 애플리케이션이 소유합니다. `createByteRangeResponse(...)`는 file을 열거나, stat, seek, size 계산, close하지 않으며 multi-range response도 의도적으로 구성하지 않습니다.
