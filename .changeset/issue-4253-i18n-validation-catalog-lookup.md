---
"@fluojs/i18n": patch
---

Keep looking for catalog translations when a validation candidate only resolves through the missing-message hook. If no candidate is in the catalog, preserve the original issue message or throw `I18N_MISSING_MESSAGE` in strict mode. Ordinary `I18nService.translate` still uses the hook result.
