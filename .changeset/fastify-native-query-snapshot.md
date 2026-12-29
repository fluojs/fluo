---
"@fluojs/platform-fastify": patch
---

Snapshot Fastify's simple query values when creating native requests so later host mutations cannot change the strings or repeated-key arrays seen by controllers. Unsupported host values still fall back to parsing the original URL.
