# Documentation Authority

<p><strong><kbd>English</kbd></strong> <a href="./documentation-authority.ko.md"><kbd>한국어</kbd></a></p>

Docs is the normative framework contract layer for AI writing and reviewing Fluo code. Distinguish where a reader starts from the document that owns a framework fact.

## Scope and ownership

This policy defines authority and authoring format across repository Docs, delegated package documentation, the website, and their summaries. It does not introduce runtime guarantees or change public APIs. Apply the existing [Behavioral Contract Rules](./behavioral-contract-policy.md) alongside it.

| Surface | Owned responsibility | Boundary |
| --- | --- | --- |
| `docs/contracts/`, `docs/architecture/`, and related Docs task guides | Shared framework contracts, architecture promises, and scoped execution recipes | Do not combine unrelated contracts or add guarantees without actual evidence. |
| `packages/*/README.md` and Korean companions | Package entry point and any package contracts kept inline | Retain installation, exact public imports, essential usage, brief core APIs, essential defaults, limitations and guarantee summaries. Link shared contracts; links alone are not a quick start. |
| `packages/*/docs/README.md` and Korean companions | Local navigation only | Link directly to every local topic in the same language. Do not maintain a second API reference here. |
| Topic pairs under `packages/*/docs/` | Detailed package contracts and instructions delegated to each topic | Keep each detail in one place. Link to it from summaries instead of copying the API body into the package README or root `docs/`. |
| `docs/CONTEXT.md` and its Korean companion, the Docs hub | Navigation to owners for AI tasks | Routing and summaries are not independent contract sources. |
| Website, root README, and other summaries | Contract explanations and discovery | Do not maintain independent API authorities or duplicate support matrices. |
| Implementation, tests, and executable examples | Evidence for comparing and verifying existing contracts | A differing implementation or passing test alone does not override an existing promise. |

Assign one EN/KO owner document pair to each distinct contract. A document may own several contracts, but other surfaces explain and link to that owner. Contracts, stable links, headings/anchors, machine sentinels, and checker dependencies in documents not yet migrated remain valid. Introducing this policy does not declare a complete migration or semantic verification of every package.

## AI reading route

1. Read [CONTEXT](../CONTEXT.md) for project constraints and task scope.
2. Use the [contract reference index](../knowledge-index.json) to follow a contract ID's `owner.en`/`owner.ko` and `sourcePaths`/`testPaths`. For contracts not yet indexed, use the [Docs hub ownership table](../README.md#source-ownership) and [package chooser](../reference/package-chooser.md) to find the owning Docs or delegated package README.
3. For a package, follow the README's `./docs/README.md` link to the relevant topic when present. A short package can keep its contracts in the README without a local index. Read the owner's scope, defaults, failures, and ownership, following related contracts where needed.
4. Compare the claims with linked implementation, tests, and executable examples, and record the actual verification scope. Do not describe current-checkout verification as verification of the latest published packages.

This is a small pilot reference index connecting documentation authority, bootstrap, and lifecycle documents with evidence paths. It neither duplicates contract text nor declares full 43-package coverage. An index entry or passing `pnpm docs:knowledge-check` does not prove semantic/behavioral correctness; continue comparing owning contracts with execution evidence.

Use the [package documentation templates](../reference/package-documentation.md) to structure the README, local index and topics, including existing flat files.

## Markdown contract fields

Use concise Markdown rather than a separate AI-only copy. Expose the following fields in tables or short sections, enriching existing documents without changing stable headings/anchors. Mark irrelevant fields as not applicable with a reason. Do not infer unknown values as defaults or guarantees.

| Field | Required content |
| --- | --- |
| Scope | The task answered, contract owner, applicable runtime/platform/version, and exclusions. |
| Prerequisites | Required packages, prior registration, configuration, files, external services, and execution environment. Distinguish `generated-app` from `repository-example`, and registry from workspace assumptions. |
| Public imports | Actual public package/subpath and export names. Do not present internal source paths as consumer imports. |
| Inputs | Required and optional inputs, accepted values, validation responsibility, and the boundary that rejects invalid input. |
| Defaults | Exact values and behavior when inputs are omitted, including opt-in/opt-out conditions. |
| Outputs | Return values and responses, completion point, observable state, and side effects. |
| Order | Startup, request, error-handling, and shutdown order, including asynchronous completion boundaries. Do not equate creation, readiness, and request admission. |
| Failures | Conditions, throw/reject/response behavior, partial failure, cleanup, retry eligibility, and state after failure. |
| Resource ownership | The framework/adapter/host/application responsible for creation, registration, activation, drain, close/disposal, and signals. |
| Limitations | Guarantees intentionally not provided, unsupported combinations, and policies the application must implement separately. |
| Examples and alternatives | Complete runnable examples or explicitly scoped fragments, expected results, alternative selection criteria, and related contracts. |
| Evidence | Paths to actual implementation, public exports, tests, and executable examples with the relevant behavior. Provide verification commands and required environment; distinguish unexecuted scope and external dependencies. |

Record execution date, exact checkout/head, changed files, commands, exit codes, actual stdout/observations, and unverified scope in a verification receipt. Structure, link, and code-equality checks do not automatically prove translation meaning or runtime behavior. This authority policy is a documentation policy, not a runtime API; its application evidence is the [Docs hub](../README.md), and project-local [docs skill](../../.agents/skills/fluo-docs-governance/SKILL.md) and [contract skill](../../.agents/skills/fluo-contract-governance/SKILL.md).

## Conflicting sources

Compare the existing contract, owning implementation, and tests together to determine whether the discrepancy is a documentation error or an implementation regression. Record missing or irrelevant tests as an evidence gap. Do not silently reduce an existing guarantee, ordering promise, error behavior, or cleanup responsibility to match the implementation.

Resolve conflicts in the owning document before updating summaries. If public behavior must change, obtain approval separately from documentation reorganization and update implementation, tests, contracts, migration guidance, and required Changesets together. State unresolved conflicts in the review handoff rather than describing them as aligned contracts.

## Change sequence and bilingual increments

Website language exception: [the website content in fluo-docs](https://github.com/fluojs/fluo-docs/tree/main/apps/docs/content/docs) is English-only.
Previous localized website URLs redirect to `/docs`; translated website files
are removed. The bilingual sequence
below still governs repository contracts and package documentation; an
English-only website explanation does not waive those source-owner obligations.

1. **Establish the Docs contract:** Identify the owner pair and affected contracts, then resolve conflicts with existing promises.
2. **Verify evidence:** Compare implementation and tests and exercise affected execution paths. Keep commands, results, and limitations in a receipt.
3. **Review both locales:** Compare code, commands, results, defaults, limitations and failure conditions in both owner documents. Do not merge untranslated drafts.

When migrating existing machine sentinels, stable links, and checker consumers, align the owner document, triggers, assertions, and negative regressions in the same verified change without reducing detection strength. In `fluo-docs`, `pnpm verify` rejects translated website files and does not replace EN/KO meaning review. Do not add tests that pin natural-language sentences or prompts.
