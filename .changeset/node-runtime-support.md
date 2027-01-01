---
"@fluojs/auth": minor
"@fluojs/auth-http": minor
"@fluojs/cache-manager": major
"@fluojs/config": major
"@fluojs/core": major
"@fluojs/cqrs": major
"@fluojs/cron": major
"@fluojs/di": major
"@fluojs/diagnostics": minor
"@fluojs/discord": major
"@fluojs/drizzle": major
"@fluojs/email": major
"@fluojs/event-bus": major
"@fluojs/graphql": major
"@fluojs/http": major
"@fluojs/i18n": major
"@fluojs/jwt": major
"@fluojs/metrics": major
"@fluojs/microservices": major
"@fluojs/mongoose": major
"@fluojs/notifications": major
"@fluojs/openapi": major
"@fluojs/passport": major
"@fluojs/persistence": minor
"@fluojs/platform-express": major
"@fluojs/platform-fastify": major
"@fluojs/platform-nodejs": major
"@fluojs/prisma": major
"@fluojs/queue": major
"@fluojs/react": minor
"@fluojs/redis": major
"@fluojs/runtime": major
"@fluojs/serialization": major
"@fluojs/slack": major
"@fluojs/socket.io": major
"@fluojs/studio": major
"@fluojs/terminus": major
"@fluojs/testing": major
"@fluojs/throttler": major
"@fluojs/validation": major
"@fluojs/websockets": major
---

Narrow official Node.js support to `^24.11.0 || ^26.0.0`, including for shared packages that omit `engines.node`. This replaces earlier Node ranges in this release. Bun and Cloudflare Workers retain their native contracts.

Migration: Node.js 25 support is removed. Use Node.js ^24.11.0 || ^26.0.0.

Node.js 24.0 through 24.10 are also no longer supported. Choose stable 24.x from 24.11.0 or stable 26.x from 26.0.0. Select 26.10.0 for development. Update CI and both build and deployment images before installing. Select the new minor explicitly for 0.x dependencies, reinstall dependencies and native addons, rebuild, then test startup, HTTP handling and shutdown before deployment. A non-strict installer may only warn on an unsupported host.
