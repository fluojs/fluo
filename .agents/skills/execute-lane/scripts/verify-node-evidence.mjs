import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkExclusions, checkNodeInvocation, nodeExclusion } from '../../../../tooling/ci/verification-node.mjs';
import { checkRunnerMarkers, commandDigest } from '../../../../tooling/ci/verification-origin.mjs';
import { nodeSuiteFiles } from './focused-companions.mjs';

export const verify = { executable: 'pnpm', argv: ['verify'] };

// A fallback needs its own run, not the ordinary verify log under a new name.
export function assertDistinctSuites(checks) {
  const commands = new Set();
  const logs = new Set();
  for (const { command, log } of checks) {
    if (command !== 'pnpm test:node' && command !== 'pnpm verify') continue;
    const { dev, ino } = statSync(log, { bigint: true });
    const file = `${dev}:${ino}`;
    if (commands.has(command) || logs.has(file)) throw new TypeError('duplicate suite or log in review input');
    commands.add(command);
    logs.add(file);
  }
}

export function externalLog(root, path, fresh = false) {
  if (!isAbsolute(path)) { throw new TypeError('Expected an absolute log path outside the checkout'); }
  const target = fresh ? join(realpathSync(dirname(path)), basename(path)) : realpathSync(path);
  if (target === root || target.startsWith(`${root}${sep}`)) {
    throw new TypeError('Expected a log path outside the checkout');
  }
  return target;
}

// Ordinary command output is deliverable but makes no Node claim. Once a
// report claims an observation, never downgrade stale evidence to plain text.
export function verifyNodeCoverage(bytes, root, { head, work, log }) {
  let report;
  try {
    report = JSON.parse(bytes);
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  if (!Object.hasOwn(report ?? {}, 'node')) return false;
  externalLog(root, log);
  try {
    const { node, output, exitCode, signal } = report;
    if (!isAbsolute(root) || exitCode !== 0 || signal !== null || node?.runner !== 'node' || node.scope !== 'root'
      || node.status !== 'passed' || node.root !== root || node.headSha !== head || node.attempt !== work
      || node.commandDigest !== commandDigest(verify) || !node.counts.passed
      || !isDeepStrictEqual([...new Set(node.cases.map(item => item.file))].sort(), nodeSuiteFiles(root, head))) {
      throw new TypeError('Incomplete or stale execution');
    }
    checkNodeInvocation(node, { executable: 'pnpm', argv: ['test:node'] }, root);
    checkRunnerMarkers([node], output.split('\n').filter(line => line.startsWith('# fluo-node-')).join('\n'), 'verify');
    // The CI reporter supplies the boolean opt-in skip's reason on Linux only.
    for (const item of node.cases) {
      if (item.status === 'skipped' && item.reason === undefined) { item.reason = nodeExclusion(item); }
    }
    checkExclusions(node);
    return true;
  } catch (cause) {
    throw new TypeError(`Invalid pnpm verify Node evidence: ${cause.message}`, { cause });
  }
}
