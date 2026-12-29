---
"@fluojs/platform-fastify": patch
"@fluojs/platform-nodejs": patch
---

Snapshot Fastify's simple query values when creating native requests so later host mutations cannot change the strings or repeated-key arrays seen by controllers. The shared Node helper preserves enumerable own keys such as `__proto__` as ordinary data properties. Unsupported host values still fall back to parsing the original URL.
