# Decorator Codemods

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./codemods.ko.md)

Run codemods to align your codebase with TC39 standard decorators.

```bash
# Preview changes (dry-run)
fluo migrate ./src
fluo migrate ./src --dry-run
fluo migrate ./src --json

# Apply transformations
fluo migrate ./src --apply
fluo migrate ./src --apply --json
fluo migrate ./src --apply --only imports,injectable
fluo migrate ./src --apply --skip testing
```

Migration preview is the default; `--dry-run` is its explicit canonical form, while `--apply` is the only switch that writes files. The canonical `--only` and `--skip` tokens are `imports`, `injectable`, `scope`, `bootstrap`, `testing`, and `tsconfig`. Legacy `inject-params` and `tests` inputs remain accepted for existing scripts, but JSON `transforms` and `appliedTransforms` always emit `injectable` and `testing`.

Use `--json` when CI jobs, dashboards, or migration reports need a stable machine-readable result. Human output remains the default. JSON mode writes only the structured report to stdout on success, while parser errors and invalid flag combinations still write their message to stderr and return exit code `1` without partial JSON output. The report uses `schemaVersion: 1` and includes `mode` (`dry-run` or `apply`), `dryRun`, `apply`, enabled `transforms`, `scannedFiles`, `changedFiles`, aggregate `warningCount`, and per-file metadata with `filePath`, `changed`, `appliedTransforms`, `warningCount`, and warnings including category labels and source line numbers.

Review every warning before rerunning with `--apply`. Warnings are manual follow-up items rather than permission for an automatic rewrite to be accepted blindly; use the [NestJS migration guide](../../../../docs/getting-started/migrate-from-nestjs.md) as the post-codemod checklist for each warning category.

Adapter-independent transforms (`imports`, `injectable`, `scope`, `testing`, and `tsconfig`) run without an HTTP adapter. Bootstrap rewrites never infer a platform: without a selected platform, the codemod retains `NestFactory.create(AppModule)` and its `listen(port)` call and emits a required adapter-selection warning. The only automatic bootstrap rewrite requires explicit `--platform express` and exactly one numeric-literal single-argument `app.listen(port)`. Host, callback, string, environment-derived, and multiple-`listen` forms remain untouched with a warning for manual migration. Install `@fluojs/platform-express` and `express` before compiling the migrated application:

```bash
fluo migrate ./src --apply --platform express

# Leave bootstrap unchanged while applying only adapter-independent transforms
fluo migrate ./src --apply --only imports,injectable,scope,testing,tsconfig
```

**Key Transformations:**
- Rewrites imports from `@nestjs/common` to `@fluojs/core` or `@fluojs/http`.
- Rewrites bootstrap patterns only after explicit platform selection and folds supported `listen(port)` calls into fluo runtime startup conventions.
- Migrates constructor parameter `@Inject(...)` usage into fluo-compatible dependency declarations.
- Removes `@Injectable()` and maps scopes to `@Scope()`.
- Migrates test templates toward `@fluojs/testing` helpers where the codemod can do so safely.
- Updates `tsconfig.json` to disable `experimentalDecorators` and rewrites `baseUrl`-backed path aliases to TS6-safe `paths` entries.
