---
'@fluojs/studio': patch
---

Keep up to 80 requests visible and selectable in Studio. Studio loads the last 80 snapshot rows in supplied order and places each newly observed live request at the top. On overflow, it removes the first remaining snapshot row regardless of start time. Once only live requests remain, it removes the last row.

A first-observed request that reuses a visible ID replaces the old row without merging fields or evicting another row, even if a match or completion is observed before the start. Track up to 1,000 evicted in-flight identities for up to 1,000 sidecar sequence steps, and up to 80 retired identities. Beyond that evidence, Studio cannot always distinguish a late update from a first observation; an unknown non-start event cannot displace a full list if its start time is strictly older than every visible row and in-flight evidence has expired or been discarded.
