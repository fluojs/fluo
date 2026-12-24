---
"@fluojs/graphql": patch
"@fluojs/microservices": patch
"@fluojs/prisma": patch
"@fluojs/testing": patch
---

Remove the package-wide Node installation requirement from shared entry points. The supported Node range remains `>=24.0.0 <27`. GraphQL server and WebSocket support, TCP networking, Prisma transaction context and real listener tests retain their host requirements. Install Vitest explicitly when using `@fluojs/testing/mock`.
