---
"@fluojs/studio": patch
"@fluojs/vite": patch
---

Defer Node built-in imports in the Vite decorator plugin used by Studio's build: load `node:url` only to convert custom Babel config file URLs and `node:path` only for path-based config error diagnostics.
