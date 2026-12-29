---
name: fluo-contract-governance
description: Fluo behavioral contract precedence and change-impact knowledge.
compatibility: omo
---

# Fluo contract governance

Treat `docs/contracts/`, package READMEs and their delegated topics as binding before changing
code. Prefer standards-first, explicit, runtime-consistent behavior.

Apply `docs/contracts/documentation-authority.md`: Docs is the normative framework
contract layer for AI. Route AI from CONTEXT through the Docs ownership table/package
chooser to the shared contract or package README. Keep installation, exact public
imports, essential usage, brief core APIs, essential defaults, limitations and
guarantee summaries there. For details, follow the package's local docs index
when present to the owning topic, otherwise read the inline contract. Check its
execution evidence. Indexes navigate; they do not own contracts. See
`docs/reference/package-documentation.md` for templates. Application policies do
not become framework guarantees.

For each distinct contract, identify one EN/KO owner pair and expose scope,
prerequisites, public imports, inputs, defaults, outputs, order, failures, resource
ownership, limitations, examples/alternatives, and evidence in concise Markdown.
Compare existing contracts, implementation, and tests when sources conflict.
Determine whether a discrepancy is a documentation error or an implementation
regression; never silently reduce a promise to match implementation. Separate
public behavior changes from documentation reorganization for approval.

For every change, check public API, tests, README and Docs companions, and
Changesets impact. Preserve intentional limitations unless the contract and
migration guidance change together.

Verify the framework contracts and both locales in this repository.
Record owner and guide impact, actual commands/results, exact checkout/head, and
unverified scope. Preserve stable headings/anchors, links, sentinels, and checker
dependencies until their migration is verified with equivalent or stronger
assertions and negative regressions. Do not claim complete migration from policy
changes alone or add tests that pin prose or prompts.

Primary references:

- `docs/contracts/documentation-authority.md`
- `docs/contracts/behavioral-contract-policy.md`
- `docs/contracts/testing-guide.md`
- `docs/contracts/public-export-tsdoc-baseline.md`
- `docs/contracts/platform-conformance-authoring-checklist.md`
