import { reviewerTargets } from '../../execute-lane/scripts/dispatch-targets.mjs';
import { digest, exactKeys, isDigest } from '../../execute-lane/scripts/v5/contract.mjs';
import { classifyReviewAxes } from '../../issue-preflight/scripts/contracts.mjs';

/**
 * @typedef {keyof typeof reviewerTargets} Axis
 * @typedef {{acceptance:string, location:string, check:string}} Anchor
 * @typedef {{head:string, axes:string[], contract:{digest:string, acceptance:string[]}, anchors?:Anchor[]}} Common
 * @typedef {{acceptance:string, claim:string, location:string, observation:string, cause?:string, remedy?:string}} Evidence
 * @typedef {{axis:Axis, agent:string, head:string, contractDigest:string, commonDigest:string, verdict:string, evidence:Evidence[]}} Vote
 */
/** @param {string} name @returns {name is Axis} */
const isAxis = name => Object.hasOwn(reviewerTargets, name);
const axes = Object.keys(reviewerTargets).filter(isAxis);
/** @param {unknown} item */
const text = item => typeof item === 'string' && item.trim().length > 0;
/** @param {string} location */
export const isLocation = location => text(location)
  && /^(?:(?!\.{1,2}\/)[^/\\:\p{Cc}]+\/)*(?!\.{1,2}:)[^/\\:\p{Cc}]+:[1-9]\d*$/u.test(location);

/** @param {string[]} files @param {string[]} approved */
export function selectReviewAxes(files, approved) {
  if (!Array.isArray(approved) || new Set(approved).size !== approved.length
    || !approved.every(isAxis)) {
    throw new TypeError('invalid approved axes');
  }
  const required = classifyReviewAxes(files);
  // Text under docs/ may be consumed by machines. Only narrow the prose
  // exemption; never override the existing instruction or test classifier.
  if (required.length === 1 && !files.every(path =>
    /^(?:docs\/.+\.(?:md|rst)|(?:.*\/)?README(?:\.ko)?(?:\.md|\.rst)?)$/u.test(path))) {
    return [...axes];
  }
  return axes.filter(axis => required.includes(axis) || approved.includes(axis));
}

/** @param {Common} common @param {string} commonDigest @param {Axis} axis @param {Vote} vote */
export function validateVote(common, commonDigest, axis, vote) {
  if (!exactKeys(vote, ['axis', 'agent', 'head', 'contractDigest', 'commonDigest', 'verdict', 'evidence'])) {
    throw new TypeError('invalid vote shape');
  }
  if (vote.axis !== axis || vote.agent !== reviewerTargets[axis].subagent_type) {
    throw new TypeError('wrong review identity');
  }
  if (vote.head !== common.head || vote.contractDigest !== common.contract.digest
    || vote.commonDigest !== commonDigest) {
    throw new TypeError('stale review binding');
  }
  const { verdict, evidence } = vote;
  if (!['PASS', 'BLOCK', 'NEEDS-HUMAN-CHECK'].includes(verdict)) {
    throw new TypeError('invalid verdict');
  }
  const fields = ['acceptance', 'claim', 'location', 'observation'];
  if (verdict === 'BLOCK') {
    fields.push('cause', 'remedy');
  }
  if (!Array.isArray(evidence) || !evidence.length || !evidence.every(entry =>
    exactKeys(entry, fields) && Object.values(entry).every(text)
    && common.contract.acceptance.includes(entry.acceptance)
    && isLocation(entry.location))
    || (axis === 'contract' && verdict === 'PASS'
      && !common.contract.acceptance.every(id => evidence.some(entry => entry.acceptance === id)))) {
    throw new TypeError('missing or invalid acceptance evidence');
  }
}

// A disagreement concerns the same concrete claim, not merely different
// verdicts about different parts of a change. Keep both sides for reproduction.
/** @param {Common} common @param {string} commonDigest @param {Vote[]} votes @param {string[]} [confirmed] */
export function judgeReviews(common, commonDigest, votes, confirmed = []) {
  if (votes.length !== common.axes.length
    || !common.axes.every(axis => votes.filter(vote => vote.axis === axis).length === 1)) {
    throw new TypeError('expected exactly one vote per selected axis');
  }
  /** @param {Evidence} entry */
  const claimKey = entry => JSON.stringify([entry.acceptance, entry.claim]);
  /** @type {Map<string, Set<string>>} */
  const claims = new Map();
  for (const vote of votes) {
    validateVote(common, commonDigest, vote.axis, vote);
    for (const entry of vote.evidence) {
      const key = claimKey(entry);
      const verdicts = claims.get(key) ?? new Set();
      claims.set(key, verdicts.add(vote.verdict));
    }
  }
  // Confirmation binds the whole answer; a dispute concerns only one claim.
  const confirmations = new Set(Array.isArray(confirmed) && confirmed.length <= votes.length && confirmed.every(isDigest)
    ? confirmed : []);
  /** @type {Set<string>} */
  const pending = new Set();
  /** @type {Map<string, (Evidence & {axis:Axis})[]>} */
  const causes = new Map();
  for (const vote of votes) {
    const supported = vote.verdict !== 'NEEDS-HUMAN-CHECK' && confirmations.has(digest(vote))
      && vote.evidence.every(entry => common.anchors?.some(anchor =>
        anchor.acceptance === entry.acceptance && anchor.location === entry.location));
    for (const entry of vote.evidence) {
      if (!supported || claims.get(claimKey(entry))?.size !== 1) {
        pending.add(vote.axis);
        continue;
      }
      if (vote.verdict === 'BLOCK' && entry.cause) {
        const reports = causes.get(entry.cause) ?? [];
        reports.push({ axis: vote.axis, ...entry });
        causes.set(entry.cause, reports);
      }
    }
  }
  const reconsider = common.axes.filter(axis => pending.has(axis));
  if (causes.size) {
    const corrections = Array.from(causes, ([cause, reports]) => ({ cause, reports }));
    return { status: 'blocked', reconsider, corrections };
  }
  if (votes.every(vote => vote.verdict === 'PASS') && !common.contract.acceptance.every(id =>
    votes.some(vote => vote.evidence.some(entry => entry.acceptance === id)))) {
    return { status: 'needs-human-check', reconsider: common.axes, corrections: [] };
  }
  return { status: reconsider.length ? 'needs-human-check' : 'passed', reconsider, corrections: [] };
}
