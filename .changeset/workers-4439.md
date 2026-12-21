---
"@fluojs/platform-cloudflare-workers": patch
---

Let a lazy Worker host bootstrap again after a shared startup failure. If shutting down a running generation fails, keep new requests blocked and let the next explicit close retry cleanup on the same application.
