import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { readRegisteredAgents, reviewerTargets, validateDispatchTarget } from './dispatch-targets.mjs';
import { bindReview, issuedReview, issueReview } from './review-binding.mjs';
import { prepareReviewFiles } from './review-read-files.mjs';
import { readReviewTransfer } from './workflow-preparation.mjs';

function check(condition) {
  if (!condition) throw new TypeError('review binding: stale or invalid preparation');
}

function run(stage, key, target, waitMs) {
  const root = realpathSync('.');
  const state = resolve(root, '.omo');
  check((process.argv.length === 5 || (stage === 'bind' && process.argv.length === 6 && /^\d+$/u.test(waitMs))) &&
    ['prepare', 'issue', 'bind'].includes(stage) && realpathSync(state) === state);
  const issued = stage === 'bind' ? issuedReview(root, key) : null;
  const { grant, reviewer } = issued ?? { grant: key, reviewer: target };
  check(typeof grant === 'string' && /^[a-f0-9]{64}$/u.test(grant) && Object.hasOwn(reviewerTargets, reviewer));
  const agents = readRegisteredAgents(root);
  const dispatch = reviewerTargets[reviewer];
  validateDispatchTarget(dispatch, agents);
  if (agents[dispatch.subagent_type].execution_mode !== 'process') {
    throw new TypeError('review binding: registered process reviewer required');
  }
  const path = resolve(state, 'review-read-grants', grant);
  check(realpathSync(path) === path);
  const bytes = readFileSync(path);
  check(createHash('sha256').update(bytes).digest('hex') === grant);
  const { kind, status, transfer, artifact_root } = JSON.parse(bytes);
  check(kind === 'review-transfer' && status === 'prepared' &&
    realpathSync(artifact_root) === artifact_root && artifact_root.startsWith(state + sep));
  const { common, reviewers } = readReviewTransfer(artifact_root, transfer);
  check(Number.isSafeInteger(common.issue) && common.issue > 0 &&
    /^[a-f0-9]{40}$/u.test(common.head_sha) && /^[a-f0-9]{64}$/u.test(common.preflight_sha256) &&
    reviewers.filter(entry => entry.reviewer === reviewer).length === 1);
  const stored = resolve(state, 'review-delivery', String(common.issue),
    `${common.head_sha}-${common.preflight_sha256}.json`);
  check(realpathSync(stored) === stored && readFileSync(stored).equals(bytes));
  if (issued) return bindReview(issued, key, target, waitMs === undefined ? undefined : Number(waitMs));
  if (stage === 'issue') return issueReview(root, grant, reviewer);
  const pages = prepareReviewFiles(grant, true);
  check(readFileSync(path).equals(bytes) && readFileSync(stored).equals(bytes));
  return issueReview(root, grant, reviewer, { pages, transfer });
}

try {
  process.stdout.write(`${JSON.stringify(await run(...process.argv.slice(2)))}\n`);
} catch (error) {
  const reason = error.code === 'EEXIST' ? 'duplicate review binding' :
    error.message.startsWith('review binding:') || error.message === 'unsafe or changed review file'
      ? error.message : 'review binding: required native metadata or input unavailable';
  process.stderr.write(`${JSON.stringify({ kind: 'input-preparation', fix_back_eligible: false, reason })}\n`);
  process.exitCode = 1;
}
