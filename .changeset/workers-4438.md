---
"@fluojs/http": patch
"@fluojs/platform-cloudflare-workers": patch
---

Preserve adapter-owned request extensions during HTTP dispatch so Cloudflare Workers controllers receive each request's original `request.cloudflare.env` and `request.cloudflare.executionContext` objects. No consumer migration is required.
