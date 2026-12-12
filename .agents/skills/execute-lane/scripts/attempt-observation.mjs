import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { branchFamily } from './independent-attempt.mjs';

export function readLeadInput(root, file) {
  const path = resolve(root, file);
  const stat = lstatSync(path);
  if (!path.startsWith(`${realpathSync(root)}/.omo${sep}`) || realpathSync(path) !== path ||
      !stat.isFile() || stat.uid !== process.geteuid() || (stat.mode & 0o022)) {
    throw new TypeError('Expected a protected lead input under .omo');
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

const query = `query FluoAttemptInventory($owner:String!, $name:String!, $issue:Int!, $after:String) {
  repository(owner:$owner, name:$name) {
    nameWithOwner
    issue(number:$issue) {
      number state
      closedByPullRequestsReferences(first:100, includeClosedPrs:true) {
        totalCount nodes { id }
      }
    }
    pullRequests(first:100,after:$after,orderBy:{field:CREATED_AT,direction:DESC}) {
      totalCount pageInfo { hasNextPage endCursor }
      nodes { id number headRefName headRefOid isCrossRepository }
    }
  }
}`;

export function attemptObservation(root) {
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } });
  return ({ issue, repository, branches }) => {
    const [owner, name] = repository.split('/');
    const family = branchFamily(issue);
    const prs = [];
    const seen = new Set();
    const cursors = new Set();
    let after;
    let total;
    let linked;
    do {
      const args = ['api', 'graphql', '--hostname', 'github.com', '-f', `query=${query}`,
        '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `issue=${issue}`];
      if (after) args.push('-f', `after=${after}`);
      const response = JSON.parse(run('gh', args));
      const repo = response.data?.repository;
      const page = repo?.pullRequests;
      const references = repo?.issue?.closedByPullRequestsReferences;
      const ids = references?.nodes?.map(row => row.id).sort();
      if (response.errors || repo?.nameWithOwner !== repository || repo.issue.number !== issue || repo.issue.state !== 'OPEN' ||
          !Array.isArray(ids) || ids.length !== references.totalCount || new Set(ids).size !== ids.length ||
          !Number.isSafeInteger(page.totalCount) || !Array.isArray(page.nodes) || typeof page.pageInfo.hasNextPage !== 'boolean' ||
          (after && (total !== page.totalCount || JSON.stringify(ids) !== JSON.stringify(linked)))) {
        throw new TypeError('Incomplete independent attempt inventory');
      }
      linked = ids;
      total = page.totalCount;
      for (const pr of page.nodes) {
        if (!pr.id || seen.has(pr.id) || !Number.isSafeInteger(pr.number) || typeof pr.headRefName !== 'string') {
          throw new TypeError('Invalid PR inventory');
        }
        seen.add(pr.id);
        if (linked.includes(pr.id) || branches.includes(pr.headRefName) || family.test(pr.headRefName)) {
          if (pr.isCrossRepository !== false || !/^[a-f0-9]{40}$/u.test(pr.headRefOid)) throw new TypeError('Competing PR');
          prs.push({ number: pr.number, headSha: pr.headRefOid, branch: pr.headRefName });
        }
      }
      if (!page.pageInfo.hasNextPage) break;
      after = page.pageInfo.endCursor;
      if (!after || cursors.has(after)) throw new TypeError('Incomplete PR pagination');
      cursors.add(after);
    } while (after);
    if (seen.size !== total || linked.some(id => !seen.has(id))) throw new TypeError('Missing PR records');
    let base;
    const remoteBranches = {};
    for (const line of run('git', ['ls-remote', '--heads', 'origin']).trim().split('\n')) {
      const match = /^([a-f0-9]{40})\trefs\/heads\/(.+)$/u.exec(line);
      if (!match) throw new TypeError('Incomplete branch advertisement');
      const [, sha, branch] = match;
      if (branch === 'main') base = sha;
      if (family.test(branch) || branches.includes(branch)) remoteBranches[branch] = sha;
    }
    return { repository, issue, issueState: 'OPEN', failures: [], base, remoteBranches, prs };
  };
}
