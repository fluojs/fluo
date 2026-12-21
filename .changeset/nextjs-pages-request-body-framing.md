---
"@fluojs/platform-nextjs": patch
---

Treat Pages Router requests without `Content-Length` or `Transfer-Encoding` as bodyless, while preserving explicitly framed zero-byte bodies for text and custom parsers. Request streaming and post-response draining are unchanged.
