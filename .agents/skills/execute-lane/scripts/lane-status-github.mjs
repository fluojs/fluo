import { spawnSync } from 'node:child_process';
import { isRecord, isRepository } from './lane-status-scan.mjs';

const githubHead = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const workflow = '.github/workflows/ci.yml';
const failedRun = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'stale', 'startup_failure']);
const failedCheck = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STALE', 'STARTUP_FAILURE']);
const passedCheck = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

function gh(args) {
  const response = spawnSync('gh', args, {
    encoding: 'utf8', timeout: 25_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GH_PAGER: 'cat', GH_PROMPT_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (response.status !== 0) throw new Error('github-command-failed');
  try {
    return JSON.parse(response.stdout);
  } catch {
    throw new Error('github-response-invalid');
  }
}

function pages(repository, endpoint, params) {
  const query = new URLSearchParams({ ...params, per_page: '100' });
  const result = gh(['api', '--hostname', 'github.com', '--method', 'GET', '--paginate', '--slurp',
    `repos/${repository}/${endpoint}?${query}`]);
  if (!Array.isArray(result) || !result.length) throw new Error('github-response-invalid');
  return result;
}

function exactPull(binding, branch) {
  const { repository, base, head } = binding;
  const result = pages(repository, 'pulls', { state: 'all', head: `${repository.split('/')[0]}:${branch}`, base });
  if (!result.every(Array.isArray)) throw new Error('github-pr-response-invalid');
  const prs = result.flat();
  const prUrl = number => `https://github.com/${repository}/pull/${number}`.toLowerCase();
  const lowercase = value => typeof value === 'string' ? value.toLowerCase() : null;
  if (!prs.every(pr => positive(pr?.number) && githubHead(pr.head?.sha) && pr.head.ref === branch &&
      pr.base?.ref === base && lowercase(pr.base.repo?.full_name) === repository &&
      lowercase(pr.html_url) === prUrl(pr.number)) ||
      new Set(prs.map(pr => pr.number)).size !== prs.length) {
    throw new Error('github-pr-response-invalid');
  }
  const matches = prs.filter(pr => pr.head.sha === head && lowercase(pr.head.repo?.full_name) === repository);
  if (matches.length > 1) throw new Error('github-pr-head-ambiguous');
  if (!matches.length) return null;
  const { number } = matches[0];
  const detail = gh(['pr', 'view', String(number), '--repo', `github.com/${repository}`, '--json',
    'number,url,state,headRefOid,headRefName,baseRefName,isCrossRepository,mergeCommit,mergedAt,statusCheckRollup']);
  if (detail?.number !== number || lowercase(detail.url) !== prUrl(number) || !githubHead(detail.headRefOid) ||
      !['OPEN', 'CLOSED', 'MERGED'].includes(detail.state)) {
    throw new Error('github-pr-response-invalid');
  }
  if (detail.headRefOid !== head || detail.headRefName !== branch || detail.baseRefName !== base ||
      detail.isCrossRepository !== false) throw new Error('github-pr-binding-changed');
  if (detail.state === 'MERGED' && (!githubHead(detail.mergeCommit?.oid) ||
      typeof detail.mergedAt !== 'string' || !Number.isFinite(Date.parse(detail.mergedAt)))) {
    throw new Error('github-pr-merge-evidence-invalid');
  }
  return detail;
}

function observeCi(repository, branch, head, rollup) {
  const result = pages(repository, 'actions/runs', { branch, event: 'pull_request' });
  if (!result.every(page => isRecord(page) && Number.isSafeInteger(page.total_count) &&
      page.total_count >= 0 && page.total_count === result[0].total_count && Array.isArray(page.workflow_runs))) {
    throw new Error('github-ci-response-invalid');
  }
  const runs = result.flatMap(page => page.workflow_runs);
  if (runs.length !== result[0].total_count || !runs.every(run => positive(run?.id) &&
      positive(run.run_attempt) && githubHead(run.head_sha) && typeof run.path === 'string' &&
      typeof run.status === 'string' && (run.conclusion === null || typeof run.conclusion === 'string')) ||
      new Set(runs.map(run => run.id)).size !== runs.length) {
    throw new Error('github-ci-response-invalid');
  }
  if (rollup !== null && (!Array.isArray(rollup) || !rollup.every(isRecord))) {
    throw new Error('github-check-rollup-invalid');
  }
  const states = (rollup ?? []).map(check => check.conclusion || check.state || 'PENDING');
  const exact = runs.filter(run => run.head_sha === head && run.path === workflow)
    .reduce((latest, run) => !latest || run.id > latest.id ? run : latest, null);
  const failing = states.some(state => failedCheck.has(state)) ||
    (exact?.status === 'completed' && failedRun.has(exact.conclusion));
  const passing = exact?.status === 'completed' && exact.conclusion === 'success' &&
    states.length > 0 && states.every(state => passedCheck.has(state));
  return {
    status: failing ? 'failing' : passing ? 'passing' : exact ? 'pending' : 'not-observed',
    run: exact ? { id: exact.id, attempt: exact.run_attempt, head, workflow, status: exact.status,
      conclusion: exact.conclusion } : null,
  };
}

export function observeGithub(row) {
  const binding = row.remoteBinding;
  if (!isRepository(binding?.repository) || !githubHead(binding?.head)) {
    return { status: 'not-observed', reason: 'exact-github-binding-unavailable' };
  }
  const { repository, head, headSource } = binding;
  const observed = { repository, head, headSource, observedAt: new Date().toISOString() };
  let pr;
  try {
    pr = exactPull(binding, row.branch);
  } catch (error) {
    return { ...observed, status: 'unavailable', reason: error.message };
  }
  if (!pr) return { ...observed, status: 'no-exact-pr' };

  let ci;
  try {
    ci = observeCi(repository, row.branch, head, pr.statusCheckRollup);
  } catch (error) {
    ci = { status: 'unavailable', reason: error.message, run: null };
  }
  return { ...observed, status: 'exact-pr', pr: { number: pr.number, url: pr.url, state: pr.state, head,
    mergedAt: pr.state === 'MERGED' ? pr.mergedAt : null, mergeCommit: pr.state === 'MERGED' ? pr.mergeCommit.oid : null }, ci };
}
