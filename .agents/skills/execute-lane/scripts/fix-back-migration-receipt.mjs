import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { migrationCommands, migrationEnvironmentRecipe, runtimeProbeArgv } from './migration-receipt-capture.mjs';
import { execFileSync } from 'node:child_process';
import { assertIssueImplementResult } from '../../issue-implement/scripts/contracts.mjs';
import { aggregateReviewerGate } from '../../review-head/scripts/contracts.mjs';

const requireEvidence = (condition, reason) => {
  if (!condition) throw new TypeError(`migration receipt: ${reason}`);
};
const captureId = (id) => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id);
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
const read = (root, reference) => {
  requireEvidence(exactKeys(reference, ['path', 'bytes', 'sha256']) && typeof reference.path === 'string' &&
    /^[a-z0-9.-]+$/u.test(reference.path) && !['.', '..'].includes(reference.path), 'invalid artifact path');
  const path = resolve(root, reference.path);
  const stat = lstatSync(path);
  requireEvidence(realpathSync(path) === path && stat.isFile() && stat.uid === process.geteuid() &&
    (stat.mode & 0o022) === 0, 'not a regular owner-controlled artifact');
  const bytes = readFileSync(path);
  requireEvidence(bytes.length === reference.bytes &&
    createHash('sha256').update(bytes).digest('hex') === reference.sha256, 'artifact bytes changed');
  return bytes;
};

/**
 * Authority must come from the authenticated lead, never from candidate proof.
 * This checks the supplemental execution only; it does not adjudicate review.
 */
export function readMigrationCapture(authority, requestedId) {
  requireEvidence(authority && captureId(requestedId) && authority.capture_id === requestedId &&
    typeof authority.evidence_parent === 'string' && isAbsolute(authority.evidence_parent),
  'missing independently selected capture');
  requireEvidence(authority.receipt?.path === 'receipt.json' && authority.observation?.path === 'observation.json',
    'wrong capture artifact inventory');
  const root = resolve(authority.evidence_parent, requestedId);
  const stat = lstatSync(root);
  requireEvidence(realpathSync(root) === root && stat.isDirectory() && stat.uid === process.geteuid() &&
    (stat.mode & 0o022) === 0, 'invalid capture root');
  const receipt = JSON.parse(read(root, authority.receipt));
  const observation = JSON.parse(read(root, authority.observation));
  const binding = { version: 1, capture_id: requestedId, identity: authority.identity,
    lane_id: authority.lane_id, issue: authority.issue,
    contract_sha256: authority.contract_sha256, producer: authority.producer,
    image_id: authority.image_id, image_key: authority.image_key, candidate_image_id: authority.candidate_image_id,
    receipt: authority.receipt };
  requireEvidence(isDeepStrictEqual(observation, binding), 'lead observation mismatch');
  requireEvidence(exactKeys(receipt, ['version', 'kind', 'complete', 'capture_id', 'fixture', 'lane_id', 'issue',
    'producer', 'identity', 'contract_sha256', 'image_id', 'image_key', 'candidate_image_id', 'actual', 'probes', 'commands']) &&
    receipt.version === 1 && receipt.kind === 'migration-receipt-rerun' &&
    receipt.complete === true && receipt.fixture === false && receipt.capture_id === requestedId,
  'incomplete, fixture or mismatched capture');
  for (const name of ['identity', 'lane_id', 'issue', 'contract_sha256', 'producer', 'image_id', 'image_key', 'candidate_image_id']) {
    requireEvidence(isDeepStrictEqual(receipt[name], binding[name]), `mismatched ${name}`);
  }
  const { lock, key } = migrationEnvironmentRecipe();
  requireEvidence(exactKeys(receipt.producer, ['path', 'sha256', 'head']) && isAbsolute(receipt.producer.path) &&
    /^[a-f0-9]{64}$/u.test(receipt.producer.sha256) && /^[a-f0-9]{40}$/u.test(receipt.producer.head),
  'missing approved producer identity');
  requireEvidence(exactKeys(receipt.actual, ['executable', 'version', 'platform', 'arch', 'PATH', 'CI', 'NODE_OPTIONS', 'npm', 'pnpm']) &&
    receipt.actual.platform === 'linux' && receipt.actual.arch === 'arm64' &&
    receipt.image_key === key && /^sha256:[a-f0-9]{64}$/u.test(receipt.image_id) &&
    receipt.actual.version === `v${lock.node.primary.version}` &&
    receipt.actual.executable === `/opt/node/${receipt.actual.version.slice(1)}/bin/node` &&
    receipt.actual.PATH?.startsWith(`/opt/node/${receipt.actual.version.slice(1)}/bin:/opt/pnpm/bin:`) &&
    receipt.actual.pnpm === lock.pnpm.version && /^\d+\.\d+\.\d+$/u.test(receipt.actual.npm) &&
    receipt.actual.CI === '1' && receipt.actual.NODE_OPTIONS === null,
    'unexpected execution environment');
  const commands = migrationCommands(binding.identity.base, binding.identity.head);
  requireEvidence(Array.isArray(receipt.commands) && receipt.commands.length === commands.length &&
    Array.isArray(receipt.probes) && receipt.probes.length === 5, 'incomplete command inventory');
  for (const [index, entry] of receipt.commands.entries()) {
    requireEvidence(entry.command === commands[index].command &&
      isDeepStrictEqual(entry.argv, commands[index].argv), 'substituted command');
  }
  const containers = new Set();
  const streams = new Set();
  for (const entry of [...receipt.probes, ...receipt.commands]) {
    requireEvidence(exactKeys(entry, ['argv', 'cwd', 'exit_code', 'signal', 'duration_ms', 'container_id', 'image_id',
      'started_at', 'finished_at', 'stdout', 'stderr', ...(receipt.commands.includes(entry) ? ['command'] : [])]) &&
      entry.cwd === '/workspace/source' && entry.exit_code === 0 &&
      entry.signal === null && Number.isFinite(entry.duration_ms) && entry.duration_ms >= 0 &&
      /^sha256:[a-f0-9]{64}$/u.test(receipt.candidate_image_id) && entry.image_id === receipt.candidate_image_id &&
      /^[a-f0-9]{64}$/u.test(entry.container_id) && !containers.has(entry.container_id) &&
      Number.isFinite(Date.parse(entry.started_at)) && Number.isFinite(Date.parse(entry.finished_at)) &&
      Date.parse(entry.started_at) <= Date.parse(entry.finished_at),
    'unsuccessful or incomplete command');
    containers.add(entry.container_id);
    for (const reference of [entry.stdout, entry.stderr]) {
      requireEvidence(!streams.has(reference?.path), 'duplicate raw stream');
      read(root, reference);
      streams.add(reference.path);
    }
  }
  const expectedProbe = ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}'];
  for (const index of [0, 3]) {
    const probe = receipt.probes[index];
    same(probe.argv, expectedProbe, 'substituted identity probe');
    requireEvidence(read(root, probe.stdout).toString().trim() ===
      `${receipt.identity.head}\n${receipt.identity.tree}`, 'captured tree observation mismatch');
  }
  for (const index of [1, 4]) {
    const probe = receipt.probes[index];
    same(probe.argv, ['git', 'status', '--porcelain=v1', '--untracked-files=all'], 'substituted source status probe');
    requireEvidence(read(root, probe.stdout).length === 0, 'captured source was dirty');
  }
  same(JSON.parse(read(root, receipt.probes[2].stdout)), receipt.actual, 'runtime observation mismatch');
  same(receipt.probes[2].argv, runtimeProbeArgv, 'substituted runtime probe');
  return receipt;
}

const json = (path) => {
  requireEvidence(isAbsolute(path) && realpathSync(path) === path && lstatSync(path).isFile(),
    'missing canonical lead record');
  return JSON.parse(readFileSync(path));
};
const same = (left, right, reason) => requireEvidence(isDeepStrictEqual(left, right), reason);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const parseMigrationReturn = response => JSON.parse(response.match(/```json\s*([\s\S]*?)```/u)?.[1] ?? response);
export const native = (record, agent, parent, root, parseReturn = parseMigrationReturn) => {
  const task = json(record.task);
  requireEvidence(/^st_[a-f0-9]+$/u.test(task.task_id) &&
    record.task === resolve(root, 'tasks', `${task.task_id}.json`) &&
    typeof record.session === 'string' && realpathSync(record.session) === record.session &&
    record.session === resolve(root, 'children', task.task_id, 'sessions', task.task_id, basename(record.session)) &&
    basename(record.session).endsWith(`_${task.child_session_id}.jsonl`), 'native record location mismatch');
  const events = readFileSync(record.session, 'utf8').trimEnd().split('\n').map(JSON.parse);
  const header = events[0];
  requireEvidence(task.status === 'completed' && task.agent_type === agent &&
    task.parent_session_id === parent && header.type === 'session' &&
    header.id === task.child_session_id && header.spawnedBy?.taskId === task.task_id &&
    header.spawnedBy?.parentSessionId === parent && typeof task.root_session_id === 'string' &&
    header.spawnedBy?.rootSessionId === task.root_session_id, 'native task/session identity mismatch');
  const response = task.final_response;
  requireEvidence(typeof response === 'string', 'missing native return');
  const finalText = events.flatMap(({ message }) => message?.role === 'assistant'
    ? message.content.filter(({ type }) => type === 'text').map(({ text }) => text) : []).at(-1);
  requireEvidence(finalText === response, 'native return unavailable');
  return { task, events, result: parseReturn(response) };
};

export const nativePages = (events, grant, manifest, reference) => {
  const calls = new Set();
  let pending = null;
  let delivered = 0;
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content ?? []) {
        if (item.type === 'toolCall' && item.name === 'mcp_fluo_review_read_page' &&
          item.arguments?.grant === grant) {
          requireEvidence(typeof item.id === 'string' && item.id.length > 0 &&
            pending === null && delivered <= manifest.units.length && !calls.has(item.id) &&
            item.arguments.index === (delivered === 0 ? null : delivered - 1), 'native review page order');
          calls.add(item.id);
          pending = { id: item.id, index: item.arguments.index };
        }
      }
    } else if (message?.role === 'toolResult' && calls.has(message.toolCallId)) {
      requireEvidence(pending?.id === message.toolCallId && !message.isError, 'native review page order or incomplete delivery');
      const index = pending.index;
      const expected = index === null ? reference : manifest.units[index]?.reference;
      const text = message.content?.[0]?.text;
      requireEvidence(expected && typeof text === 'string' && Buffer.byteLength(text) === expected.bytes &&
        hash(text) === expected.sha256, 'native review page mismatch');
      pending = null;
      delivered++;
    }
  }
  requireEvidence(pending === null && delivered === manifest.units.length + 1, 'incomplete native review delivery');
};

const blockerInventory = (blockers) => blockers.map(({ reviewer, signature, evidence, fix_back_eligible, status }) =>
  JSON.stringify([reviewer, signature, evidence, fix_back_eligible, status])).sort();

/** The lead chooses the authority file independently of the submitted review input. */
export function authenticateMigrationFixBack(input, request, { readReviewTransfer, readPreparationArtifact,
  prepareImplementResult, authorityPath }) {
  requireEvidence(request && Object.keys(request).length === 1 && captureId(request.capture_id),
    'invalid capture request');
  requireEvidence(typeof authorityPath === 'string' && isAbsolute(authorityPath), 'lead authority unavailable');
  const authority = json(authorityPath);
  requireEvidence(lstatSync(authorityPath).uid === process.geteuid() && (lstatSync(authorityPath).mode & 0o022) === 0,
    'lead authority is not owner-controlled');
  requireEvidence(isAbsolute(authority.native_root) && realpathSync(authority.native_root) === authority.native_root,
    'native authority root unavailable');
  const receipt = readMigrationCapture(authority.capture, request.capture_id);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', input.root, ...args], { env,
    maxBuffer: 64 * 1024 * 1024 });
  const text = (...args) => git(...args).toString().trim();
  const previous = input.implementation.previous_head_sha;
  const head = input.head_sha;
  requireEvidence(input.implementation.mode === 'fix-back' && receipt.identity.head === head &&
    receipt.issue === input.issue && receipt.lane_id === authority.lane_id &&
    receipt.identity.tree === text('rev-parse', `${head}^{tree}`) &&
    receipt.identity.base === input.contract.base_sha && receipt.contract_sha256 === input.contract.sha256 &&
    receipt.identity.repository === realpathSync(resolve(input.root, text('rev-parse', '--git-common-dir'))),
  'stale capture identity');
  for (const path of [authorityPath, authority.native_root, authority.capture.evidence_parent]) {
    requireEvidence(path !== receipt.identity.checkout && !path.startsWith(`${receipt.identity.checkout}/`),
      'authority inside candidate checkout');
  }
  const original = authority.original;
  const prepared = json(original.prepared);
  const prior = readReviewTransfer(prepared.artifact_root, prepared.transfer);
  const common = prior.common;
  requireEvidence(common.issue === input.issue && common.head_sha === previous &&
    common.tree_sha === text('rev-parse', `${previous}^{tree}`), 'wrong original review head');
  same(common.contract, input.contract, 'original contract mismatch');
  same(common.policy, input.policy, 'original policy mismatch');
  const priorPlan = JSON.parse(readPreparationArtifact(prepared.artifact_root, common.observation, 'original canonical observation'));
  requireEvidence(priorPlan.issue === input.issue && priorPlan.decision?.action === 'review' &&
    priorPlan.obs?.headSha === previous && priorPlan.obs?.baseSha === input.contract.base_sha,
  'original canonical observation mismatch');
  same(priorPlan.obs.preflight, common.contract, 'original canonical contract mismatch');
  same(priorPlan.obs.preflightPolicy, common.policy, 'original canonical policy mismatch');
  same(priorPlan.obs.changedFiles, common.changed_paths, 'original canonical authored inventory mismatch');
  requireEvidence(text('merge-base', common.base_head_sha, previous) === common.authored_merge_base_sha,
    'original authored merge-base mismatch');
  same(git('diff', '--name-only', '--no-renames', '-z', common.authored_merge_base_sha, previous)
    .toString().split('\0').filter(Boolean), common.changed_paths, 'original authored inventory changed');
  requireEvidence(git('diff', '--binary', '--full-index', '--no-renames', common.authored_merge_base_sha, previous)
    .equals(readPreparationArtifact(prepared.artifact_root, common.diff, 'original authored diff')),
  'original authored diff changed');
  for (const check of common.readable_index.commands) {
    for (const key of ['receipt', 'stdout', 'stderr']) {
      readPreparationArtifact(prepared.artifact_root, check[key], `historical delivery ${key}`);
    }
  }
  same(input.required_checks, common.required_checks, 'original check inventory changed');
  for (const entry of input.contract.validation_requirements ?? []) {
    if (entry.kind === 'local') requireEvidence(input.required_checks.includes(entry.command), 'missing required check');
  }
  same(authority.current.evidence, input.evidence, 'current host receipt inventory differs from lead observation');
  same(authority.current.artifact_root, input.artifact_root, 'current host artifact root differs from lead observation');
  same(authority.current.observation, input.observation, 'current canonical observation changed');
  requireEvidence(authority.current.accepted_contract === realpathSync(input.accepted_contract_path),
    'authoritative contract path changed');
  same(json(authority.current.accepted_contract), input.contract, 'authoritative contract changed');
  const grant = hash(readFileSync(original.prepared));
  const manifest = JSON.parse(readFileSync(resolve(prepared.artifact_root, prepared.transfer.manifest.path)));
  const aggregate = json(original.aggregate);
  const gate = aggregateReviewerGate(aggregate, common.policy);
  requireEvidence(gate.verdict === 'block', 'original canonical BLOCK unavailable');
  same(aggregate.active_axes.slice().sort(), common.policy.active_axes.slice().sort(), 'original axes mismatch');
  requireEvidence(aggregate.head_sha === previous && aggregate.preflight_sha256 === common.policy.sha256 &&
    original.reviewers.length === prior.reviewers.length && aggregate.reviews.length === prior.reviewers.length,
  'original aggregate mismatch');
  const reviews = prior.reviewers.map(({ reviewer, dispatch }, index) => {
    const record = native(original.reviewers[index], dispatch.subagent_type, authority.parent_session_id, authority.native_root);
    nativePages(record.events, grant, manifest, prepared.transfer.manifest);
    requireEvidence(record.result.reviewer === reviewer && record.result.agent === dispatch.subagent_type &&
      record.result.reviewed_head_sha === previous && record.result.preflight_sha256 === common.policy.sha256,
    'native reviewer binding mismatch');
    same(record.result, aggregate.reviews.find((entry) => entry.reviewer === reviewer), 'review aggregate differs from native return');
    return record.result;
  });
  const blockers = reviews.filter(({ verdict_signal }) => verdict_signal === 'BLOCK').flatMap(({ blockers }) => blockers);
  requireEvidence(blockers.length > 0, 'original BLOCK unavailable');
  const assignment = json(authority.fix_back.assignment);
  const actual = native(authority.fix_back.native, 'fluo-issue-implementer', authority.parent_session_id, authority.native_root);
  const admission = json(authority.fix_back.admission);
  const wrapper = json(authority.fix_back.wrapper);
  requireEvidence(admission.status === 'accepted' && admission.kind === 'implement-result' &&
    assignment.status === 'prepared' && assignment.kind === 'implement-input', 'official admission unavailable');
  same(assignment.input, wrapper.input, 'fix-back assignment mismatch');
  same(assignment.contract, input.contract, 'fix-back contract mismatch');
  same(wrapper.contract, input.contract, 'fix-back admission contract mismatch');
  same(actual.result, wrapper.result, 'fix-back native result mismatch');
  same(actual.result, admission.result, 'fix-back admission result mismatch');
  assertIssueImplementResult(assignment.input, actual.result);
  same(prepareImplementResult(wrapper), admission, 'official implement-result observation changed');
  requireEvidence(assignment.input.issue_number === input.issue && assignment.input.starting_head_sha === previous &&
    assignment.input.lane_id === authority.lane_id && actual.result.head_sha === head, 'cross-lane fix-back result');
  const assignmentLines = readFileSync(authority.fix_back.assignment, 'utf8').trimEnd().split('\n');
  const reads = new Map();
  const observedLines = new Map();
  for (const { message } of actual.events) {
    if (message?.role === 'assistant') {
      for (const item of message.content ?? []) {
        if (item.type === 'toolCall' && item.name === 'read' && item.arguments?.path === authority.fix_back.assignment) {
          reads.set(item.id, item.arguments.offset ?? 1);
        }
      }
    } else if (message?.role === 'toolResult' && reads.has(message.toolCallId) && !message.isError) {
      const start = reads.get(message.toolCallId) - 1;
      const lines = message.content[0].text.trimEnd().split('\n');
      for (const [index, line] of lines.entries()) {
        requireEvidence(line === assignmentLines[start + index], 'native assignment read differs');
        observedLines.set(start + index, line);
      }
    }
  }
  requireEvidence(observedLines.size === assignmentLines.length, 'native assignment read incomplete');
  const checkout = realpathSync(resolve(input.root, assignment.input.worktree));
  const worktreeGit = (...args) => execFileSync('git', ['--no-replace-objects', '-C', checkout, ...args],
    { encoding: 'utf8', env }).trim();
  requireEvidence(checkout === receipt.identity.checkout &&
    worktreeGit('rev-parse', 'HEAD', 'HEAD^{tree}') === `${head}\n${receipt.identity.tree}` &&
    worktreeGit('branch', '--show-current') === assignment.input.branch &&
    worktreeGit('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') === '' &&
    worktreeGit('ls-files', '-v', '-z').split('\0').filter(Boolean).every((entry) => entry.startsWith('H ')),
  'active or stale implementation worktree');
  same(blockerInventory(assignment.input.blockers), blockerInventory(blockers), 'original blockers differ from assignment');
  same(blockerInventory(gate.blockers), blockerInventory(blockers), 'original canonical blockers differ from native returns');
  const pair = authority.approved_pair;
  requireEvidence(Array.isArray(pair) && pair.length === 2 && pair.every((path) =>
    /^docs\/(?:[a-z0-9-]+\/)*[a-z0-9-]+(?:\.ko)?\.md$/u.test(path) &&
    /(?:^|[/.-])migration(?:[.-]|$)/u.test(path) &&
    !/(?:^|[/.-])(?:contracts|governance|policy|generated|examples|release|ci|test)(?:[/.-]|$)/u.test(path)) &&
    pair[1] === pair[0].replace(/\.md$/u, '.ko.md') && pair.every((path) => input.changed_paths.includes(path)),
  'missing approved locale pair');
  const delta = git('diff', '--no-renames', '--name-status', '-z', previous, head).toString().split('\0').filter(Boolean);
  same(delta, pair.slice().sort().flatMap((path) => ['M', path]), 'unrelated correction delta');
  const claims = authority.claims;
  requireEvidence(claims?.delivery?.head_sha === previous &&
    Array.isArray(claims.preserved) && claims.preserved.length > 0 && claims.rerun_scope,
  'missing approved historical claim inventory');
  for (const [index, path] of pair.entries()) {
    const before = text('ls-tree', previous, '--', path);
    const after = text('ls-tree', head, '--', path);
    requireEvidence(/^100644 blob [0-9a-f]{40}\t/u.test(before) && /^100644 blob [0-9a-f]{40}\t/u.test(after),
      'locale receipt must remain a regular committed file');
    const oldBytes = git('cat-file', 'blob', `${previous}:${path}`);
    const newBytes = git('cat-file', 'blob', `${head}:${path}`);
    const locale = index === 0 ? 'en' : 'ko';
    const oldText = oldBytes.toString('utf8');
    const newText = newBytes.toString('utf8');
    requireEvidence(Buffer.from(oldText).equals(oldBytes) && Buffer.from(newText).equals(newBytes),
      'locale receipt must be complete UTF-8');
    const includes = (text, snippet) => typeof snippet === 'string' && snippet.trim().length > 0 && text.includes(snippet);
    requireEvidence(claims.preserved.every((entry) => includes(oldText, entry[locale]) && includes(newText, entry[locale])) &&
      includes(newText, claims.delivery[locale]) && claims.delivery[locale].includes(previous) &&
      includes(newText, claims.rerun_scope[locale]), 'locale historical claims differ from approved evidence');
  }
  const diff = git('diff', '--binary', '--full-index', '--no-renames', previous, head);
  requireEvidence(hash(diff) === authority.approved_delta_sha256, 'unapproved historical correction');
  same(actual.result.changed_files.slice().sort(), pair.slice().sort(), 'implementation result paths mismatch');
  requireEvidence(Array.isArray(authority.unavailable) && authority.unavailable.length > 0 && authority.unavailable.every((entry) =>
    typeof entry === 'string' && entry.trim()), 'unavailable historical evidence inventory missing');
  return { kind: 'migration-receipt', capture: { artifact_root: resolve(authority.capture.evidence_parent, request.capture_id),
    reference: authority.capture.receipt, observation: authority.capture.observation, receipt },
    original_delivery: { ...prepared.transfer.binding, artifact_root: prepared.artifact_root,
      transfer: prepared.transfer }, original_execution_provenance: 'unavailable',
    original_execution_environment: 'unavailable', original_reviews: reviews,
    original_delivery_checks: common.readable_index.commands,
    unavailable: authority.unavailable, claims, correction_sha256: authority.approved_delta_sha256 };
}
