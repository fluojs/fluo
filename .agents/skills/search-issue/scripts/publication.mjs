import { linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertContract, searchArtifactDigest } from '../../../workflow-contracts/contracts.mjs';
import { assertLedger, planningHandoff } from './ledger-contract.mjs';

const safeRunId = /^(?!.*(?:\.|\.lock)$)[A-Za-z0-9][A-Za-z0-9+._-]*$/u;

export const searchArtifact = (runId, repository, selectedIssues, issueDigests) => {
  const identity = {
    version: 2,
    artifact_id: `search:${runId}`,
    search_run_id: runId,
    repository,
    selected_issues: selectedIssues,
    ...(issueDigests === undefined ? {} : { issue_digests: issueDigests }),
  };
  const { version, artifact_id, ...content } = identity;
  const artifact = { version, artifact_id, sha256: searchArtifactDigest(identity), ...content };
  assertContract('search-artifact', artifact);
  return artifact;
};

export const registeredIssues = (ledger) => {
  assertLedger(ledger);
  const receipts = ledger.registration_results.filter((receipt) => receipt.issue_number !== null);
  const issueNumbers = receipts.map((receipt) => receipt.issue_number);
  const issueDigests = receipts.map((receipt) => receipt.issue_digest);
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
    publishJsonExclusive(artifactTarget, searchArtifact(runId, ledger.repository, selectedIssues, issueDigests));
  }

  return {
    status: 'completed',
    invocation_count: completedLedger.invocations.length,
    registered_issue_count: selectedIssues.length,
  };
};
