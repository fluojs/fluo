---
"@fluojs/cli": patch
---

Fix the generated React SSR deployment test so it reads the complete server URL even when output is split across chunks and finishes cleanup when a server exits by signal.
