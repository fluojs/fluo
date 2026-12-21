import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { validateReviewFact } from '../../review-head/scripts/contracts.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (condition, reason) => {
  if (!condition) throw new TypeError(`test sensitivity: ${reason}`);
};
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  isDeepStrictEqual(Object.keys(value).sort(), keys.split(' ').sort());

// The candidate can reference a decision but cannot choose its location.
export function sensitivityAuthority(input) {
  const request = input.fix_back_sensitivity;
  const path = process.env.FLUO_TEST_SENSITIVITY_AUTHORITY;
  check(shape(request, 'authority_sha256') && /^[0-9a-f]{64}$/u.test(request.authority_sha256) &&
    isAbsolute(path ?? '') && path.startsWith(`${realpathSync(input.root)}/.omo/`) &&
    realpathSync(path) === path, 'missing or redirected lead authority');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.nlink === 1 && stat.uid === process.geteuid() && !(stat.mode & 0o077) &&
    stat.size <= 65536, 'unsafe lead authority');
  const bytes = readFileSync(path);
  check(hash(bytes) === request.authority_sha256, 'changed lead authority');
  return JSON.parse(bytes);
}

export function sensitivityPlan(input, observation, git) {
  const authority = sensitivityAuthority(input);
  const { previous_head_sha: previous, head_sha: head } = input.implementation;
  const { failure, selection, checkout, probes, product_file: productFile } = authority;
  const fact = observation.obs.facts?.review;
  const grouped = authority.version === 2;
  const keys = 'version decision lane_id issue previous_head_sha contract_sha256 policy_sha256 blocker_signature test_patch_sha256 product_file checkout failure selection probes';
  check(shape(authority, grouped ? `${keys} additional` : keys) &&
    (grouped || authority.version === 1) && authority.decision === 'test-timeout-to-assertion' &&
    typeof authority.lane_id === 'string' && authority.lane_id.length > 0 && authority.lane_id === observation.obs.laneId &&
    authority.issue === input.issue && authority.previous_head_sha === previous &&
    authority.contract_sha256 === input.contract.sha256 && authority.policy_sha256 === input.policy.sha256 &&
    input.implementation.mode === 'fix-back' && !observation.obs.reviewRetention &&
    isDeepStrictEqual([...input.policy.active_axes].sort(), ['code', 'contract', 'verification']),
  'unapproved issue, assignment or review policy');
  check(shape(failure, 'file line test') && Number.isSafeInteger(failure.line) && failure.line > 0 &&
    typeof selection === 'string' && selection.trim() && !/[\r\n\0]/u.test(selection) &&
    typeof failure.test === 'string' && (failure.test === selection || failure.test.endsWith(` > ${selection}`)),
  'invalid named assertion');
  const testFile = failure.file;
  if (grouped) {
    const names = new Set([failure.test]);
    check(Array.isArray(probes) && probes.length === 1 && Array.isArray(authority.additional) &&
      authority.additional.length >= 1 && authority.additional.length <= 3,
    'multiple selections require one shared probe and two to four tests');
    for (const item of authority.additional) {
      check(shape(item, 'test selection line message') && Number.isSafeInteger(item.line) && item.line > 0 &&
        typeof item.message === 'string' && item.message.trim() &&
        typeof item.selection === 'string' && item.selection.trim() && !/[\r\n\0]/u.test(item.selection) &&
        typeof item.test === 'string' && (item.test === item.selection || item.test.endsWith(` > ${item.selection}`)) &&
        !names.has(item.test), 'invalid or repeated selection');
      names.add(item.test);
    }
  }
  const pkg = /^packages\/([\w-]+)\/src\/(?:[\w-]+\/)*[\w.-]+\.test\.ts$/u.exec(testFile)?.[1];
  check(pkg && typeof productFile === 'string' && productFile.startsWith(`packages/${pkg}/src/`) &&
    /^packages\/[\w-]+\/src\/(?:[\w-]+\/)*[\w.-]+\.ts$/u.test(productFile) &&
    !/\.(?:test|spec|d)\.ts$/u.test(productFile) &&
    [testFile, productFile].every(file => input.changed_paths.includes(file)), 'unrelated product or test file');
  check(fact?.head === previous && Number.isFinite(Date.parse(fact.accepted_at)) &&
    !fact.value.retention && validateReviewFact(fact.value, previous, input.policy).verdict === 'block' &&
    fact.value.blockers.length === 1, 'missing original review BLOCK');
  const [blocker] = fact.value.blockers;
  check(blocker.status === 'unresolved' && blocker.fix_back_eligible === true && blocker.reviewer === 'code' &&
    blocker.signature.startsWith(`${testFile}:`) && blocker.signature === authority.blocker_signature,
  'unrelated or resolved blocker');
  check(isAbsolute(checkout ?? '') && checkout !== input.checkout && checkout !== observation.obs.worktree &&
    realpathSync(checkout) === checkout, 'expected separate comparison checkout');

  const readGit = (...args) => git(input.root, ...args);
  const delta = readGit('diff', '--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=none', '-z', previous, head)
    .toString().split('\0');
  check(readGit('show', '-s', '--format=%P', head).toString().trim() === previous &&
    delta.length === 3 && delta[1] === testFile && /^:100644 100644 [a-f0-9]{40} [a-f0-9]{40} M$/u.test(delta[0]),
  'expected only one modified test file on the previous head');
  const patch = readGit('diff', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', previous, head);
  check(hash(patch) === authority.test_patch_sha256, 'test delta differs from the approved patch');
  check(/^100644 blob /u.test(readGit('--literal-pathspecs', 'ls-tree', previous, '--', productFile).toString()),
    'expected a regular product source');
  const oldTest = readGit('cat-file', 'blob', `${previous}:${testFile}`);
  const newTest = readGit('cat-file', 'blob', `${head}:${testFile}`);
  const product = readGit('cat-file', 'blob', `${previous}:${productFile}`);
  const source = product.toString('utf8');
  check(Buffer.from(source).equals(product) && Array.isArray(probes) && probes.length > 0 && probes.length <= 4,
    'expected bounded product probes');
  const cases = probes.map(probe => {
    check(shape(probe, 'name before after message') && typeof probe.name === 'string' &&
      /^[a-z][a-z0-9-]{0,47}$/u.test(probe.name) && probe.name !== 'healthy' &&
      [probe.before, probe.after, probe.message].every(value => typeof value === 'string' && value.trim()) &&
      probe.before !== probe.after && source.split(probe.before).length === 2,
    'ambiguous or unsupported mutation');
    const bytes = Buffer.from(source.replace(probe.before, () => probe.after));
    return { name: probe.name, bytes, message: probe.message };
  });
  for (const values of [cases.map(c => c.name), cases.map(c => hash(c.bytes)), cases.map(c => c.message)]) {
    check(new Set(values).size === cases.length, 'duplicate probe');
  }
  return { authority, checkout, previous, testFile, productFile, oldTest, newTest, product, cases, failure, patch };
}
