---
'@fluojs/studio': patch
---

Keep up to 80 requests visible and selectable in Studio. Studio loads the last 80 snapshot rows in supplied order and places each newly observed live request at the top. On overflow, it removes the first remaining snapshot row regardless of start time. Once only live requests remain, it removes the last row.

Reconnecting within a sidecar epoch preserves the request list and selection when previously applied requests or snapshots are replayed. Studio still applies diagnostics and other non-request snapshot data before processing subsequent events. Higher sequence numbers still allow fresh updates. This relies on ordered delivery and does not recover missing events.

Studio matches requests by ID, start instant, method, path, and sanitized URL. Equivalent timestamps (including lowercase `t` and `z`) match; unsupported timestamps are compared as written. Status updates keep their position and any omitted route details. A new request reusing a visible ID replaces just that row, even in the same millisecond or after a missed start event. If all five values match, Studio cannot distinguish a new request from an update or replay.

Studio tracks up to 1,000 evicted in-flight requests for up to 1,000 sidecar sequence steps. Its 80 retired identities include expired predecessors of visible IDs. Beyond these limits a late update can look new. After in-flight history expires or overflows, a non-start event for an absent ID cannot displace a full list if it started strictly before every visible row.
