---
"@fluojs/platform-fastify": patch
---

Keep the server exposed during application bootstrap attached to the actual next listener when reusing a Fastify adapter after shutdown. Server and realtime capability lookups now acquire the same next lifecycle host as listen, so realtime integrations such as Socket.IO continue to accept connections after adapter reuse.
