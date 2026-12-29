---
"@fluojs/graphql": patch
---

Restore GraphQL's default code-first union type resolution based on `__typename` or a member's `isTypeOf` when no `resolveType` is provided.
