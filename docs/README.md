# fluo Docs Hub

Use this map to find APIs, support boundaries, and behavioral contracts for your task. Start with the [quick start](../README.md#quick-start) to run your first app. Website documentation is English-only; repository documentation is maintained in English and Korean.

## Choose a reading path

| Your goal | Start here | What you will find |
| --- | --- | --- |
| Write or review code with AI | [AI context](./CONTEXT.md) | Constraints -> [contract reference index](./knowledge-index.json) and the ownership table/package chooser below -> owning contract -> implementation, tests, and execution evidence. |
| Check the first HTTP feature quickly | [FluoBlog exercise](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/index.mdx) | An executable companion for initial routing, DI, and validation. |
| Add a feature to an existing app | [Task guides](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/index.mdx) | Focused instructions and capability choices; not a second beginner course. |
| Check an API or supported behavior | [Package chooser](./reference/package-chooser.md) | Package READMEs, linked topics and shared behavioral contracts. |
| Run or compare working code | [Examples](../integration-apps/README.md) | Executable applications, including the tutorial checkpoints. |

The index is a small pilot reference index linking documentation authority, bootstrap, and lifecycle topics to their owning EN/KO documents and source/test paths. It does not replace contract text or establish full 43-package coverage or semantic/behavioral correctness. For contracts not yet indexed, use the ownership table and package chooser below.

Deno support is Removed (every published `@fluojs/platform-deno` version is deprecated; final release `2.0.2`). Use the [Deno migration guide](./getting-started/migrate-from-deno.md) to move an existing Deno app, and the [runtime support matrix](./reference/package-surface.md) to choose a host for a new app.

## Source ownership

This directory contains governed repository documentation for fluo. The English-only website source lives in [fluo-docs](https://github.com/fluojs/fluo-docs).

Docs is the normative framework contract layer for AI. The [documentation authority policy](./contracts/documentation-authority.md) defines ownership, concise Markdown contract fields, conflict resolution, and change order. Start with the package README for installation, public imports, a quick start, core APIs, essential defaults and limitations. When it links to `./docs/README.md`, use that index to open the topic that owns the details.

| Subject | Maintained source | Other surfaces |
| --- | --- | --- |
| Initial HTTP exercise instructions | [Tutorial source](https://github.com/fluojs/fluo-docs/tree/main/apps/docs/content/docs/tutorial) | A companion for checking the first routing, DI, and validation path. |
| Tutorial checkpoint behavior | `integration-apps/fluo-blog/` source and tests | Lessons explain the same files and observable results in EN/KO. |
| Package API and package-specific limitations | The relevant topic under `packages/*/docs/` or `packages/*/README.md` for inline contracts, with its Korean companion | Indexes and summaries link to the owner rather than duplicating the contract. |
| Persistence after-commit work | [Transaction Context Contract](./architecture/transactions.md#after-commit-work); APIs in [Prisma](../packages/prisma/docs/guides/after-commit.md), [Drizzle](../packages/drizzle/docs/guides/after-commit.md), and [Mongoose](../packages/mongoose/docs/guides/after-commit.md) | The website explains cache invalidation and failure recovery without adding Redis commit tracking, DB+Redis atomicity, or durable delivery guarantees. |
| Cross-package runtime and architecture promises | The relevant `docs/contracts/` or `docs/architecture/` pair | Package READMEs explain their application without redefining them. |
| Runtime coverage and toolchain support | `docs/reference/package-surface.md` and `toolchain-contract-matrix.md` | Summaries link to the tables rather than maintaining separate inventories. |
| AI navigation | `docs/CONTEXT.md` and its Korean companion | A route to the owning documents, not a second tutorial. |

When sources disagree, check the owning implementation, tests, and maintained contract together. Resolve the disagreement in the owning document before updating its summaries; do not silently change a behavioral promise while reorganizing prose.

Determine whether a discrepancy is a documentation error or an implementation regression instead of reducing a documented guarantee to match the implementation. Obtain approval for public behavior changes separately from documentation reorganization. Application policies such as currency and post/order states are not framework guarantees. These authority rules preserve existing contracts, links, and checker dependencies; they do not declare complete migration.

## Official website source

- [fluo-docs](https://github.com/fluojs/fluo-docs) owns website content, navigation, search and the standalone build. Run `pnpm verify` there to check package guide coverage, MDX paths and navigation.
- Run `pnpm verify:docs` here to check the knowledge index, local documentation links and each public package's source and test evidence. No website checkout is required.

## Canonical repository docs

- AI context: [`CONTEXT.md`](./CONTEXT.md)
- Pilot contract reference index: [`knowledge-index.json`](./knowledge-index.json)
- Documentation authority and authoring format: [`contracts/documentation-authority.md`](./contracts/documentation-authority.md)
- [Package README, index and topic templates](./reference/package-documentation.md)
- Package surface: [`reference/package-surface.md`](./reference/package-surface.md)
- Package chooser: [`reference/package-chooser.md`](./reference/package-chooser.md)
- Behavioral contracts: [`contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md)
- HTTP error representation decision: [`architecture/http-error-representations.md`](./architecture/http-error-representations.md)
- React render policy decision: [`architecture/react-render-policy-decorators.md`](./architecture/react-render-policy-decorators.md)
- React page metadata/error/not-found policy decision: [`architecture/react-page-render-policies.md`](./architecture/react-page-render-policies.md)
- React RSC graduation policy: [`contracts/react-rsc-graduation.md`](./contracts/react-rsc-graduation.md)
- Testing guide: [`contracts/testing-guide.md`](./contracts/testing-guide.md)
- Testing package: [README](../packages/testing/README.md) · [API and guides](../packages/testing/docs/README.md)
- Testing learning path: [FluoBlog request tests](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/testing.mdx)

The website should link to these canonical files when a page summarizes governed package or runtime facts instead of duplicating the source of truth.

## Contributing to documentation

Start with the root [`CONTRIBUTING.md`](../CONTRIBUTING.md) for local setup, verification commands, and the PR process. Documentation changes should also follow these repository-specific checks:

- Keep English and Korean counterparts synchronized for repository docs. The website is English-only; redirect old localized URLs to `/docs`.
- Run `pnpm verify:docs` for changes to root documentation and evidence. The website repository checks for translated website files; neither check replaces bilingual review.
- For tutorial changes, run the checkpoint tests and follow the changed lesson against its starting state. A passing final example alone does not prove that intermediate instructions work.
- Review EN/KO commands, file paths, defaults, limitations, and expected responses together. The separate platform governance gate checks selected contract structures; neither structural check replaces this review.
- If a document describes package behavior, check the affected README, owning topic and [`contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md) together.
- If a public-package behavior or API change requires release notes, record release intent with a `.changeset/*.md` file instead of editing generated changelog artifacts by hand.
- A pre-existing issue is helpful but not mandatory for focused documentation PRs. If there is no issue, use the PR summary to explain the problem, source context, and intended outcome.
