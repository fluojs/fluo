import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

import { checkRegistration } from '../../../workflow-contracts/issue-approval.mjs';
import { issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { assertLedger, assertTriage, registrationMarker } from './ledger-contract.mjs';

const gh = (args, options = {}) => {
  const result = spawnSync('gh', args, { encoding: 'utf8', timeout: 30000, ...options });
  if (result.error || result.status !== 0) {
    throw new TypeError(`gh ${args.slice(0, 2).join(' ')} failed: ${result.error?.message ?? result.stderr}`);
  }
  return result.stdout.trim();
};

const hasText = (text) => typeof text === 'string' && text.trim().length > 0;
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
  if (body.includes('<!-- fluo-search:')) {
    throw new TypeError(`Reserved registration marker in ${draft.draft_id}.`);
  }
  return `${body}\n\n${registrationMarker(ledger, draft)}`;
};

export const githubTransport = ({ repository }) => ({
  labels: () => {
    const labels = JSON.parse(gh(['label', 'list', '--repo', repository, '--limit', '1000', '--json', 'name']));
    if (!Array.isArray(labels) || labels.length >= 1000 ||
        labels.some((label) => typeof label?.name !== 'string')) throw new TypeError('Invalid label lookup.');
    return labels.map((label) => label.name);
  },
  lookup: (marker) => {
    // Search indexing can lag behind a successful create. Read every REST page
    // including closed issues, retaining only matches. Ten issues per response
    // bound memory to 8 MiB; each request has its own two-minute deadline, rather
    // than imposing a deadline on downloading the repository's entire history.
    const matches = [];
    let page = 1;
    while (true) {
      const response = gh(['api', '--include',
        `repos/${repository}/issues?state=all&sort=created&direction=asc&per_page=10&page=${page}`],
      { maxBuffer: 8 * 1024 * 1024, timeout: 120000 });
      const boundary = response.search(/\r?\n\r?\n/u);
      if (boundary === -1) throw new TypeError('Missing issue lookup response headers.');
      const headers = response.slice(0, boundary).split(/\r?\n/u);
      if (!/^HTTP\/[\d.]+\s+200(?:\s|$)/u.test(headers[0])) {
        throw new TypeError('Unsuccessful issue lookup response.');
      }
      const candidates = JSON.parse(response.slice(boundary).trim());
      if (!Array.isArray(candidates) || candidates.length > 10 ||
          candidates.some((candidate) => !candidate ||
            !Number.isSafeInteger(candidate.number) || candidate.number <= 0 ||
            typeof candidate.html_url !== 'string' ||
            (candidate.body !== null && typeof candidate.body !== 'string'))) {
        throw new TypeError('Malformed issue lookup page.');
      }
      for (const candidate of candidates) {
        if (candidate.body?.split('\n').includes(marker)) {
          matches.push({ number: candidate.number, url: candidate.html_url, title: candidate.title, body: candidate.body });
          if (matches.length > 1) throw new TypeError('Ambiguous registration lookup.');
        }
      }
      const linkHeaders = headers.filter((header) => /^link:/iu.test(header));
      if (linkHeaders.length > 1) throw new TypeError('Ambiguous issue pagination headers.');
      let nextPage = null;
      if (linkHeaders.length) {
        for (const link of linkHeaders[0].slice(5).trim().split(/,\s*/u)) {
          const relation = /^<([^>]+)>;\s*rel="(next|prev|first|last)"$/u.exec(link);
          if (relation === null) throw new TypeError('Malformed issue pagination link.');
          const target = new URL(relation[1]);
          if (target.origin !== 'https://api.github.com') throw new TypeError('Invalid issue pagination origin.');
          if (relation[2] === 'next') {
            const number = Number(target.searchParams.get('page'));
            if (nextPage !== null || !Number.isSafeInteger(number) || number !== page + 1 ||
                target.searchParams.get('per_page') !== '10') {
              throw new TypeError('Invalid next issue page.');
            }
            nextPage = number;
          }
        }
      }
      if (nextPage === null) return matches;
      if (candidates.length === 0) throw new TypeError('Truncated issue pagination.');
      page = nextPage;
    }
  },
  create: ({ draft, decision, body }) => {
    const url = gh(['issue', 'create', '--repo', repository, '--title', draft.title, '--body', body,
      ...decision.labels.flatMap((label) => ['--label', label])]);
    const number = Number(url.split('/').at(-1));
    return { number, url };
  },
});

function pendingDraft(ledger) {
  const { pending_issue_digest: original, registration_results: receipts } = ledger;
  const next = assertTriage(ledger).find(({ draft }) => !receipts.some((item) => item.draft_id === draft.draft_id));
  if (!['registering', 'blocked'].includes(ledger.status) || !original ||
      !ledger.authority.explicit_harness_invocation || ledger.authority.investigation_only ||
      next?.decision.decision !== 'register' ||
      issueDigest({ title: next.draft.title, body: renderIssue(ledger, next.draft) }) !== original) {
    throw new TypeError('Expected a pending registration and confirmed issue number.');
  }
  return next.draft;
}

// A transport error or an empty lookup alone is not proof. The lead retains
// the independent refusal evidence outside the mutable search run.
export function confirmNoCreate(ledger, root) {
  const draft = pendingDraft(ledger);
  const { pending_issue_digest: digest, ...rest } = ledger;
  const path = resolve(root, `.omo/approvals/no-create-${digest}.json`);
  const read = file => {
    if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw new TypeError('Invalid evidence path.');
    return readFileSync(file);
  };
  const confirmation = JSON.parse(read(path));
  const evidence = read(`${path}.log`);
  if (!evidence.length || confirmation.outcome !== 'not-created' || !hasText(confirmation.approval_id) ||
      confirmation.repository !== ledger.repository || confirmation.run_id !== ledger.run_id ||
      confirmation.digest !== digest || confirmation.sha256 !== createHash('sha256').update(evidence).digest('hex') ||
      githubTransport(ledger).lookup(registrationMarker(ledger, draft)).length !== 0) {
    throw new TypeError('Unconfirmed non-creation.');
  }
  return assertLedger({ ...rest, status: 'registering', blocked_reason: null,
    registration_results: [...ledger.registration_results, {
      draft_id: draft.draft_id, decision: 'register', issue_number: null, issue_url: null, marker: null,
      issue_digest: digest, no_create: { approval_id: confirmation.approval_id, sha256: confirmation.sha256 },
    }] });
}

// Resolve only the interrupted send. Never fall through to creation of another draft.
export const reconcileIssue = (ledger, root, number) => {
  const { pending_issue_digest: original, repository, registration_results: receipts, ...rest } = ledger;
  if (ledger.status !== 'registering' || !Number.isSafeInteger(number) || number < 1) {
    throw new TypeError('Expected a pending registration and confirmed issue number.');
  }
  const draft = pendingDraft(ledger);
  const marker = registrationMarker(ledger, draft);
  const [match] = githubTransport(ledger).lookup(marker);
  const issue = JSON.parse(gh(['api', `repos/${repository}/issues/${number}`]));
  if ((match && match.number !== number) || issue?.number !== number || 'pull_request' in issue ||
      issue.state !== 'open' || issue.html_url !== `https://github.com/${repository}/issues/${number}` ||
      !hasText(issue.title) || !hasText(issue.body) || issue.body.replace(marker, '').includes('<!-- fluo-search:')) {
    throw new TypeError('Invalid or ambiguous registration target.');
  }
  checkRegistration(root, repository, number, original, issueDigest(issue));
  return assertLedger({ ...rest, repository, registration_results: [...receipts, {
    draft_id: draft.draft_id, decision: 'register', issue_number: number,
    issue_url: issue.html_url, marker, issue_digest: original,
  }] });
};

// Persist each receipt before attempting the next draft. A crash between remote
// creation and this write is recovered through the durable marker in the body.
export const registerLedger = ({ domain, ledger, transport, save = () => {} }) => {
  assertLedger(ledger);
  const triaged = assertTriage(ledger, domain);
  const canRegister = ledger.authority.explicit_harness_invocation &&
    !ledger.authority.investigation_only;
  let current = ledger;
  let labels;
  const ghCalls = [];
  for (const { decision, draft } of triaged) {
    if (current.registration_results.some((receipt) => receipt.draft_id === draft.draft_id)) continue;
    let receipt = { draft_id: draft.draft_id, decision: decision.decision,
      issue_number: null, issue_url: null, marker: null };
    if (decision.decision === 'register' && canRegister) {
      labels ??= transport.labels();
      if (decision.labels.some((label) => !labels.includes(label))) {
        throw new TypeError(`Required GitHub labels unavailable for ${draft.draft_id}.`);
      }
      const marker = registrationMarker(current, draft);
      const matches = transport.lookup(marker);
      if (matches.length > 1) throw new TypeError(`Ambiguous registration lookup for ${draft.draft_id}.`);
      const body = renderIssue(current, draft);
      const digest = issueDigest({ title: draft.title, body });
      const [match] = matches;
      if (match && (match.title !== draft.title || match.body !== body)) {
        throw new TypeError(`Registered issue #${match.number} differs from approved text; reconcile that issue.`);
      }
      if (current.pending_issue_digest && (!match || current.pending_issue_digest !== digest)) {
        throw new TypeError(`Unconfirmed registration for ${draft.draft_id}; do not send again.`);
      }
      if (!match) {
        // With a lost response, even the marker may have been edited away.
        save({ ...current, pending_issue_digest: digest });
      }
      const issue = match ?? transport.create({ draft, decision, marker, body });
      if (!Number.isSafeInteger(issue.number) || issue.number <= 0 ||
          issue.url !== `https://github.com/${ledger.repository}/issues/${issue.number}`) {
        throw new TypeError(`Malformed creation receipt for ${draft.draft_id}.`);
      }
      receipt = { ...receipt, issue_number: issue.number, issue_url: issue.url, marker, issue_digest: digest };
      if (current.pending_issue_digest) {
        current = { ...current };
        delete current.pending_issue_digest;
      }
      if (matches.length === 0) ghCalls.push({ draft_id: draft.draft_id, issue_number: issue.number });
    }
    current = assertLedger({
      ...current, status: 'registering', blocked_reason: null,
      registration_results: [...current.registration_results, receipt],
    });
    save(current);
  }
  return { ledger: current, ghCalls };
};

export const applyTriage = ({ domain, ledger, scenario }) =>
  registerLedger({
    domain, ledger,
    transport: {
      labels: () => domain.labels, lookup: () => [],
      create: ({ draft }) => {
        const number = scenario.fake_issue_numbers?.[draft.draft_id];
        return { number, url: `https://github.com/${ledger.repository}/issues/${number}` };
      },
    },
  });

export const registerAndPublish = async ({ domain, ledger, outputDirectory, scenario }) => {
  const registered = applyTriage({ domain, ledger, scenario });
  const { publishRun } = await import('./publication.mjs');
  return publishRun({ ...registered, outputDirectory, runId: ledger.run_id });
};
