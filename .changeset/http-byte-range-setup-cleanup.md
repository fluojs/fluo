---
"@fluojs/http": patch
---

Release byte-range stream readers and remove registered listeners when response setup fails, without waiting for source cancellation or replacing the original error.
