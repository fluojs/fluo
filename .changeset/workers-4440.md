---
"@fluojs/platform-cloudflare-workers": patch
---

Keep Workers host shutdown scoped to its application generation. Host and generation close calls share ingress gating and shutdown results, readiness waits for successful shutdown, and a timed-out drain resumes close on the same application before the host can restart. No consumer migration is required.
