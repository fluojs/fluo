---
"@fluojs/platform-nextjs": patch
---

Reject unsupported `headRouting` and `rawBody` values synchronously with
`InvalidNextAdapterOptionError` in both the adapter constructor and `.create()`.
Supported settings are unchanged. JavaScript callers passing unsupported values
should omit the option or use `'explicit-or-get'` for `headRouting` and a
primitive boolean for `rawBody`.
