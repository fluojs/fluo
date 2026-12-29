---
"@fluojs/platform-express": patch
---

Release the previous application's native route descriptors when closing an Express adapter. Retained Router layers and route diagnostics keep only methods and paths, so reused adapters resolve descriptors from the current dispatcher and fall back to it for removed routes.
