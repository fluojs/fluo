import { linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { searchArtifactDigest } from '../../../workflow-contracts/contracts.mjs';
import { issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { assertLedger, planningHandoff } from './ledger-contract.mjs';
import { renderIssue } from './registration.mjs';

const safeRunId = /^(?!.*(?:\.|\.lock)$)[A-Za-z0-9][A-Za-z0-9+._-]*$/u;

export const searchArtifact = (runId, selectedIssues, issueDigests) => {
  const identity = {
    version: 2,
    artifact_id: `search:${runId}`,
    search_run_id: runId,
    selected_issues: selectedIssues,
    ...(issueDigests === undefined ? {} : { issue_digests: issueDigests }),
  };
  const { version, artifact_id, ...content } = identity;
  return { version, artifact_id, sha256: searchArtifactDigest(identity), ...content };
};

export const registeredIssues = (ledger) => {
  const receipts = ledger.registration_results.filter((receipt) => receipt.issue_number !== null);
  const issueNumbers = receipts.map((receipt) => receipt.issue_number);
  if (ledger.status === 'completed' && receipts.every((receipt) => receipt.issue_digest === undefined)) {
    // Completed legacy runs may reuse their original artifact, never backfill a digest.
    return { issueNumbers };
  }
  const issueDigests = receipts.map((receipt) => {
    const draft = ledger.drafts.find((item) => item.draft_id === receipt.draft_id);
    if (!receipt.issue_digest || receipt.issue_digest !== issueDigest({ title: draft.title, body: renderIssue(ledger, draft) })) {
      throw new TypeError(`Missing or changed approved text for #${receipt.issue_number}; reconcile that issue.`);
    }
    return receipt.issue_digest;
  });
  return { issueNumbers, issueDigests };
};

export const publishJsonExclusive = (target, value) => {
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  try {
    linkSync(temporary, target);
  } finally {
    unlinkSync(temporary);
  }
};

export const publishRun = ({ ghCalls, ledger, outputDirectory, runId }) => {
  if (typeof runId !== 'string' || !safeRunId.test(runId)) {
    throw new TypeError('run_id must be a safe artifact basename.');
  }

  assertLedger(ledger);
  const { issueNumbers: selectedIssues, issueDigests } = registeredIssues(ledger);
  const artifactPath =
    selectedIssues.length === 0
      ? null
      : `.omo/search-issue/artifacts/${runId}.json`;
  const completedLedger = {
    ...ledger,
    status: 'completed',
    handoff: artifactPath === null ? null : planningHandoff(artifactPath),
  };
  assertLedger(completedLedger);

  publishJsonExclusive(resolve(outputDirectory, 'ledger.json'), completedLedger);
  publishJsonExclusive(resolve(outputDirectory, 'gh-calls.json'), ghCalls);

  if (artifactPath !== null) {
    const artifactTarget = resolve(outputDirectory, artifactPath);
    mkdirSync(resolve(artifactTarget, '..'), { recursive: true });
    publishJsonExclusive(artifactTarget, searchArtifact(runId, selectedIssues, issueDigests));
  }

  return {
    status: 'completed',
    invocation_count: completedLedger.invocations.length,
    registered_issue_count: selectedIssues.length,
  };
};
