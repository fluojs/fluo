---
'@fluojs/studio': patch
---

Keep new requests within Studio's 80-request retention window visible and selectable. They replace the oldest existing row without reordering the remaining rows, even when those rows came from a snapshot. Late updates outside the window leave the request list and selection unchanged.
