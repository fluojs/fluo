import { createHash } from 'node:crypto';

/**
 * @typedef {{issue: number, reason: string, kind?: 'requires-change', effects: string[]} |
 *   {issue: number, reason: string, kind: 'after-terminal'}} Dependency
 * @typedef {{issue: number, bodyDigest: string, scope: string[], dependencies: Dependency[]}} Entry
 * @typedef {{version: number, lane: string, repository: string, baseRef: string, baseSha: string,
 *   retryBudget: number, issues: Entry[]}} Plan
 * @typedef {{id: string, issue: number, action: string}} Grant
 * @typedef {Grant & {approved: boolean, binding: string}} Approval
 * @typedef {Plan & {approvals: Approval[], intakeDigest: string}} Intake
 * @typedef {{scope: string[], nonScope: string[], acceptance: string[], checks: string[]}} Terms
 */

/** @param {string} text */
const sha256 = text => createHash('sha256').update(text).digest('hex');
/** @param {unknown} sha */
export const isSha = sha => typeof sha === 'string' && /^[a-f0-9]{40}$/u.test(sha) && sha !== '0'.repeat(40);
/** @param {unknown} hash */
export const isDigest = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash);
/** @param {number} number */
const isNumber = number => Number.isSafeInteger(number) && number > 0;
/** @param {unknown} label */
const isLabel = label => typeof label === 'string' && label.trim().length > 0;
/** @param {string} id */
const isId = id => isLabel(id) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(id)
  && !id.includes('..') && !id.endsWith('.') && !id.endsWith('.lock');

/** @param {unknown} condition @param {string} field @returns {asserts condition} */
function requireValid(condition, field) {
  if (!condition) {
    throw new TypeError(`v5: invalid ${field}`);
  }
}

/** @param {unknown} record @param {string[]} required @param {string[]} [optional] */
export function exactKeys(record, required, optional = []) {
  return record !== null && typeof record === 'object' && !Array.isArray(record)
    && required.every(key => Object.hasOwn(record, key))
    && Object.keys(record).every(key => required.includes(key) || optional.includes(key));
}

/** @param {string[]} items @param {(item: string) => boolean} accepts */
function uniqueList(items, accepts, minimum = 1) {
  return Array.isArray(items) && items.length >= minimum && new Set(items).size === items.length
    && items.every(accepts);
}

/** @param {string} path */
const isPath = path => isLabel(path) && !/[\p{Cc}\\*?]/u.test(path)
  && path.replace(/\/$/u, '').split('/').every(part => part && !['.', '..', '.git'].includes(part));
/** @param {string[]} scope @param {string} path */
const covers = (scope, path) => scope.some(p => p.endsWith('/') ? path.startsWith(p) : path === p);

/** @param {{scope: string[], nonScope?: string[]}} terms @param {string} path */
export function inScope({ scope, nonScope = [] }, path) {
  return isPath(path) && !path.endsWith('/') && covers(scope, path) && !covers(nonScope, path);
}

/** @param {unknown} input */
export function canonical(input) {
  return JSON.stringify(input, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
}

/** @param {unknown} input */
export const digest = input => sha256(canonical(input));

/** @param {string} planDigest @param {Grant} grant */
function bindingFor(planDigest, { id, issue, action }) {
  return digest({ planDigest, id, issue, action });
}

/**
 * A binding prevents substitution, not forgery. Only the lead can attest an approval.
 * @param {Plan} plan @param {Grant} grant
 */
export function approvalBinding(plan, grant) {
  return bindingFor(digest(plan), grant);
}

/** @param {Plan} plan @param {Approval[]} approvals */
function validateApprovals(plan, approvals) {
  requireValid(Array.isArray(approvals), 'approvals');
  const members = new Set(plan.issues.map(entry => entry.issue));
  const ids = new Set();
  const granted = new Set();
  const planDigest = digest(plan);
  for (const receipt of approvals) {
    requireValid(exactKeys(receipt, ['id', 'issue', 'action', 'approved', 'binding']), 'approval keys');
    const { id, issue, action, approved, binding } = receipt;
    requireValid(isId(id) && members.has(issue) && approved === true
      && ['admit', 'work', 'publish', 'merge', 'cleanup'].includes(action), 'approval');
    const grant = `${issue}:${action}`;
    requireValid(!ids.has(id) && !granted.has(grant), 'duplicate approval');
    requireValid(binding === bindingFor(planDigest, receipt), 'approval binding');
    ids.add(id);
    granted.add(grant);
  }
  requireValid(plan.issues.every(({ issue }) => granted.has(`${issue}:admit`)), 'membership');
}

/** @param {Dependency} edge */
function validateDependency(edge) {
  switch (edge?.kind) {
    case undefined:
    case 'requires-change':
      requireValid(exactKeys(edge, ['issue', 'reason', 'effects'], ['kind']), 'dependency keys');
      requireValid(uniqueList(edge.effects, isId), 'dependency effects');
      break;
    case 'after-terminal':
      requireValid(exactKeys(edge, ['issue', 'reason', 'kind']), 'dependency keys');
      break;
    default:
      throw new TypeError('v5: unknown dependency kind');
  }
  requireValid(isLabel(edge.reason), 'dependency reason');
}

/** @param {Entry[]} issues */
function validateGraph(issues) {
  requireValid(Array.isArray(issues) && issues.length > 0, 'issues');
  const dependents = new Map();
  const pending = new Map();
  for (const entry of issues) {
    requireValid(exactKeys(entry, ['issue', 'bodyDigest', 'scope', 'dependencies']), 'issue keys');
    requireValid(isNumber(entry.issue), 'issue number');
    requireValid(!dependents.has(entry.issue), 'duplicate issue');
    requireValid(isDigest(entry.bodyDigest), 'body digest');
    requireValid(uniqueList(entry.scope, isPath), 'issue scope');
    requireValid(Array.isArray(entry.dependencies), 'dependencies');
    dependents.set(entry.issue, new Set());
    pending.set(entry.issue, entry.dependencies.length);
  }
  for (const { issue, dependencies } of issues) {
    for (const edge of dependencies) {
      validateDependency(edge);
      const successors = dependents.get(edge.issue);
      requireValid(successors, 'dependency outside selection');
      requireValid(!successors.has(issue), 'duplicate dependency');
      successors.add(issue);
    }
  }
  // Drain a copy of the in-degrees, preserving approved order and avoiding recursion.
  const ready = [...pending.keys()].filter(issue => pending.get(issue) === 0);
  for (const issue of ready) {
    for (const next of dependents.get(issue)) {
      pending.set(next, pending.get(next) - 1);
      if (pending.get(next) === 0) {
        ready.push(next);
      }
    }
  }
  requireValid(ready.length === issues.length, 'dependency cycle');
}

/**
 * Keep the exact wire digest separate from the canonical approval target.
 * @param {string} text @param {string} repository @returns {Readonly<Intake>}
 */
export function parseIntake(text, repository) {
  requireValid(typeof text === 'string', 'intake text');
  let fields = 0;
  /** @type {Plan & {approvals: Approval[]}} */
  const intake = JSON.parse(text, (_, item) => {
    if (item && typeof item === 'object') {
      if (!Array.isArray(item)) {
        fields += Object.keys(item).length;
      }
      Object.freeze(item);
    }
    return item;
  });
  // JSON.parse collapses duplicate names (including escape-equivalent names).
  // Each colon outside a JSON string must correspond to one surviving field.
  const separators = text.match(/"(?:[^"\\]|\\.)*"|:/gu)?.filter(token => token === ':');
  requireValid(fields === (separators?.length ?? 0), 'duplicate key');
  requireValid(intake?.version === 5, 'version');
  requireValid(exactKeys(intake, [
    'version', 'lane', 'repository', 'baseRef', 'baseSha', 'retryBudget', 'issues', 'approvals',
  ]), 'intake keys');
  const { approvals, ...plan } = intake;
  requireValid(isId(plan.lane), 'lane');
  requireValid(isLabel(repository) && repository === plan.repository && repository.split('/').length === 2
    && repository.split('/').every(isId), 'repository');
  requireValid(isSha(plan.baseSha) && isLabel(plan.baseRef) && plan.baseRef.split('/').every(isId), 'base');
  requireValid(Number.isSafeInteger(plan.retryBudget) && plan.retryBudget >= 0, 'retry budget');
  validateGraph(plan.issues);
  validateApprovals(plan, approvals);
  return Object.freeze({ ...intake, intakeDigest: sha256(text) });
}

/** @param {Intake} intake @param {number} issue @param {Terms} terms */
export function createContract(intake, issue, terms) {
  const entry = intake.issues.find(member => member.issue === issue);
  requireValid(entry, 'membership');
  requireValid(exactKeys(terms, ['scope', 'nonScope', 'acceptance', 'checks']), 'contract keys');
  requireValid(uniqueList(terms.scope, isPath) && uniqueList(terms.nonScope, isPath, 0)
    && terms.scope.every(path => covers(entry.scope, path) && !covers(terms.nonScope, path)), 'contract scope');
  requireValid(uniqueList(terms.acceptance, isLabel), 'contract acceptance');
  requireValid(uniqueList(terms.checks, isId), 'contract checks');
  const binding = { issue, intakeDigest: intake.intakeDigest, ...structuredClone(terms) };
  return { ...binding, digest: digest(binding) };
}
