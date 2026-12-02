---
"@fluojs/i18n": patch
---

Resolve literal dotted message keys inside catalog namespaces, including keys emitted by typegen. Existing root and nested-path matches still take precedence across the full locale fallback chain.
