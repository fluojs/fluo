---
"@fluojs/platform-cloudflare-workers": patch
---

Track SSE bodies only when the primary response media type is exactly `text/event-stream`. If tracked response setup fails after acquiring the body reader, cancel the original stream and release the reader lock without delaying or replacing the original error. No consumer migration is required.
