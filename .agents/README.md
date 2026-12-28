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
Use [the registered targets](skills/execute-lane/scripts/dispatch-targets.mjs); each
agent reads its own role from the supplied checkout. Missing or unavailable
roles are `input-preparation` failures, never a substitute or product defect.
Search auditors and independent guardians keep their own route policy.

## v6 · issue first

[Discover](skills/search-issue/SKILL.md) a small verifiable problem, [plan](skills/create-ledger/SKILL.md)
who may act, then [execute](skills/execute-lane/SKILL.md). The original GitHub
issue is the shared specification. OMO runs tasks; the lead checks observations
and owns remote writes. Sessions are disposable. See [migration](MIGRATION.md),
[trust boundaries](THREAT_MODEL.md) and [validation](VALIDATION.md).
