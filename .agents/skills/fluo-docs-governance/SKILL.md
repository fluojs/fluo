---
name: fluo-docs-governance
description: Fluo EN/KO documentation parity and evidence knowledge.
compatibility: omo
---

# Fluo docs governance

Maintain parity across root READMEs, `docs/`, example READMEs, and package
READMEs.
The official website in [fluo-docs](https://github.com/fluojs/fluo-docs) is English-only.
Do not add localized website files or locale selection. Old `/en/docs` and
`/ko/docs` URLs redirect to the canonical `/docs` pages.
This website exception does not change repository translation rules.
Update English and Korean companions together, preserve canonical links, and
align tooling claims with `docs/reference/toolchain-contract-matrix.md`.

Documentation fixes that change behavioral claims require source/contract
evidence and passing docs CI. Keep raw commands, identifiers, paths, URLs, and
logs untranslated.

Follow `docs/contracts/documentation-authority.md` and the source ownership table
in `docs/README.md`. Docs is the normative framework contract layer for AI,
including delegated package API owners in package READMEs. Keep their installation,
public imports, essential usage, defaults, and guarantee summaries; link shared
contracts instead of duplicating API bodies into `docs/` or leaving only links.
AI reads CONTEXT, the ownership table/package chooser, the owning contract, then
implementation, tests, and execution evidence. Application policies are not framework guarantees.

Use the authority policy's concise Markdown fields for scope, prerequisites,
public imports, inputs, defaults, outputs, order, failures, resource ownership,
limitations, examples/alternatives, and evidence. Resolve conflicting claims
against existing contracts, implementation, and tests before updating summaries.
Do not silently reduce guarantees to match implementation; public behavior changes
require separate approval and the corresponding contract/test/release work.

Verify the owning Docs contract and source evidence, then align both locales.

[The website tutorial](https://github.com/fluojs/fluo-docs/tree/main/apps/docs/content/docs/tutorial) and `examples/fluo-blog/` provide a short,
executable HTTP/DI companion.
Preserve existing headings/anchors, links, machine sentinels, and checker consumers
until their owners, triggers, assertions, and negative regressions migrate together
without weaker detection. Authority guidance alone does not establish complete
package migration.

In `fluo-docs`, `pnpm verify` rejects localized website files, not semantic translation
differences. Review repository EN/KO instructions together and exercise
the affected tutorial checkpoints, including intermediate states.

Run `pnpm verify:docs` for knowledge and package guide coverage,
`pnpm docs:examples-check` for executable examples, and
`pnpm verify:platform-consistency-governance` for contract and link checks.
Framework documentation checks run offline.
Review meaning, defaults, failures, and ownership separately; do not add prose-
or prompt-pinning tests. Record exact checkout/head, affected Docs owners and guide links, actual commands, exit codes, observations,
and unverified scope in the verification receipt.
