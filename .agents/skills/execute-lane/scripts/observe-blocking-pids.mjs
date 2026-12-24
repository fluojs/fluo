import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const requireObservation = (valid, reason) => {
  if (!valid) throw new TypeError(reason);
};

function observe(reportFile, assignedWorktree) {
  requireObservation(['darwin', 'linux'].includes(process.platform) &&
    isAbsolute(assignedWorktree) && realpathSync(assignedWorktree) === assignedWorktree,
  'expected the canonical assigned worktree on the original host');
  const report = JSON.parse(readFileSync(reportFile, 'utf8'));
  requireObservation(report?.version === 1 && report.status === 'incomplete' &&
    report.kind === 'incomplete-run' && report.worktree === assignedWorktree &&
    isDeepStrictEqual(report.result, { present: true, valid: true, error: null }) &&
    isDeepStrictEqual(report.reasons, ['running-processes']) &&
    isDeepStrictEqual(report.changes, { staged: [], unstaged: [], untracked: [] }) &&
    Array.isArray(report.processes) && report.processes.length > 0,
  'expected the original clean process-only incomplete-run with a valid Result');

  const processes = new Map();
  for (const row of report.processes) {
    requireObservation(Number.isSafeInteger(row?.pid) && row.pid > 0 && !processes.has(row.pid),
      'invalid or duplicate original PID');
    processes.set(row.pid, row);
  }
  for (const row of processes.values()) {
    const visited = new Set();
    let root = row;
    while (root.attribution?.kind === 'descendant') {
      requireObservation(!visited.has(root.pid) && root.ppid === root.attribution.ancestor_pid &&
        processes.has(root.ppid), 'unattributed original descendant');
      visited.add(root.pid);
      root = processes.get(root.ppid);
    }
    const cwd = root.attribution?.path;
    requireObservation(root.attribution?.kind === 'cwd' && typeof cwd === 'string' &&
      resolve(cwd) === cwd && (cwd === assignedWorktree || cwd.startsWith(assignedWorktree + sep)),
    'original process is not attributed to the assigned worktree');
  }

  // Retain every original PID. A moved process, zombie or reused PID still
  // blocks this observation. Only the normal admission gate may approve work.
  const table = spawnSync('/bin/ps', ['-axo', 'pid='], { encoding: 'utf8', timeout: 5_000 });
  requireObservation(!table.error && table.status === 0 && !table.signal && !table.stderr,
    'process table unavailable');
  const rows = table.stdout.trim().split('\n');
  const live = new Set(rows.map(row => Number(row.trim())));
  requireObservation([...live].every(pid => Number.isSafeInteger(pid) && pid > 0) && live.has(process.pid),
    'process table unavailable or incomplete');
  const remaining = [...processes.keys()].filter(pid => live.has(pid));
  // The server inherits the first client's cwd even when later clients
  // belong to other worktrees. This hint never releases the original PID.
  const potentialSharedServers = remaining.filter(pid =>
    /(?:^|\/)biome\s+__run_server(?:\s|$)/u.test(processes.get(pid).command));
  return { status: remaining.length ? 'pids-present' : 'pids-absent', remaining,
    ...(potentialSharedServers.length ? { potentialSharedServers } : {}) };
}

try {
  requireObservation(process.argv.length === 4, 'usage: observe-blocking-pids.mjs <incomplete-run.json> <absolute-worktree>');
  const result = observe(...process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.status === 'pids-present' ? 2 : 0;
} catch (error) {
  process.stderr.write(`${JSON.stringify({ status: 'unavailable', reason: error.message })}\n`);
  process.exitCode = 1;
}
