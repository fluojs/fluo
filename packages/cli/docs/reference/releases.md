# Release Contract · Version Inspection

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./releases.ko.md)

## Release Contract

[`@fluojs/diagnostics`](../../../diagnostics/README.md) owns shared inspect report and live envelope declarations. CLI retains project-local lazy runtime resolution, bootstrap/close, stdout/stderr separation, JSON/report wrapping and output writing; Mermaid remains delegated to Studio root. Sidecar retains partial ingress and unknown payloads, generates its own epoch/sequence and recursively rejects body-like fields. It is not equated with the complete wire reader. See the [optional data-only migration](../../../../docs/getting-started/migrate-diagnostics.md).

- `@fluojs/cli` and every generated Node HTTP, mixed, microservice, and React SSR + Fastify project require Node.js `^24.11.0 || ^26.0.0`, the supported Node range for Babel 8 tooling. Node builds target `node24` and Node starters use `@types/node@^24.0.0`. Bun starters retain native engines; the Workers Node engine constrains only local CLI/Wrangler tooling. Apply the [Node.js migration](../../../../docs/reference/node-support.md) before upgrading.
- Local `fluo dev` and `fluo test` also run on Node.js for Bun and Workers projects. Use `26.10.0` for development. This requirement does not apply to native Bun build/start or deployed Workers. Generated Node HTTP and mixed projects follow the same Node support policy as Babel 8 tooling. It excludes Node versions below 24.11.0, Node 25, prereleases and Node 27+. Adapter tests verify listener-level RFC `QUERY` on supported runtimes.
- `inspect` resolves `@fluojs/runtime` only when inspection runs and only from the inspected project's dependency tree. Match the CLI's optional peers when using those features: CLI 4.0.1 packs with Runtime `^3.1.3` and Studio `^2.0.2` in this checkout. After publication, align CLI 5 with Runtime 4 and Studio 3. Other commands do not require installing Runtime.
- Interactive `new` flows and optional interactive `inspect --mermaid` guidance resolve `@clack/prompts` only when needed. Both interactive and non-interactive commands support the CLI Node.js `^24.11.0 || ^26.0.0` range.
- The CLI and generated Node.js starter toolchain use `tsx@^4.23.1`; generated gRPC starters require `@grpc/grpc-js@^1.14.5`. Refresh existing project lockfiles when adopting these patched floors.
- The supported install paths are the global package (`npm install -g @fluojs/cli`, `pnpm add -g @fluojs/cli`, `bun add -g @fluojs/cli`, or `yarn global add @fluojs/cli`) and the no-install runner (`pnpm dlx @fluojs/cli ...`).
- The published `fluo` bin is the `./bin/fluo.mjs` wrapper declared in `package.json`; that wrapper loads the dist-built CLI entrypoint at `../dist/cli.js`.

## Version Inspection

Check the installed CLI version without triggering the interactive update check:

```bash
fluo version
fluo --version
fluo -v
```

## Update Checks

When `fluo` runs in an interactive TTY, it checks the public npm `latest` dist-tag for `@fluojs/cli` using a local cache so every invocation does not hit the registry. If a newer version is available, the CLI asks whether to install it. Declining continues the current command with the installed version; accepting updates the global CLI with the package manager that appears to own the current installation (`npm install -g`, `pnpm add -g`, `bun add -g`, or `yarn global add`) and then restarts `fluo` with the same arguments under the updated binary. If the installer cannot be inferred, the CLI falls back to `npm install -g @fluojs/cli@<latest>` because npm owns the default Node.js global installation path.

`fluo new` and its `fluo create` alias attempt a fresh interactive latest-version check before scaffolding, even when the normal update-check cache is still fresh. This keeps first-run project creation aligned with newly published starter behavior, while day-to-day commands such as `fluo dev`, `fluo build`, `fluo generate`, and `fluo inspect` continue to reuse the cached latest-version result until the normal TTL expires. Pure help and version inspection paths (`fluo help <command>`, `<command> --help`, `fluo version`, `fluo --version`, and `fluo -v`) print immediately without running the interactive update check.

The update check is skipped in CI, non-TTY output, npm-script contexts, rerun-after-update contexts, registry/network failures, and explicit opt-out paths. Use `--no-update-check` for one invocation, or set `FLUO_NO_UPDATE_CHECK=1` when automation must never prompt.
