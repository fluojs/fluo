---
"@fluojs/openapi": patch
---

Snapshot only OpenAPI document data during module registration, preserving HTTP-owned guard, interceptor, and middleware instances without traversing, cloning, or freezing their state.
