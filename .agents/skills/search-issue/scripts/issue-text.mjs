import { createHash } from 'node:crypto';

import { issueDigest } from '../../issue-preflight/scripts/contracts.mjs';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const registrationMarker = (ledger, draft) =>
  `<!-- fluo-search:${digest({ repository: ledger.repository, run_id: ledger.run_id, draft })} -->`;

// A prefix in explanatory text is not a marker. Reserve complete comments,
// including unknown identifiers; only the exact generated marker proves a match.
export const hasRegistrationMarker = (body) => /<!-- fluo-search:[^\s<>]+ -->/u.test(body);

export const hasText = (text) => typeof text === 'string' && text.trim().length > 0;
const hasItems = (items) => Array.isArray(items) && items.length > 0 && items.every(hasText);

export const renderIssue = (ledger, draft) => {
  const [finding] = draft.findings;
  const [brief] = draft.rd_briefs;
  const records = [...draft.findings, ...draft.rd_briefs];
  if (records.some((record) => Object.hasOwn(record, 'safety_route') && record.safety_route !== 'public-issue')) {
    throw new TypeError(`Non-public source in ${draft.draft_id}.`);
  }
  const change = draft.root_cause ? draft.title.slice(`[${draft.package}] `.length)
    : brief ? brief.recommended_option : finding.preserve_contract_fix;
  const { preserve, acceptance_criteria: checks } = draft.root_cause ? draft : records[0];
  if ((!draft.root_cause && records.length !== 1) || !hasText(change) || !hasText(preserve) ||
      !hasItems(checks) || (brief && (!hasText(brief.current_surface) || !hasItems(brief.evidence_basis)))) {
    throw new TypeError(`Incomplete issue ${draft.draft_id}: check scope, change, preservation and verification.`);
  }
  const observations = brief
    ? [brief.user_problem, brief.current_surface, ...brief.evidence_basis.map((source) => `- ${source}`)]
    : draft.findings.map(({ problem, evidence }) => `- ${problem} (${evidence.join(', ')})`);
  const body = [
    '## Problem', [draft.root_cause, observations.join('\n')].filter(hasText).join('\n\n'),
    '## Expected change', change,
    '## Preserve', preserve,
    '## Verification', checks.map((check) => `- [ ] ${check}`).join('\n'),
  ].join('\n\n');
  if (hasRegistrationMarker(body)) {
    throw new TypeError(`Reserved registration marker in ${draft.draft_id}.`);
  }
  return `${body}\n\n${registrationMarker(ledger, draft)}`;
};

export const previewIssue = (ledger, draft) => {
  const issue = { title: draft.title, body: renderIssue(ledger, draft) };
  return { ...issue, issue_digest: issueDigest(issue) };
};
