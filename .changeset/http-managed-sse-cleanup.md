---
"@fluojs/http": patch
---

Managed SSE now awaits an unfinished iterator's cleanup even if closing the response stream throws. Error hooks receive the first failure unchanged, including `undefined`, after cleanup settles. Request-finish observers and request-scoped disposal also wait for cleanup, and committed SSE responses are not replaced.
