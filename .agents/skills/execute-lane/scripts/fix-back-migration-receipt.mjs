import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { migrationCommands, migrationEnvironmentRecipe, runtimeProbeArgv } from './migration-receipt-capture.mjs';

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

const same = (left, right, reason) => requireEvidence(isDeepStrictEqual(left, right), reason);
