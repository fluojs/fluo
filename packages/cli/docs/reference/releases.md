# Release Contract · Version Inspection

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./releases.ko.md)

## Release Contract

[`@fluojs/diagnostics`](../../../diagnostics/README.md) owns shared inspect report and live envelope declarations. CLI retains project-local lazy runtime resolution, bootstrap/close, stdout/stderr separation, JSON/report wrapping and output writing; Mermaid remains delegated to Studio root. Sidecar retains partial ingress and unknown payloads, generates its own epoch/sequence and recursively rejects body-like fields. It is not equated with the complete wire reader. See the [optional data-only migration](../../../../docs/getting-started/migrate-diagnostics.md).

- `@fluojs/cli` and every generated Node HTTP, mixed, microservice, and React SSR + Fastify project require Node.js `>=24.11.0 <27`, the Babel 8 compiler toolchain floor. Node builds target `node24` and Node starters use `@types/node@^24.0.0`. Bun starters retain native engines; the Workers Node engine constrains only local CLI/Wrangler tooling. Apply the [Node.js migration](../../../../docs/reference/node-support.md) before upgrading.
- `@fluojs/cli` requires Node.js `>=24.11.0 <27`; generated Bun and Cloudflare Workers starters may target non-Node runtimes, but the CLI process itself runs on Node.js. Generated Node HTTP and mixed projects declare Node.js `>=24.11.0 <27` so listener-level RFC `QUERY` reaches framework dispatch and the generated Babel 8 toolchain stays inside its supported engine range; Node versions below 24.11 and Node 27+ are excluded. Node microservice-only projects retain the same `>=24.11.0 <27` floor.
- `inspect` resolves `@fluojs/runtime` only when inspection runs and only from the inspected project's dependency tree. Install a runtime version compatible with your active Node.js version before using `fluo inspect`; other CLI commands remain available across the CLI's full Node.js `>=24.11.0 <27` range.
- Interactive `new` flows and optional interactive `inspect --mermaid` guidance resolve `@clack/prompts` only when needed. Both interactive and non-interactive commands support the CLI Node.js `>=24.11.0 <27` range.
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
