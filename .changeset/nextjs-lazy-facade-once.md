---
"@fluojs/platform-nextjs": patch
---

Cache the pending adapter promise before running an App or Pages Router facade's
loader so synchronous reentry shares the first initialization. Preserve immediate
loader startup, cached success and failure, and independent facade caches.
