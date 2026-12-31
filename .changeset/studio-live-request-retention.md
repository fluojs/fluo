---
'@fluojs/studio': patch
---

Keep new requests visible and selectable in Studio's live request flow at the 80-request limit. The oldest existing request is removed without reordering the remaining rows, even when they came from a snapshot.
