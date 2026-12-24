---
"@fluojs/http": patch
---

Dispose the request-scoped container after finish observers settle even when logging a finish observer failure throws. When cleanup succeeds, dispatch still rejects with the original logger error.
