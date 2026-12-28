import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { validateLedger } from '../../../../tooling/governance/lane-ledger-state.mjs';
import { assertLaneSourceBinding, isPlanningLaneLedger } from '../../../workflow-contracts/contracts.mjs';
import { planningLedgerDirectory } from '../../../workflow-contracts/lane-storage.mjs';
import { validateApprovals } from '../../create-ledger/scripts/approval-contracts.mjs';
import { planIsCanonical, readyLedger } from '../../create-ledger/scripts/plan-contracts.mjs';

// v2 has no repository field. Bind the trusted checkout, including any push override.
function assertRepository(root, repository) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  if (typeof repository !== 'string' || !/^[\w-]+\/[\w.-]+$/u.test(repository)
    || realpathSync(git('rev-parse', '--show-toplevel')) !== root) {
    throw new TypeError('Expected the repository root and owner/repo');
  }
  for (const options of [[], ['--push']]) {
    const url = git('remote', 'get-url', '--all', ...options, 'origin');
    const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?$/u.exec(url);
    if (match?.[1] !== repository) {
      throw new TypeError('Repository does not match origin');
    }
  }
}

function readPublished(root, path) {
  const file = resolve(root, path);
  if (realpathSync(file) !== file || !lstatSync(file).isFile()) {
    throw new TypeError('Expected a regular file without symlinks');
  }
  return readFileSync(file);
}

function assertPublication(root, ledger) {
  const artifact = JSON.parse(readPublished(root, ledger.source.search_ledger).toString('utf8'));
  assertLaneSourceBinding(ledger, artifact);
  const approvals = ['confirmed-issues', 'suggested-additions', 'lane-plan'].map((gate) => {
    const id = `approval-${ledger.lane_id}-${gate}`;
    const receipt = JSON.parse(readPublished(root, `.omo/approvals/${id}.json`).toString('utf8'));
    const { version, lane_id, ...approval } = receipt;
    if (version !== 1 || lane_id !== ledger.lane_id || approval.approval_id !== id || Object.hasOwn(approval, 'approved')) {
      throw new TypeError('Invalid published receipt');
    }
    return approval;
  });
  const { plan, ...finalApproval } = approvals[2];
  if (!planIsCanonical(plan, artifact)) {
    throw new TypeError('Invalid published plan');
  }
  // Publication consumes only approved inputs and stores the two ordered partitions separately.
  const inputs = [approvals[0], approvals[1], finalApproval].map((approval) => ({ ...approval, approved: true }));
  const recommendations = [...inputs[1].issue_numbers, ...plan.suggested_but_excluded];
  const failure = validateApprovals(inputs, artifact, plan, recommendations);
  const binding = plan.release_handoffs.length ? finalApproval.binding_sha256 : undefined;
  if (failure || !isDeepStrictEqual(ledger, readyLedger(plan, artifact, ledger.source.search_ledger, binding))) {
    throw new TypeError(failure ?? 'Ledger does not match published plan');
  }
  return artifact;
}

/** Read planning authority for one confirmed issue; never import execution state. */
export function readIntake(root, ledgerPath, repository, issue) {
  const checkout = realpathSync(root);
  assertRepository(checkout, repository);
  const path = `${planningLedgerDirectory}/${basename(ledgerPath)}`;
  if (ledgerPath !== path && ledgerPath !== resolve(root, path)) {
    throw new TypeError('Expected canonical planning ledger path');
  }
  const bytes = readPublished(checkout, path);
  const ledger = JSON.parse(bytes.toString('utf8'));
  validateLedger(path, ledger);
  if (!isPlanningLaneLedger(ledger) || basename(path) !== `${ledger.lane_id}.json`
    || !ledger.confirmed_issues.includes(issue) || ledger.release_handoffs.includes(issue)) {
    throw new TypeError('Expected a confirmed non-release issue in a ready planning ledger');
  }
  for (const dependencies of Object.values(ledger.dependency_graph)) {
    if (dependencies.some((number) => !ledger.confirmed_issues.includes(number))) {
      throw new TypeError('Dependency outside confirmed issues');
    }
  }
  const artifact = assertPublication(checkout, ledger);
  const index = artifact.selected_issues.indexOf(issue);
  return {
    ...(index >= 0 && artifact.issue_digests && { registeredDigest: artifact.issue_digests[index] }),
    laneId: ledger.lane_id,
    baseBranch: ledger.base_branch,
    authority: ledger.authority_scope,
    dependencies: ledger.dependency_graph[issue] ?? [],
    retryPolicy: ledger.retry_policy,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
