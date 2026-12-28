import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { isRecord, schemaFailure } from './schema-validator.mjs';

export const contractNames = ['search-artifact', 'ledger', 'blocker'];

const schemas = new Map(
  contractNames.map((name) => [
    name,
    JSON.parse(readFileSync(resolve(import.meta.dirname, `${name}.schema.json`), 'utf8')),
  ]),
);

export class WorkflowContractError extends TypeError {
  constructor(contractPath, reason) {
    super(`${contractPath}: ${reason}`);
    this.name = 'WorkflowContractError';
    this.contractPath = contractPath;
    this.reason = reason;
  }
}

const fail = (path, reason) => {
  throw new WorkflowContractError(path, reason);
};

export const isRepositoryFile = (path) =>
  typeof path === 'string' && /^(?:\.[A-Za-z][A-Za-z0-9_-]*|[A-Za-z0-9][A-Za-z0-9_.-]*)(?:\/[A-Za-z0-9_.-]+)*$/u.test(path) &&
  path.split('/').every((part) => part !== '.' && part !== '..' && !part.endsWith('.lock'));

export const generatedHintDigest = (hint) =>
  createHash('sha256').update(JSON.stringify(
    { surface: hint.surface, issues: hint.issues, ...hint.generated, sha256: undefined },
    (_key, value) => isRecord(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value,
  )).digest('hex');

/** Hints bind planning evidence, never dependency or merge authority. */
export const assertPredictedConflicts = (hints, members) => {
  if (hints === undefined) return;
  const exact = (record, required, optional = []) =>
    isRecord(record) && required.every((key) => Object.hasOwn(record, key)) &&
    Object.keys(record).every((key) => required.includes(key) || optional.includes(key));
  const issueArray = (issues) => Array.isArray(issues) &&
    issues.length >= 2 && new Set(issues).size === issues.length &&
    issues.every((issue) => Number.isSafeInteger(issue) && members.includes(issue));
  const reject = () => fail('predicted_conflicts', 'invalid or substituted conflict hint evidence');
  if (!Array.isArray(hints)) reject();
  const surfaces = new Set();
  for (const hint of hints) {
    if (!exact(hint, ['surface', 'issues'], ['note', 'generated']) ||
      !isRepositoryFile(hint.surface) || !issueArray(hint.issues) ||
      (Object.hasOwn(hint, 'note') && (typeof hint.note !== 'string' || !hint.note.trim())) ||
      surfaces.has(hint.surface)) reject();
    surfaces.add(hint.surface);
    if (!Object.hasOwn(hint, 'generated')) continue;
    const evidence = hint.generated;
    if (!exact(evidence, ['command', 'inputs', 'issue_evidence', 'sha256']) ||
      typeof evidence.command !== 'string' || !evidence.command.trim() ||
      !Array.isArray(evidence.inputs) || evidence.inputs.length === 0 ||
      evidence.inputs.some((input) => !exact(input, ['path', 'sha256']) ||
        !isRepositoryFile(input.path) || input.path === hint.surface ||
        !/^[a-f0-9]{64}$/u.test(input.sha256 ?? '')) ||
      new Set(evidence.inputs.map((input) => input.path)).size !== evidence.inputs.length ||
      !Array.isArray(evidence.issue_evidence) || evidence.issue_evidence.length !== hint.issues.length ||
      evidence.issue_evidence.some((item, index) => !exact(item, ['issue', 'issue_digest', 'paths']) ||
        item.issue !== hint.issues[index] || typeof item.issue_digest !== 'string' || !/^[a-f0-9]{64}$/u.test(item.issue_digest) ||
        !Array.isArray(item.paths) || item.paths.length === 0 ||
        new Set(item.paths).size !== item.paths.length ||
        item.paths.some((path) => !evidence.inputs.some((input) => input.path === path) && path !== hint.surface)) ||
      evidence.sha256 !== generatedHintDigest(hint)) reject();
  }
};

export const searchArtifactDigest = (artifact) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        version: artifact.version,
        artifact_id: artifact.artifact_id,
        search_run_id: artifact.search_run_id,
        repository: artifact.repository,
        selected_issues: artifact.selected_issues,
        issue_digests: artifact.issue_digests,
      }),
    )
    .digest('hex');

export const assertDependencyReasons = (reasons, graph) => {
  const reject = () => fail('dependency_reasons', 'reasons must cover every graph edge exactly once with nonblank evidence');
  if (!Array.isArray(reasons) || !isRecord(graph)) reject();
  const edges = new Set(Object.entries(graph).flatMap(([issue, dependencies]) => {
    if (!Array.isArray(dependencies)) reject();
    return dependencies.map((dependency) => `${issue}:${dependency}`);
  }));
  const covered = new Set();
  for (const entry of reasons) {
    if (!isRecord(entry) || Object.keys(entry).length !== 3 ||
      !['issue', 'depends_on', 'reason'].every((key) => Object.hasOwn(entry, key)) ||
      !Number.isSafeInteger(entry.issue) || entry.issue <= 0 ||
      !Number.isSafeInteger(entry.depends_on) || entry.depends_on <= 0 ||
      typeof entry.reason !== 'string' || !entry.reason.trim()) reject();
    const edge = `${entry.issue}:${entry.depends_on}`;
    if (!edges.has(edge) || covered.has(edge) ||
      !graph[String(entry.issue)]?.includes(entry.depends_on)) reject();
    covered.add(edge);
  }
  if (covered.size !== edges.size) reject();
};

const assertSafeBranch = (branch) => {
  const safe =
    branch !== 'HEAD' &&
    !branch.startsWith('refs/') &&
    !branch.includes('..') &&
    !branch.includes('@{') &&
    branch.split('/').every(
      (part) =>
        /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(part) &&
        !part.endsWith('.') &&
        !part.endsWith('.lock'),
    );
  if (!safe) {
    fail('ledger.branch', 'branch must be a safe canonical branch');
  }
};

const assertLaneLedgerSemantics = (value) => {
  assertPredictedConflicts(value.predicted_conflicts, value.confirmed_issues);
  assertDependencyReasons(value.dependency_reasons, value.dependency_graph);
  if (value.run_id !== value.lane_id) {
    fail('ledger', 'run_id and lane_id must match');
  }
  if (value.source.artifact_id !== `search:${value.source.search_run_id}` ||
    value.source.search_ledger !== `.omo/search-issue/artifacts/${value.source.search_run_id}.json`) {
    fail('ledger.source', 'source identity and artifact path must match');
  }
  const queuedIssues = value.lanes.flatMap((lane) => lane.queue);
  if (
    queuedIssues.length !== value.confirmed_issues.length ||
    new Set(queuedIssues).size !== queuedIssues.length ||
    !value.confirmed_issues.every((issue) => queuedIssues.includes(issue))
  ) {
    fail(
      'ledger.lanes',
      'lane queues must partition confirmed_issues exactly once',
    );
  }
};

const assertSemanticContract = (name, value) => {
  switch (name) {
    case 'search-artifact':
      if (value.artifact_id !== `search:${value.search_run_id}`) {
        fail(name, 'artifact_id must be canonically derived from search_run_id');
      }
      if (value.issue_digests && value.issue_digests.length !== value.selected_issues.length) {
        fail(name, 'issue_digests must correspond one-to-one with selected_issues');
      }
      if (value.sha256 !== searchArtifactDigest(value)) {
        fail(name, 'sha256 must match the canonical artifact content');
      }
      return;
    case 'ledger':
      assertSafeBranch(value.base_branch);
      assertLaneLedgerSemantics(value);
      return;
    case 'blocker':
      return;
    default:
      fail(name, 'unknown contract');
  }
};

export const assertContract = (name, value) => {
  const schema = schemas.get(name);
  if (schema === undefined) {
    fail(name, 'unknown contract');
  }
  const failure = schemaFailure(schema, value, name);
  if (failure !== null) {
    fail(name, failure);
  }
  assertSemanticContract(name, value);
};

export const assertLaneSourceBinding = (lane, artifact) => {
  assertContract('ledger', lane);
  assertContract('search-artifact', artifact);
  if (lane.source.artifact_id !== artifact.artifact_id || lane.source.sha256 !== artifact.sha256) {
    fail('ledger.source', 'source binding must match artifact_id and sha256');
  }
};
