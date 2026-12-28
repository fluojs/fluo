import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isLocation, judgeReviews, selectReviewAxes, validateVote } from '../../../review-head/scripts/v5-contracts.mjs';
import { reviewerTargets } from '../dispatch-targets.mjs';
import { inspectRepository } from './attempt-checkout.mjs';
import { canonical, createContract, digest, exactKeys, inScope, isDigest, isSha } from './contract.mjs';
import { evidenceDiff } from './git-layout.mjs';
import { inspectInputs, watchInput } from './inputs.mjs';

/** @import {Anchor, Axis} from '../../../review-head/scripts/v5-contracts.mjs' */
/** @import {Intake} from './contract.mjs' */
/**
 * @typedef {{path:string, sha256:string}} Reference
 * @typedef {{axis:Axis, manifest:Reference}} Assignment
 * @typedef {{intake:Intake, contract:ReturnType<typeof createContract>, issueText:{title:string, body:string},
 *   checkout:string, head:string, tree:string, revision:number, approved:string[], policyDigest:string,
 *   checks:(Reference & {id:string})[], directory:string, anchors?:Anchor[]}} Input
 * @typedef {{axis:Axis, reason:string}} Pending
 */
/** @param {Buffer|string} bytes */
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
/** @param {unknown} error */
const reasonOf = error => error instanceof Error ? error.message : String(error);

/** @param {unknown} condition @param {string} reason @returns {asserts condition} */
function requireInput(condition, reason) {
  if (!condition) {
    throw new TypeError(reason);
  }
}

/** @param {string} reason @param {Pending[]} pending */
function gap(reason, pending) {
  return { kind: /** @type {const} */ ('input-preparation'), fix_back_eligible: false, reason, pending };
}

/** @param {string} path */
function original(path) {
  watchInput(path, 'original');
  const stat = lstatSync(path);
  requireInput(isAbsolute(path) && realpathSync(path) === path && stat.isFile()
    && stat.nlink === 1 && !(stat.mode & 0o222), 'expected a read-only original');
  return readFileSync(path);
}

/** @param {string} directory @param {Buffer} bytes @param {boolean} create */
export function pin(directory, bytes, create) {
  const sha256 = hash(bytes);
  const path = join(directory, sha256);
  try {
    if (create) {
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o400 });
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error;
    }
  }
  requireInput(original(path).equals(bytes), 'changed pinned original');
  return { path, sha256 };
}

// The lead supplies an admitted intake, policy, and original check references.
// Recompute the actual diff at the pinned objects; never trust a reported path list.
/** @param {Input} input @param {boolean} create */
function snapshot(input, create) {
  requireInput(exactKeys(input, ['intake', 'contract', 'issueText', 'checkout', 'head', 'tree',
    'revision', 'approved', 'policyDigest', 'checks', 'directory'], ['anchors']), 'invalid review input');
  const { intake, contract, issueText, checkout, head, tree, revision, approved, policyDigest, checks, directory } = input;
  const { issue, digest: contractDigest, intakeDigest, ...terms } = contract;
  const base = intake.baseSha;
  requireInput(intake.version === 5 && intakeDigest === intake.intakeDigest
    && createContract(intake, issue, terms).digest === contractDigest
    && exactKeys(issueText, ['title', 'body'])
    && intake.issues.find(entry => entry.issue === issue)?.bodyDigest === digest(issueText), 'contract or issue drift');
  requireInput(isSha(base) && isSha(head) && isSha(tree) && isDigest(policyDigest)
    && Number.isSafeInteger(revision) && revision >= 0, 'invalid target');
  requireInput(isAbsolute(checkout) && realpathSync(checkout) === checkout
    && isAbsolute(directory) && realpathSync(directory) === directory
    && !`${directory}/`.startsWith(`${checkout}/`), 'invalid review paths');
  /** @param {string[]} args */
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args],
    { cwd: checkout, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: Infinity });
  const actual = inspectRepository({ checkout, cleanOnly: true });
  requireInput(actual.head === head && actual.tree === tree && actual.branch === '', 'expected exact detached HEAD and tree');
  git('merge-base', '--is-ancestor', base, head);
  /** @param {string[]} option */
  const diff = option => git('diff', ...evidenceDiff, ...option, base, head, '--');
  const files = diff(['--name-only', '-z']).toString().split('\0').slice(0, -1);
  requireInput(files.length && files.every(path => inScope(contract, path)), 'empty or out-of-scope diff');
  const axes = selectReviewAxes(files, approved);
  requireInput(Array.isArray(checks) && checks.length === contract.checks.length
    && contract.checks.every((id, i) => exactKeys(checks[i], ['id', 'path', 'sha256'])
      && checks[i].id === id && isDigest(checks[i].sha256)), 'incomplete check inventory');
  // Callers can be unchanged and outside write scope. Pin only the lead's
  // selected regular blobs, never paths supplied in a reviewer's answer.
  const { anchors = [] } = input;
  requireInput(Array.isArray(anchors), 'invalid evidence anchors');
  const sources = new Map();
  for (const anchor of anchors) {
    requireInput(exactKeys(anchor, ['acceptance', 'location', 'check']) && isLocation(anchor.location)
      && contract.acceptance.includes(anchor.acceptance) && contract.checks.includes(anchor.check), 'invalid evidence anchor');
    const [path, line] = anchor.location.split(':');
    if (!sources.has(path)) {
      const entry = git('--literal-pathspecs', 'ls-tree', '-z', head, '--', path).toString();
      requireInput(/^100(?:644|755) blob /u.test(entry), 'missing regular evidence source');
      const bytes = git('cat-file', 'blob', `${head}:${path}`);
      const lines = bytes.toString().split('\n');
      requireInput(!bytes.includes(0), 'binary evidence source');
      sources.set(path, { lines, reference: pin(directory, bytes, create) });
    }
    requireInput(sources.get(path).lines[Number(line) - 1]?.trim(), 'missing evidence line');
  }
  const common = { issue, issueText, contract, base, head, tree, checkout, revision, policyDigest, axes,
    anchors, sources: Array.from(sources, ([file, { reference }]) => ({ file, ...reference })),
    files, diff: pin(directory, diff(['--binary']), create), checks };
  const manifest = pin(directory, Buffer.from(JSON.stringify(common)), create);
  return { common, manifest };
}

// Called by the read adapter independently for each assignment. Record only
// completed deliveries, in byte order, not a reviewer-supplied "read" flag.
/** @param {Assignment} assignment @param {(path:string, offset:number, bytes:Buffer)=>Buffer} consume */
export function readReview({ axis, manifest }, consume) {
  const { chunks } = delivery(manifest, consume, { axis });
  return { axis, commonDigest: manifest.sha256, chunks };
}

function delivery(manifest, consume, assignment) {
  /** @type {(Reference & {offset:number, bytes:number})[]} */
  const chunks = [];
  /** @param {Reference} reference */
  const read = ({ path, sha256 }) => {
    const bytes = original(path);
    requireInput(bytes.length && hash(bytes) === sha256, `empty or changed original: ${path}`);
    for (let offset = 0; offset < bytes.length; offset += 4096) {
      const part = bytes.subarray(offset, offset + 4096);
      const delivered = consume(path, offset, Buffer.from(part));
      requireInput(Buffer.isBuffer(delivered) && part.equals(delivered), `delivery mismatch: ${path}:${offset}`);
      chunks.push({ path, offset, bytes: delivered.length, sha256: hash(delivered) });
    }
    return bytes;
  };
  const common = JSON.parse(read(manifest).toString());
  if (assignment) { requireInput(common.axes.includes(assignment.axis), 'unassigned axis'); }
  read(common.diff);
  for (const source of common.sources) {
    read(source);
  }
  for (const check of common.checks) {
    read(check);
  }
  return { common, chunks };
}

/** @param {string} _path @param {number} _offset @param {Buffer} bytes */
const sourceBytes = (_path, _offset, bytes) => bytes;

/** @param {Input} input */
export function prepareReview(input) {
  try {
    const { common, manifest } = inspectInputs(() => snapshot(input, true)).result;
    const assignments = common.axes.map(axis => ({ axis, dispatch: reviewerTargets[axis], manifest,
      checkout: common.checkout, questions: `.agents/skills/review-head/references/v5/${axis}.md` }));
    readReview(assignments[0], sourceBytes);
    return { kind: /** @type {const} */ ('prepared'), assignments };
  } catch (error) {
    return gap(reasonOf(error), []);
  }
}

/** @param {string} raw @param {string} kind */
export function parseReviewRecord(raw, kind) {
  requireInput(typeof raw === 'string', 'expected retained raw response');
  let fields = 0;
  const record = JSON.parse(raw, (_, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      fields += Object.keys(item).length;
    }
    return item;
  });
  const keys = raw.match(/"(?:[^"\\]|\\.)*"|:/gu)?.filter(token => token === ':');
  requireInput(fields === (keys?.length ?? 0), `duplicate ${kind} field`);
  return record;
}

// Re-enter with the current lead observation and retained original responses.
// Authentication of the actual worker and storage of raw bytes precede this gate.
/**
 * @param {Input} input
 * @param {{axis:Axis, raw:string, read:ReturnType<typeof readReview>}[]} returns
 * @param {string} acceptanceId
 * @param {string[]} [confirmed] Independently confirmed vote digests from the lead, never reviewer input.
 */
export function aggregateReview(input, returns, acceptanceId, confirmed = []) {
  try {
    const { manifest } = inspectInputs(() => snapshot(input, false)).result;
    const judged = assess({ manifest, returns, acceptanceId, confirmed });
    if ('kind' in judged) { return judged; }
    const { status, corrections, reconsider, rows } = judged;
    // The read order and raw responses are evidence. Object insertion
    // order and the order of an independent confirmation set are not.
    const acceptance = pin(input.directory, Buffer.from(canonical({
      manifest, returns: rows, acceptanceId, confirmed: Array.isArray(confirmed) ? confirmed.toSorted() : [],
    })), true);
    const review = receipt(judged.common, status, acceptance);
    return { kind: /** @type {const} */ ('review'), corrections, reconsider, review };
  } catch (error) {
    return gap(reasonOf(error), []);
  }
}

function receipt({ head, tree, contract, policyDigest }, status, acceptance) {
  const proof = { head, tree, contractDigest: contract.digest, policyDigest, status,
    acceptanceDigest: acceptance.sha256, acceptancePath: acceptance.path };
  return { ...proof, reviewDigest: digest(proof) };
}

// Replay only retained review evidence, never the transient detached checkout.
export function acceptedChecks(review) {
  const { acceptancePath: path, acceptanceDigest: sha256 } = review;
  const raw = original(path);
  requireInput(hash(raw) === sha256, 'changed review acceptance');
  const judged = assess(JSON.parse(raw));
  requireInput(!('kind' in judged) && isDeepStrictEqual(receipt(judged.common, judged.status, { path, sha256 }), review),
    'unverified acceptance');
  return judged.common.checks;
}

function assess({ manifest, returns, acceptanceId, confirmed }) {
  requireInput(isDigest(acceptanceId), 'expected unique review acceptance id');
  const { common, chunks } = delivery(manifest, sourceBytes);
  const { axes } = common;
  requireInput(Array.isArray(returns) && returns.every(row => exactKeys(row, ['axis', 'raw', 'read'])
    && axes.includes(row.axis)), 'unexpected review return');
  const votes = [];
  const ordered = [];
  const pending = [];
  for (const axis of axes) {
    try {
      const rows = returns.filter(row => row.axis === axis);
      requireInput(rows.length === 1, rows.length ? 'duplicate vote' : 'missing vote');
      const { raw, read } = rows[0];
      requireInput(isDeepStrictEqual(read, { axis, commonDigest: manifest.sha256, chunks }), 'incomplete or stale delivery');
      const vote = parseReviewRecord(raw, 'vote');
      validateVote(common, manifest.sha256, axis, vote);
      votes.push(vote);
      ordered.push(rows[0]);
    } catch (error) {
      pending.push({ axis, reason: reasonOf(error) });
    }
  }
  if (pending.length) { return gap(pending[0].reason, pending); }
  return { ...judgeReviews(common, manifest.sha256, votes, confirmed), common, rows: ordered };
}
