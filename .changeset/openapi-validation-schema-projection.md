---
"@fluojs/openapi": patch
---

Correct DTO schema projection for constraint-only fields, array item bounds and null/mixed primitive enums. Reject invalid non-finite numeric and non-integer or negative length/size bounds in generated and explicit OpenAPI schemas, including after document transforms. Runtime validation and binding behavior remain unchanged.
