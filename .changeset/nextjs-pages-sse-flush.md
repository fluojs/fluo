---
"@fluojs/platform-nextjs": patch
---

Send Pages Router SSE response headers to the HTTP client before waiting for
the first event, without requiring an initial event or heartbeat.
