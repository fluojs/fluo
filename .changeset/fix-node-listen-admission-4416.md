---
"@fluojs/platform-nodejs": patch
---

Reject repeated listen calls on an already listening Node adapter before changing its dispatcher or event listeners. Preserve pending startup joining, the first dispatcher's request handling, and explicit restart with a new dispatcher after adapter close completes.
