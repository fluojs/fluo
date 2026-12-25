import { digest, exactKeys, parseIntake } from '../../execute-lane/scripts/v5/contract.mjs';

/**
 * Prepare immutable input, never an approval or an execution record.
 * @import {Approval, Entry, Plan} from '../../execute-lane/scripts/v5/contract.mjs'
 * @param {Plan} plan @param {Approval[]} approvals
 * @param {{repository: string, baseRef: string, baseSha: string,
 *   issues: {issue: number, state: string, title: string, body: string}[]}} selection
 */
export function createIntake(plan, approvals, selection) {
  if (Object.hasOwn(plan, 'approvals')) {
    throw new TypeError('v5: supply approvals separately');
  }
  const wire = JSON.stringify({ ...plan, approvals });
  const intake = parseIntake(wire, selection.repository);
  /** @param {Entry} entry @param {number} index */
  const matches = (entry, index) => {
    const live = selection.issues[index];
    return exactKeys(live, ['issue', 'state', 'title', 'body']) && live.issue === entry.issue && live.state === 'OPEN'
      && typeof live.title === 'string' && typeof live.body === 'string'
      && digest({ title: live.title, body: live.body }) === entry.bodyDigest;
  };
  if (!exactKeys(selection, ['repository', 'baseRef', 'baseSha', 'issues'])
    || intake.baseSha !== selection.baseSha || intake.baseRef !== selection.baseRef
    || !Array.isArray(selection.issues) || intake.issues.length !== selection.issues.length
    || !intake.issues.every(matches)) {
    throw new TypeError('v5: stale selection');
  }
  return wire;
}
