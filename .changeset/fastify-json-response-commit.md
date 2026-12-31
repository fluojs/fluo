---
"@fluojs/platform-fastify": patch
---

Serialize simple JSON responses before committing them so the HTTP error handler can return a standard 500 response when serialization fails.
