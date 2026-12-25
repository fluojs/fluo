import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { DispatchPreparationError, reviewerTargets, stageTargets, validateDispatchTarget } from '../dispatch-targets.mjs';
import { digest, exactKeys, isDigest, isSha } from './contract.mjs';

const stages = new Map([
  ['preflight', 'preflight'],
  ['implement', 'implement'],
  ['retrospective', 'retro'],
]);

function requireInput(condition, code, agent) {
  if (!condition) { throw new DispatchPreparationError(agent, code); }
}

function checkCheckout(checkout, agent) {
  try {
    if (typeof checkout === 'string' && realpathSync(checkout) === checkout && lstatSync(checkout).isDirectory()) {
      return;
    }
  } catch (cause) {
    const error = new DispatchPreparationError(agent, 'role-checkout');
    error.cause = cause;
    throw error;
  }
  throw new DispatchPreparationError(agent, 'role-checkout');
}

// The lead supplies a fresh decideNext proposal, an owned checkout and a
// positive runtime observation. Registration alone does not prove availability.
export function resolveRole(context) {
  requireInput(exactKeys(context, ['decision', 'assignment', 'agents', 'runtime']), 'role-input');
  const { decision, assignment, agents, runtime } = context;
  requireInput(exactKeys(decision, ['issue', 'action', 'owner', 'status', 'reason', 'wakeOn', 'outcome', 'evidence'])
    && decision.owner === 'lead' && decision.status === 'ready' && decision.reason === null && decision.wakeOn === null
    && Number.isSafeInteger(decision.issue) && decision.issue > 0
    && exactKeys(decision.evidence, ['intakeDigest', 'head', 'pr']) && isDigest(decision.evidence.intakeDigest),
  'role-decision');
  const { action, evidence, outcome } = decision;
  const review = action === 'review';
  const implement = action === 'implement';
  const worker = review ? assignment?.axis : stages.get(action);
  requireInput(typeof worker === 'string' && (!review || Object.hasOwn(reviewerTargets, worker))
    && (action === 'retrospective' ? ['merged', 'externally-closed', 'cancelled'].includes(outcome) : outcome === null),
  'role-worker');
  const dispatch = review ? reviewerTargets[worker] : stageTargets[worker];
  const agent = dispatch.subagent_type;
  const keys = ['revision', 'execution', 'checkout', 'head', 'tree', 'inputDigest'];
  if (implement || review) { keys.push('contractDigest'); }
  if (review) { keys.push('axis', 'policyDigest'); }
  requireInput(exactKeys(assignment, keys) && Number.isSafeInteger(assignment.revision) && assignment.revision >= 0
    && typeof assignment.execution === 'string' && assignment.execution.trim()
    && isSha(assignment.head) && isSha(assignment.tree) && isDigest(assignment.inputDigest)
    && (!(implement || review) || isDigest(assignment.contractDigest))
    && (!review || isDigest(assignment.policyDigest))
    && (evidence.head === null && !review || evidence.head === assignment.head), 'role-assignment', agent);
  checkCheckout(assignment.checkout, agent);
  requireInput(!implement || basename(dirname(assignment.checkout)) === '.worktrees', 'role-checkout', agent);

  validateDispatchTarget(dispatch, agents);
  const { models, tools } = agents[agent];
  requireInput(exactKeys(runtime, ['agent', 'model', 'available', 'checkout'])
    && runtime.agent === agent && runtime.available === true
    && typeof runtime.model === 'string' && runtime.model.trim() && Array.isArray(models)
    && models.some(entry => entry?.model === runtime.model), 'dispatch-target-unavailable', agent);
  requireInput(runtime.checkout === assignment.checkout, 'role-checkout', agent);
  const allowed = implement ? ['read', 'bash', 'apply_patch'] : ['read', 'todo'];
  requireInput(tools?.read === true && tools.task === false && tools.dag === false
    && Object.entries(tools).every(([tool, enabled]) => enabled === false || (enabled === true && allowed.includes(tool)))
    && (!implement || (tools.bash === true && tools.apply_patch === true)), 'role-tools', agent);
  return {
    dispatch, worker, access: implement ? 'local-commit' : 'read-only',
    assignmentDigest: digest({ decision, assignment, agent, model: runtime.model }),
  };
}

// Only attribute the reference. The lead observes the actual worker, Git
// objects and artifact bytes independently; the owning stage judges contents.
export function admitRoleResult(context, result, observed) {
  const { dispatch, assignmentDigest, worker } = resolveRole(context);
  const agent = dispatch.subagent_type;
  const { checkout, head, tree } = context.assignment;
  requireInput(exactKeys(result, ['agent', 'assignmentDigest', 'output'])
    && result.agent === agent && result.assignmentDigest === assignmentDigest, 'role-result', agent);
  const { output } = result;
  if (worker === 'implement') {
    requireInput(exactKeys(output, ['head', 'tree', 'redDigest', 'greenDigest'])
      && isSha(output.head) && output.head !== head && isSha(output.tree) && output.tree !== tree
      && isDigest(output.redDigest) && isDigest(output.greenDigest) && output.redDigest !== output.greenDigest,
    'role-candidate', agent);
  } else {
    const key = worker === 'preflight' ? 'proposalDigest' : worker === 'retro' ? 'reportDigest' : 'envelopeDigest';
    requireInput(exactKeys(output, [key]) && isDigest(output[key]), 'role-artifact', agent);
  }
  const expected = worker === 'implement' ? output : context.assignment;
  requireInput(exactKeys(observed, ['agent', 'assignmentDigest', 'checkout', 'head', 'tree', 'outputDigest'])
    && observed.agent === agent && observed.assignmentDigest === assignmentDigest && observed.checkout === checkout
    && observed.head === expected.head && observed.tree === expected.tree && observed.outputDigest === digest(output),
  'role-evidence', agent);
  return structuredClone(result);
}
