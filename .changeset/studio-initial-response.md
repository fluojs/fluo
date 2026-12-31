---
'@fluojs/studio': patch
---

Fix Studio getting stuck in `connecting` when the sidecar returns `null` for the initial state. The viewer now reports `reconnecting` and opens the live stream without a replay cursor for malformed state responses.
