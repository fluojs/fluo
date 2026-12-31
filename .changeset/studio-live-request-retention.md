---
'@fluojs/studio': patch
---

Keep first-seen live requests visible and selectable at Studio's 80-request limit, even if the system clock moves backward or a completion arrives before the start. Snapshot rows retain their display order, with the oldest removed first as live requests arrive. A late update to an evicted in-flight request leaves the rows and selection unchanged even after many newer requests arrive. Once settled, the request is tracked in a bounded retired history without blocking reuse of its ID with a different start time.
