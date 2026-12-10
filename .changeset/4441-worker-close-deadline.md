---
"@fluojs/platform-cloudflare-workers": patch
---

Restore the existing bounded shutdown guarantee for repeated adapter and lazy-host close calls. Calls share the original drain deadline and observe its timeout result while internal recovery continues until active requests finish. No consumer migration is required.
