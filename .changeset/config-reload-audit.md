---
"@fluojs/config": major
---

Keep the watch comparison baseline in sync with the last successful config reload, including manual reloads. Defer injected watchers until application bootstrap and make shutdown terminal even during initialization or when a watcher fails to close. Preserve the original error and reason for queued reload failures.

Reject async schema results without leaking unhandled rejections, propagate custom parser errors, and correct dotenv expansion for adjacent references and empty explicit environment values. Preserve detached `Buffer` values and infer dot-path value types beneath optional parents in strict TypeScript consumers.

Correct the documented env-file selection contract: when `cwd` is explicit or `watch: true`, an omitted `envFilePaths` list uses `<cwd>/.env` even if `defaults`, `processEnv`, or `runtimeOverrides` are provided.

Migration: If you relied on the previous README's guarantee that an explicit in-memory source alone disabled file loading, add `envFilePaths: []` to calls that should not read any files, particularly calls with `cwd` or `watch: true`. If file input is intentional, keep your explicit list or use the documented default selection.
