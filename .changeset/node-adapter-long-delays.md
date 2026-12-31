---
"@fluojs/platform-nodejs": patch
---

Honor `retryDelayMs` and `shutdownTimeoutMs` longer than 2,147,483,647 ms so the Node HTTP adapter does not retry listening or force-close connections early.
