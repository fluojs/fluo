---
"@fluojs/redis": minor
---

Defer the default Redis driver until client resolution and allow `RedisModule.forRoot` to accept a `clientFactory` for default and named registrations. Return a fresh, unconnected client: Fluo still owns connection and shutdown. The package no longer sets a Node installation gate; `ioredis` remains a required peer and the supported Node range stays `>=24.0.0 <27`.
