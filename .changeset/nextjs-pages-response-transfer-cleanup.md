---
"@fluojs/platform-nextjs": patch
---

Cancel the Pages Router response body when transferring it to Next.js fails,
including during header copying, without masking the original transfer error.
