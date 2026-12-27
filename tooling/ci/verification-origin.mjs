import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function commandDigest(command) {
  return hash(command);
}

// These fields are checked against the frozen command, worker and task
// independently of the event file. A matching case set alone is not a run.
export function inventoryMarker(report, cases = report.cases) {
  const { attempt, headSha, treeSha, planDigest, taskId, index, root, runtime, commandDigest, commandStartedAt,
    runner, scope, shard, argv, cwd } = report;
  const run = report.browserRuns?.find(item => item.surface === cases[0]?.surface);
  const entries = cases.map(({ file, id, status, reason, name, project, surface, startTime, duration }) =>
    JSON.stringify([file, id, status, reason, name, project, surface, startTime, duration])).sort();
  return hash([attempt, headSha, treeSha, planDigest, taskId, index, root, runtime, commandDigest, commandStartedAt,
    runner, scope, shard, argv, cwd, run, entries, report.selection, report.nativeDigest,
    ...(runner === 'node' ? [report.groups, report.counts, report.next, report.traceDigest] : [])]);
}

export function checkVitestSelection(report) {
  const expected = report.selection;
  const actual = report.cases.map(({ file, id, name }) => JSON.stringify([file, id, name])).sort();
  if (!Array.isArray(expected) || !expected.length || expected.length !== actual.length
    || new Set(expected.map(item => JSON.stringify([item[0], item[1]]))).size !== expected.length
    || expected.map(item => JSON.stringify(item)).sort().some((key, index) => key !== actual[index])) {
    throw new TypeError(`verification execution mismatch: Vitest inventory selection ${report.scope}`);
  }
}

// Every stream has an exact inventory, including the empty set. Do not
// dispatch on what the log claims to contain: a failed test stream must
// never become an opaque install/build log by changing the outer digest.
export function checkRunnerMarkers(records, text, owner) {
  const roles = { node: 'Node', bun: 'Bun', vitest: 'Vitest', playwright: 'Playwright' };
  const observed = new Map();
  for (const [, runner, kind, marker] of text.matchAll(/^# fluo-([\w-]+)-(inventory|origin)\b(.*)$/gmu)) {
    if (!Object.hasOwn(roles, runner) || kind !== (runner === 'bun' ? 'origin' : 'inventory')) {
      throw new TypeError(`verification execution mismatch: unknown runner marker ${runner} ${owner}`);
    }
    if (!observed.has(runner)) observed.set(runner, []);
    observed.get(runner).push(marker);
  }
  for (const [runner, name] of Object.entries(roles)) {
    const expected = records.filter(item => item.runner === runner)
      .map(item => ` ${inventoryMarker(item, runner === 'bun' ? [] : item.cases)}`).sort();
    if (!isDeepStrictEqual(expected, (observed.get(runner) ?? []).sort())) {
      throw new TypeError(`verification execution mismatch: ${name} inventory ${owner}`);
    }
  }
}

export function runtimeFor(result, command) {
  if (command.executable === 'bun') return command.runtimeVersion;
  return result.taskId && result.taskId !== 'host' ? result.environment.selected.node : result.driver.node;
}

export function checkHostDriver(driver, lock, workflow) {
  const locked = driver?.node === `v${lock.node.primary.version}` && driver.platform === 'linux' && driver.arch === 'arm64';
  const local = driver?.node === process.version && driver.platform === process.platform && driver.arch === process.arch;
  if (!locked && (workflow || !local)) throw new TypeError('host integration driver mismatch');
}

export function bunStamp(binding, command, root) {
  const record = { ...binding, commandDigest: commandDigest(command), root,
    runner: 'bun', scope: 'native', runtime: command.runtimeVersion };
  return `\n# fluo-bun-origin ${inventoryMarker(record, [])}\n`;
}

// The parent observes every command, including Bun releases with no custom
// reporter. Keep the command-to-byte binding separate from the raw byte hash.
export function logOrigin(result, index, digest) {
  const { attempt, headSha, treeSha, planDigest, taskId = 'host' } = result;
  const { command, startedAt, finishedAt } = result.commands[index];
  return hash([attempt, headSha, treeSha, planDigest, taskId, index, runtimeFor(result, command), result.driver,
    commandDigest(command), startedAt, finishedAt, digest]);
}

export function checkLogOrigins(result) {
  for (const [index, log] of result.logs.entries()) {
    if (log.origin !== logOrigin(result, index, log.digest)) {
      throw new TypeError(`verification execution mismatch: command origin ${result.taskId ?? 'host'}:${index}`);
    }
  }
}
