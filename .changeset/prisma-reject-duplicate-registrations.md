---
"@fluojs/prisma": major
---

Reject duplicate Prisma module registrations during application bootstrap, before running any Prisma registration factory or connection lifecycle hook. Previously, the general DI default warned and only the last provider participated in the Prisma lifecycle. The general DI policy is unchanged, but `warn` and `ignore` no longer let conflicting Prisma registrations boot.

Migration: Keep at most one unnamed registration per app. Share the module returned by one registration when features use the same client. For each extra client, set a unique top-level `name` after trimming (alongside `useFactory` for `forRootAsync`) and pass it to the matching `getPrismaServiceToken`, `getPrismaClientToken`, and `getPrismaOptionsToken` helpers. See the [migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-prisma-registration.md#resolve-duplicate-registrations) and its [Korean companion](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-prisma-registration.ko.md#중복-등록-정리).
