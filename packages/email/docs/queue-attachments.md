# Queue attachments

[All topics](./README.md) · [Related section](./guides/bulk-delivery.md#queue-backed-bulk-delivery) · [한국어](./queue-attachments.ko.md)

## JSON projection and binary encoding

- Both producers follow the original notification, payload, attachment-array, and attachment JSON projections before deciding which selected attachment content needs encoding. They do not scan discarded attachments, and native content selected by a projection is encoded even when the raw input has only string content. Each `toJSON` receives its original receiver and JSON key once per occurrence. Existing string and no-attachment JSON behavior is preserved; opaque metadata and template data remain on their original JSON path.
- Only native content remaining in the selected attachment is encoded. Default native attachments retain their public `filename` and `contentType` values, including getters; a custom projection's omitted fields are not restored from the original input. Native `Uint8Array` recognition works across realms and uses its internal typed-array brand and length, ignoring shadowed `byteLength`/`length`, custom iterators, and spoofed symbol tags. Projections must still produce a deliverable email envelope and supported attachment values; invalid shapes are not repaired, and projection errors propagate. The private wire format remains `{ bytes: number[] }`.

## Stored jobs and worker handoff

- Before deploying, stop existing producers and check for stored legacy binary jobs and decide how to handle them. Operators must recover and re-enqueue those jobs from the original attachments or otherwise resolve them. This fix does not automatically restore binary payloads previously stored as plain objects or migrate the stored queue.
- The worker rejects unsupported legacy numeric-key content and malformed wire payloads with `EmailMessageValidationError` before any transport call. Internal wire content must contain only a `bytes` array of integer values from 0 to 255; `{ bytes: [] }` remains a valid empty attachment. Native `Uint8Array` content takes precedence over any user-defined `bytes` property. Direct `worker.handle({ notification, queuedAt })` calls remain supported without requiring a JSON method on the public job type. When no wire bytes need decoding, the worker passes the original notification and its native/string attachment objects to the channel unchanged, preserving inherited getters.

- [Queue implementation](../src/queue.ts)
- [Queue regression](../src/queue.test.ts)
- [Built public-import JSON round-trip regression](../tests/queue-binary-attachments.node.test.mjs) (recording collaborators, not a live Redis/BullMQ broker connection)
