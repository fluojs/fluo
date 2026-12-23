---
"@fluojs/cli": patch
---

`fluo new` and `fluo create` now record the invoking pnpm, Bun, or Yarn version when it matches the selected tool. Without a matching stable version, generated projects omit `packageManager` instead of pinning a repository default.
