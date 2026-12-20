---
"@fluojs/cache-manager": patch
---

Return atomic update results from the committed store snapshot. Memory updates
evaluate reducer-owned values once before cloning the result, and Redis updates
return the JSON representation sent to the successful transaction, preserving
normalization and isolation from later object mutations.
