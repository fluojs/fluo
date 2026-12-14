---
"@fluojs/validation": patch
---

Recognize nested DTO classes regardless of whitespace or comments after the class keyword, including anonymous classes with an adjacent opening brace. Direct classes and lazy constructor factories now consistently validate and materialize nested values while preserving existing instances and validation issue paths and sources.
