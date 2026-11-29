---
"@fluojs/config": patch
---

Keep the watch comparison baseline in sync with the last successful config reload, including manual reloads. Defer injected watchers until application bootstrap and make shutdown terminal even during initialization or when a watcher fails to close. Preserve the original error and reason for queued reload failures.

Reject async schema results without leaking unhandled rejections, propagate custom parser errors, and correct dotenv expansion for adjacent references and empty explicit environment values. Preserve detached `Buffer` values and infer dot-path value types beneath optional parents in strict TypeScript consumers.
