---
'@fluojs/platform-nodejs': patch
---

Keep `process.exitCode` at `1` when signal-driven shutdown fails or times out, even if the application logger throws synchronously. The host still controls process termination.
