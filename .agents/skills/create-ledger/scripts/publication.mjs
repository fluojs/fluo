import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

import {
  executionLaneDirectory,
  legacyExecutionLaneDirectory,
  planningLedgerDirectory,
} from '../../../workflow-contracts/lane-storage.mjs';
import { publishSearchArtifact } from '../../search-issue/scripts/publish-search-artifact.mjs';

class UnsafeOutputPathError extends TypeError {}

const ensureDirectory = (path) => {
  if (!existsSync(path)) {
    mkdirSync(path);
  }
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new UnsafeOutputPathError(`${path} must be a real directory.`);
  }
};

const ensureOutputDirectories = (outputRoot) => {
  ensureDirectory(outputRoot);
  const omoDirectory = resolve(outputRoot, '.omo');
  const ledgerDirectory = resolve(outputRoot, planningLedgerDirectory);
  const approvalDirectory = resolve(omoDirectory, 'approvals');
  ensureDirectory(omoDirectory);
  ensureDirectory(ledgerDirectory);
  ensureDirectory(approvalDirectory);
  return { ledgerDirectory, approvalDirectory };
};

const writeCandidate = (directory, name, value) => {
  const path = resolve(directory, `.${name}.${randomUUID()}.tmp`);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  return path;
};

const safeUnlink = (path) => {
  if (existsSync(path)) {
    unlinkSync(path);
  }
};

const publishReadyLane = (outputRoot, prepared) => {
  let directories;
  try {
    directories = ensureOutputDirectories(outputRoot);
  } catch (error) {
    if (error instanceof UnsafeOutputPathError) {
      return { status: 'rejected', reason: 'unsafe_output_path' };
    }
    throw error;
  }

  const filename = `${prepared.ledger.lane_id}.json`;
  const relativeTarget = `${planningLedgerDirectory}/${filename}`;
  const target = resolve(outputRoot, relativeTarget);
  const ledgerCandidate = writeCandidate(
    directories.ledgerDirectory,
    prepared.ledger.lane_id,
    prepared.ledger,
  );
  const approvalCandidates = prepared.approvals.map((approval) => ({
    candidate: writeCandidate(
      directories.approvalDirectory,
      approval.approval_id,
      {
        version: 1,
        approval_id: approval.approval_id,
        gate: approval.gate,
        binding_sha256: approval.binding_sha256,
        lane_id: prepared.ledger.lane_id,
        ...(approval.gate === 'lane-plan'
          ? {
              release_handoff_attestations:
                approval.release_handoff_attestations,
              plan: prepared.plan,
            }
          : { issue_numbers: approval.issue_numbers }),
      },
    ),
    target: resolve(
      directories.approvalDirectory,
      `${approval.approval_id}.json`,
    ),
  }));
  const linkedApprovals = [];
  let published = false;

  try {
    for (const approval of approvalCandidates) {
      try {
        linkSync(approval.candidate, approval.target);
        linkedApprovals.push(approval.target);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
          return { status: 'rejected', reason: 'approval_replayed' };
        }
        throw error;
      }
    }
    try {
      // The execution directory also contains historical v2 planning ledgers.
      for (const directory of [executionLaneDirectory, legacyExecutionLaneDirectory]) {
        if (lstatSync(resolve(outputRoot, directory, filename), { throwIfNoEntry: false })) {
          return { status: 'rejected', reason: 'target_collision' };
        }
      }
      linkSync(ledgerCandidate, target);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        return { status: 'rejected', reason: 'target_collision' };
      }
      throw error;
    }
    published = true;
    return { status: 'ready', ledger: relativeTarget };
  } finally {
    if (!published) {
      for (const approvalTarget of linkedApprovals) {
        safeUnlink(approvalTarget);
      }
    }
    safeUnlink(ledgerCandidate);
    for (const approval of approvalCandidates) {
      safeUnlink(approval.candidate);
    }
  }
};

/** Shared atomic publication for trusted-lead and fixture preparation. */
export const publishPreparedLane = (outputRoot, prepared) => {
  if (prepared.kind === 'rejected') return prepared.result;
  let result;
  if (prepared.publishArtifact) {
    try {
      const published = publishSearchArtifact({
        repositoryRoot: outputRoot,
        runId: prepared.artifact.search_run_id,
        issueNumbers: prepared.artifact.selected_issues,
      });
      if (
        published.artifact_path !== prepared.artifactPath ||
        JSON.stringify(published.artifact) !==
          JSON.stringify(prepared.artifact)
      ) {
        throw new TypeError(
          'Published artifact does not match normalized intake.',
        );
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        result = { status: 'rejected', reason: 'artifact_collision' };
      } else if (
        error instanceof TypeError &&
        /symbolic-link|symlink/u.test(error.message)
      ) {
        result = { status: 'rejected', reason: 'unsafe_output_path' };
      } else {
        throw error;
      }
    }
  }
  result ??= publishReadyLane(outputRoot, prepared);
  return result;
};
