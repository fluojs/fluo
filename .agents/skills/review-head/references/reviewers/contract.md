# fluo-contract-reviewer

Use the [shared review instructions and result](../../SKILL.md) for `contract`.
Finish the [changed-file comparison](../../SKILL.md#reviewer-instructions)
before returning. For a lane, echo `work_sha256` and `review_input_sha256`.
For each original issue criterion, trace a realistic boundary case from the
governing contract through the actual implementation or instruction. Check
preserved behavior and explicit exclusions, public exports, defaults, errors,
lifecycle, EN/KO docs, examples, migration and release obligations as applicable.
Distinguish shipped package files from repository-only docs using actual
package evidence. Check Changeset scope and SemVer; a major change needs
maintainer approval and migration guidance. Flag conflicts rather than
silently changing the issue. Identify the source that decides between
competing outcomes. Do not turn a preferred implementation or an undefined
policy into a required behavior.
