# fluo Docs Hub

Use this map to find APIs, support boundaries, and behavioral contracts for your task. Start with the [quick start](../README.md#quick-start) to run your first app, or the [Book](https://github.com/fluojs/fluo-books/blob/main/book/README.md) to learn by building a product. Website documentation is English-only; repository documentation is maintained in English and Korean.

## Choose a reading path

| Your goal | Start here | What you will find |
| --- | --- | --- |
| Write or review code with AI | [AI context](./CONTEXT.md) | Constraints -> [contract reference index](./knowledge-index.json) and the ownership table/package chooser below -> owning contract -> implementation, tests, and execution evidence. |
| Learn backend design through a product | [Three-volume series](https://github.com/fluojs/fluo-books/blob/main/book/README.md) | Seventy-two chapters from FluoBlog to a merchandise shop to Fluo internals. |
| Check the first HTTP feature quickly | [FluoBlog exercise](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/index.mdx) | An executable companion for initial routing, DI, and validation. |
| Add a feature to an existing app | [Task guides](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/index.mdx) | Focused instructions and capability choices; not a second beginner course. |
| Understand framework implementation | [Volume 3: Inside Fluo](https://github.com/fluojs/fluo-books/blob/main/book/03-internals/toc.md) | A deeper course tracing the two products through source and contracts. |
| Check an API or supported behavior | [Package chooser](./reference/package-chooser.md) | Owning package READMEs and shared behavioral contracts. |
| Run or compare working code | [Examples](../examples/README.md) | Executable applications, including the tutorial checkpoints. |

The index is a small pilot reference index linking documentation authority, bootstrap, and lifecycle topics to their owning EN/KO documents and source/test paths. It does not replace contract text or establish full 43-package coverage or semantic/behavioral correctness. For contracts not yet indexed, use the ownership table and package chooser below.

Deno support is Removed (every published `@fluojs/platform-deno` version is deprecated; final release `2.0.2`). Use the [Deno migration guide](./getting-started/migrate-from-deno.md) to move an existing Deno app, and the [runtime support matrix](./reference/package-surface.md) to choose a host for a new app.

## Source ownership

This directory contains governed repository documentation for fluo. The English-only website source lives in [fluo-docs](https://github.com/fluojs/fluo-docs).

Docs is the normative framework contract layer for AI; the Book is the human product narrative derived from those same contracts. The [documentation authority policy](./contracts/documentation-authority.md) defines ownership, concise Markdown contract fields, conflict resolution, and change order. Package READMEs are delegated package API owners within this layer. They retain installation, public imports, essential usage, defaults, and guarantee summaries and link shared contracts without duplicating API bodies into `docs/`.

| Subject | Maintained source | Other surfaces |
| --- | --- | --- |
| The complete product/pattern learning path | [`fluo-books` series manifest](https://github.com/fluojs/fluo-books/blob/main/book/series.json) and three volumes | The Book derives framework facts from Docs contracts. See the [repository migration record](./book-repository-migration.md) for old URLs, source identity, and verification. |
| Initial HTTP exercise instructions | [Tutorial source](https://github.com/fluojs/fluo-docs/tree/main/apps/docs/content/docs/tutorial) | A companion for checking the first routing, DI, and validation path, not a replacement for the entire book. |
| Tutorial checkpoint behavior | `examples/fluo-blog/` source and tests | Lessons explain the same files and observable results in EN/KO. |
| Package API and package-specific limitations | The owning `packages/*/README.md` and its Korean companion | Guides give a selected use case and link to the full contract. |
| Persistence after-commit work | [Transaction Context Contract](./architecture/transactions.md#after-commit-work); APIs in [Prisma](../packages/prisma/README.md), [Drizzle](../packages/drizzle/README.md), and [Mongoose](../packages/mongoose/README.md) | Books and the website explain cache invalidation and failure recovery without adding Redis commit tracking, DB+Redis atomicity, or durable delivery guarantees. |
| Cross-package runtime and architecture promises | The relevant `docs/contracts/` or `docs/architecture/` pair | Package READMEs and Book explain their application without redefining them. |
| Runtime coverage and toolchain support | `docs/reference/package-surface.md` and `toolchain-contract-matrix.md` | Summaries link to the tables rather than maintaining separate inventories. |
| AI navigation | `docs/CONTEXT.md` and its Korean companion | A route to the owning documents, not a second tutorial. |

When sources disagree, check the owning implementation, tests, and maintained contract together. Resolve the disagreement in the owning document before updating its summaries; do not silently change a behavioral promise while reorganizing prose.

Determine whether a discrepancy is a documentation error or an implementation regression instead of reducing a documented guarantee to match the implementation. Obtain approval for public behavior changes separately from documentation reorganization. Book app policies such as currency and post/order states are not framework guarantees. These authority rules preserve existing contracts, links, and checker dependencies; they do not declare complete package or chapter migration.

## Official website source

- Website content, navigation, search and standalone build: [fluo-docs](https://github.com/fluojs/fluo-docs). Run `pnpm verify` in that repository.
- Root contracts, package evidence and Book: run `pnpm verify:docs` here. No website checkout or build is required.

## Canonical repository docs

- AI context: [`CONTEXT.md`](./CONTEXT.md)
- Pilot contract reference index: [`knowledge-index.json`](./knowledge-index.json)
- Documentation authority and authoring format: [`contracts/documentation-authority.md`](./contracts/documentation-authority.md)
- Package surface: [`reference/package-surface.md`](./reference/package-surface.md)
- Package chooser: [`reference/package-chooser.md`](./reference/package-chooser.md)
- Behavioral contracts: [`contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md)
- HTTP error representation decision: [`architecture/http-error-representations.md`](./architecture/http-error-representations.md)
- React render policy decision: [`architecture/react-render-policy-decorators.md`](./architecture/react-render-policy-decorators.md)
- React page metadata/error/not-found policy decision: [`architecture/react-page-render-policies.md`](./architecture/react-page-render-policies.md)
- React RSC graduation policy: [`contracts/react-rsc-graduation.md`](./contracts/react-rsc-graduation.md)
- Testing guide: [`contracts/testing-guide.md`](./contracts/testing-guide.md)
- Testing package contract: [`../packages/testing/README.md`](../packages/testing/README.md)
- Testing learning path: [FluoBlog request tests](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/testing.mdx)
- Testing background: [Testing (previous edition)](https://github.com/fluojs/fluo-books/blob/main/book/beginner/ch20-testing.md)

The website should link to these canonical files when a page summarizes governed package or runtime facts instead of duplicating the source of truth.

## Contributing to documentation

Start with the root [`CONTRIBUTING.md`](../CONTRIBUTING.md) for local setup, verification commands, and the PR process. Documentation changes should also follow these repository-specific checks:

- Keep English and Korean counterparts synchronized for repository docs and Books. The website is English-only; redirect old localized URLs to `/docs`.
- Run `pnpm verify:docs` for changes to root documentation and evidence. The website repository checks for translated website files; neither check replaces bilingual review.
- For tutorial changes, run the checkpoint tests and follow the changed lesson against its starting state. A passing final example alone does not prove that intermediate instructions work.
- Follow Docs contract establishment -> evidence verification -> Korean Book application -> English alignment -> handoff. Initial authoring reviews the entire Korean edition before translation; existing Book corrections finalize and freeze the whole affected Korean set, including dependent chapters, before English translation.
- Each mergeable increment contains the finalized Korean set and its English companions, without untranslated drafts or parity exemptions. Use `pnpm book:check:ko` during Korean authoring and `pnpm book:check` for bilingual increments.
- Review EN/KO commands, file paths, defaults, limitations, and expected responses together. The separate platform governance gate checks selected contract structures; neither structural check replaces this review.
- If a document describes package behavior, verify the affected package README and [`contracts/behavioral-contract-policy.md`](./contracts/behavioral-contract-policy.md) still agree.
- If a public-package behavior or API change requires release notes, record release intent with a `.changeset/*.md` file instead of editing generated changelog artifacts by hand.
- A pre-existing issue is helpful but not mandatory for focused documentation PRs. If there is no issue, use the PR summary to explain the problem, source context, and intended outcome.
