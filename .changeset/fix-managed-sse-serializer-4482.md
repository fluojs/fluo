---
"@fluojs/serialization": patch
---

Preserve managed SSE AsyncIterable sources in SerializerInterceptor so events reach the HTTP dispatcher with their original iterator receiver. Event payload filtering remains application-owned and must be applied explicitly before yielding.
