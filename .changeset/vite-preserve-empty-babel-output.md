---
"@fluojs/vite": patch
---

Preserve intentionally empty Babel output and its source map so later Vite transforms do not receive code that Babel removed.
