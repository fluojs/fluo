# Fluo OMO+Senpi assets

Project-local OMO entrypoints and knowledge packs live under `.agents/skills/`.
Machine-consumed workflow contracts live under `.agents/workflow-contracts/`.
Runtime state belongs under `.omo/`; skills and memory are not run-state stores.

```json omo-native-assets
{
  "schemaVersion": 1,
  "skills": [
    { "kind": "entrypoint", "name": "create-ledger", "path": ".agents/skills/create-ledger/SKILL.md" },
    { "kind": "entrypoint", "name": "docs-sync-guardian", "path": ".agents/skills/docs-sync-guardian/SKILL.md" },
    { "kind": "entrypoint", "name": "execute-lane", "path": ".agents/skills/execute-lane/SKILL.md" },
    { "kind": "entrypoint", "name": "search-issue", "path": ".agents/skills/search-issue/SKILL.md" },
    { "kind": "stage", "name": "issue-preflight", "path": ".agents/skills/issue-preflight/SKILL.md" },
    { "kind": "stage", "name": "issue-implement", "path": ".agents/skills/issue-implement/SKILL.md" },
    { "kind": "stage", "name": "verify-local", "path": ".agents/skills/verify-local/SKILL.md" },
    { "kind": "stage", "name": "review-head", "path": ".agents/skills/review-head/SKILL.md" },
    { "kind": "stage", "name": "sync-pr", "path": ".agents/skills/sync-pr/SKILL.md" },
    { "kind": "knowledge", "name": "fluo-contract-governance", "path": ".agents/skills/fluo-contract-governance/SKILL.md" },
    { "kind": "knowledge", "name": "fluo-docs-governance", "path": ".agents/skills/fluo-docs-governance/SKILL.md" },
    { "kind": "knowledge", "name": "fluo-package-audit", "path": ".agents/skills/fluo-package-audit/SKILL.md" },
    { "kind": "knowledge", "name": "fluo-release-operations", "path": ".agents/skills/fluo-release-operations/SKILL.md" }
  ],
  "shippedContractPaths": [
    ".agents/MIGRATION.md",
    ".agents/README.md",
    ".agents/THREAT_MODEL.md",
    ".agents/VALIDATION.md",
    ".agents/skills/docs-sync-guardian/SKILL.md",
    ".agents/skills/docs-sync-guardian/references/guardian.md",
    ".agents/skills/docs-sync-guardian/references/workflow.md",
    ".agents/workflow-contracts/blocker.schema.json", ".agents/workflow-contracts/contracts.mjs", ".agents/workflow-contracts/event.schema.json",
    ".agents/workflow-contracts/lane-dag-binding.schema.json", ".agents/workflow-contracts/lane-ledger-v2.schema.json", ".agents/workflow-contracts/local-review-verdict.schema.json",
    ".agents/workflow-contracts/receipt.schema.json", ".agents/workflow-contracts/review-preflight.schema.json", ".agents/workflow-contracts/review-verdict.schema.json",
    ".agents/workflow-contracts/schema-validator.mjs", ".agents/workflow-contracts/search-artifact-v2.schema.json"
  ]
}
```

The project `.omo/omo.jsonc` registers six stage `subagent_type` values:
`fluo-issue-preflight`, `fluo-issue-implementer`, `fluo-contract-reviewer`,
`fluo-code-reviewer`, `fluo-verification-reviewer`, and `fluo-retrospective`.
Use the engine/preparation `dispatch` target; each agent reads its own role
reference from the supplied repository or checkout first. New successes identify
the assigned agent, and each new review envelope has its axis-specific `agent`.
Unavailable targets produce typed `input-preparation` blocks with
`fix_back_eligible: false`; category workers cannot replace these agents.
Unregistered guardian/auditor roles keep category-routed reference assignments.
Search reviewer categories remain in `search-issue/references/domain.json`,
validated against the repository-owned allowlist in `dispatch-targets.mjs`.

`execute-lane` alone owns execution ordering, retries, CI subscriptions, merge,
and cleanup. Stage skills perform one lane-bound action and return evidence;
they are not alternative issue-to-PR or PR-to-merge workflows.
