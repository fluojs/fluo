import { assertContract } from '../../.agents/workflow-contracts/contracts.mjs';
import { assert } from './lane-ledger-contract.mjs';
import { validateDependencyGraph } from './lane-ledger-dependency.mjs';

function validateReleaseHandoffs(path, ledger, confirmedIssues) {
  const handoffs = ledger.release_handoffs;
  assert(
    Object.hasOwn(ledger, 'lane_plan_approval_sha256') === (handoffs.length > 0),
    path,
    'lane_plan_approval_sha256 is required exactly for non-empty release_handoffs',
  );
  assert(
    new Set(handoffs).size === handoffs.length && handoffs.every((issue) => confirmedIssues.has(issue)),
    path,
    'release_handoffs must contain unique confirmed issues',
  );
  for (const issue of handoffs) {
    assert(
      ledger.lanes.some((lane) => lane.queue.length === 1 && lane.queue[0] === issue),
      path,
      'release handoff must occupy a dedicated single-issue lane',
    );
  }
}

export function validateLedger(path, ledger) {
  try {
    assertContract('ledger', ledger);
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
  const confirmedIssues = new Set(ledger.confirmed_issues);
  validateDependencyGraph(path, ledger.dependency_graph, confirmedIssues);
  validateReleaseHandoffs(path, ledger, confirmedIssues);

  const bounded = ledger.retry_policy.max_same_failure_repeats !== null;
  assert(
    ledger.retry_policy.retry_count_is_terminal === (bounded && ledger.merge_policy !== 'supervisor-full-auto'),
    path,
    'retry_policy.retry_count_is_terminal must match retry limits and merge_policy',
  );
}
