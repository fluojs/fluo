---
"@fluojs/openapi": patch
---

Resolve ordinary `ValidateNested` function factories to their returned DTO classes, matching direct classes and arrow factories in request, response, and extra-model schemas. Preserve deferred resolution, nested aliases, target deduplication, and standalone schema closure without constructing DTOs.
