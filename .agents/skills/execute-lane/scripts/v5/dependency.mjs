import { exactKeys, isSha } from './contract.mjs';

/** @import {Dependency} from './contract.mjs' */
/** @import {Context, Prerequisite, PullRequest} from './decision.mjs' */

// The operation ledger designates a PR *after* publication. A branch lookup,
// issue number or an old lane's PR cannot designate the current lane's change.
/** @param {PullRequest | null} pr @param {number} issue @param {Context} context */
export function linked(pr, issue, context) {
  const link = context.links.get(issue);
  return pr === null ? !link : link
    && exactKeys(pr, ['number', 'state', 'head', 'baseRef'], ['mergeSha', 'verify', 'mergeable'])
    && (pr.state === 'MERGED' ? isSha(pr.mergeSha) : pr.mergeSha === undefined)
    && pr.number === link.number && pr.head === link.head && pr.baseRef === context.intake.baseRef;
}

/** @param {Dependency} edge @param {Prerequisite | null} observed @param {Context} context */
export function unmet(edge, observed, context) {
  const { intake, obs } = context;
  const prior = intake.issues.find(entry => entry.issue === edge.issue);
  if (!prior || !observed || !exactKeys(observed, ['repository', 'issue', 'bodyDigest', 'issueState', 'pr'], ['proof'])
    || observed.repository !== intake.repository || observed.bodyDigest !== prior.bodyDigest
    || !['OPEN', 'CLOSED'].includes(observed.issueState)) {
    return 'dependency-observation';
  }
  const { pr, proof } = observed;
  const merged = pr?.state === 'MERGED' && linked(pr, edge.issue, context);
  if (edge.kind === 'after-terminal') {
    return merged || observed.issueState === 'CLOSED' ? null : 'dependency-terminal';
  }
  if (!merged) {
    return 'dependency-merge';
  }
  if (proof?.included !== true || !exactKeys(proof, ['included', 'tip', 'mergeSha', 'effects'])
    || proof.mergeSha !== pr.mergeSha || proof.tip !== obs.baseTip) {
    return 'dependency-inclusion';
  }
  // An ancestor can still have been reverted. Require every named effect on
  // this same tip, not an old success or an unchecked subset.
  const checks = proof.effects;
  if (!Array.isArray(checks) || checks.length !== edge.effects.length
    || !checks.every(check => exactKeys(check, ['id', 'passed']) && check.passed === true)
    || !edge.effects.every(id => checks.some(check => check.id === id))) {
    return 'dependency-effect';
  }
  return null;
}
