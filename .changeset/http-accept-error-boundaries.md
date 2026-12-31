---
"@fluojs/http": patch
---

Respect quoted parameters and all nonblank `Accept` field values when negotiating success and error responses. Skip HTML error rendering if the request aborts or the response is committed while `canRender()` is pending.
