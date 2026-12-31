---
'@fluojs/studio': patch
---

Keep up to 80 requests visible and selectable in Studio. Studio loads the last 80 snapshot rows in supplied order and places each newly observed live request at the top. On overflow, it removes the first remaining snapshot row regardless of start time. Once only live requests remain, it removes the last row.

Updates with the same request ID and start instant (including equivalent UTC offsets) keep their position and existing route details. A new request reusing a visible ID replaces just that row, even if Studio first sees a match or completion after a clock rollback.

Studio tracks up to 1,000 evicted in-flight requests for up to 1,000 sidecar sequence steps. Its 80 retired identities include expired predecessors of visible IDs. Beyond these limits a late update can look new. After in-flight history expires or overflows, a non-start event for an absent ID cannot displace a full list if it started strictly before every visible row.
