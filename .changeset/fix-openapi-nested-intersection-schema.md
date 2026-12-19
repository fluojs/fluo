---
"@fluojs/openapi": patch
---

Fix nested DTO intersections to accept the participating targets' declared fields
together while preserving every target's constraints and rejecting undeclared
fields. Keep standalone model schemas closed when reused in composed models.
