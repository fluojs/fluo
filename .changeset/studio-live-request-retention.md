---
'@fluojs/studio': patch
---

Keep first-seen live requests visible and selectable at Studio's 80-request limit, even if the system clock moves backward or a completion arrives before the start. Snapshot rows retain their display order, with the oldest removed first as live requests arrive. Updates to recently evicted requests leave the rows and selection unchanged, without blocking a new request that reuses an evicted ID with a different start time.
