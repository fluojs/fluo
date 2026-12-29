import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { orderedWithin } from './verification-timing.mjs';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function commandDigest(command) {
  return hash(command);
}

// These fields are checked against the frozen command, worker and task
// independently of the event file. A matching case set alone is not a run.
export function inventoryMarker(report, cases = report.cases) {
  const {
    attempt,
    headSha,
    treeSha,
    planDigest,
    taskId,
    index,
    root,
    runtime,
    commandDigest,
    commandStartedAt,
    runner,
    scope,
    shard,
    argv,
    cwd,
  } = report;
  const run = report.browserRuns?.find((item) => item.surface === cases[0]?.surface);
  const entries = cases
    .map(({ file, id, status, reason, name, project, surface, startTime, duration }) =>
      JSON.stringify([file, id, status, reason, name, project, surface, startTime, duration]),
    )
    .sort();
  return hash([
    attempt,
    headSha,
    treeSha,
    planDigest,
    taskId,
    index,
    root,
    runtime,
    commandDigest,
    commandStartedAt,
    ...(taskId === 'host' ? [report.launchStartedAt] : report.launchDigest ? [report.launchDigest] : []),
    runner,
    scope,
    shard,
    argv,
    cwd,
    run,
    entries,
    report.selection,
    report.nativeDigest,
    ...(runner === 'node' ? [report.groups, report.counts, report.next, report.traceDigest] : []),
  ]);
}

export function checkVitestSelection(report) {
  const expected = report.selection;
  const actual = report.cases.map(({ file, id, name }) => JSON.stringify([file, id, name])).sort();
  if (
    !Array.isArray(expected) ||
    !expected.length ||
    expected.length !== actual.length ||
    new Set(expected.map((item) => JSON.stringify([item[0], item[1]]))).size !== expected.length ||
    expected
      .map((item) => JSON.stringify(item))
      .sort()
      .some((key, index) => key !== actual[index])
  ) {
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
    const expected = records
      .filter((item) => item.runner === runner)
      .map((item) => ` ${inventoryMarker(item, runner === 'bun' ? [] : item.cases)}`)
      .sort();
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
  const locked =
    driver?.node === `v${lock.node.primary.version}` && driver.platform === 'linux' && driver.arch === 'arm64';
  const local =
    driver?.node === process.version && driver.platform === process.platform && driver.arch === process.arch;
  if (!locked && (workflow || !local)) throw new TypeError('host integration driver mismatch');
}

export function bunStamp(binding, command, root) {
  const record = {
    ...binding,
    commandDigest: commandDigest(command),
    root,
    runner: 'bun',
    scope: 'native',
    runtime: command.runtimeVersion,
  };
  return `\n# fluo-bun-origin ${inventoryMarker(record, [])}\n`;
}

// The parent observes every command, including Bun releases with no custom
// reporter. Keep the command-to-byte binding separate from the raw byte hash.
export function logOrigin(result, index, digest) {
  const { attempt, headSha, treeSha, planDigest, taskId = 'host' } = result;
  const { command, startedAt, finishedAt } = result.commands[index];
  return hash([
    attempt,
    headSha,
    treeSha,
    planDigest,
    taskId,
    index,
    runtimeFor(result, command),
    result.driver,
    commandDigest(command),
    startedAt,
    finishedAt,
    digest,
  ]);
}

const byteDigest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function hostLaunchSource({ attempt, headSha, treeSha, planDigest, startedAt, laneReview }) {
  const bytes = JSON.stringify({ version: 1, attempt, headSha, treeSha, planDigest, startedAt, laneReview });
  return { bytes, reference: { path: 'host-launch.json', digest: byteDigest(bytes) } };
}

// Split jobs have no common host launch. A local receipt always does, even
// when its consumer rebuilt the semantic plan without invocation metadata.
export function checkLocalLaunch(host, tasks, expected) {
  const { digest } = hostLaunchSource(host).reference;
  if ((expected !== undefined && expected !== digest) || tasks.some((task) => task.launchDigest !== digest)) {
    throw new TypeError('verification execution mismatch: local launch attempt');
  }
}

// This is a worker original, not another field on the replaceable log
// reference. Only the process that observed termination writes it.
export function commandSource(result, index) {
  const { attempt, headSha, treeSha, planDigest, taskId = 'host', driver } = result;
  const { command, startedAt, finishedAt, exitCode, signal, spawnError, stdoutBytes, stderrBytes } =
    result.commands[index];
  const { path, digest } = result.logs[index];
  const pnpm = command.executable === 'pnpm' ? result.environment.selected.pnpm : undefined;
  const launchDigest = taskId === 'host' ? hostLaunchSource(result).reference.digest : result.launchDigest;
  const bytes = JSON.stringify({
    version: 1,
    attempt,
    headSha,
    treeSha,
    planDigest,
    taskId,
    index,
    launchDigest,
    command,
    runtime: runtimeFor(result, command),
    pnpm,
    driver,
    startedAt,
    finishedAt,
    exitCode,
    signal,
    spawnError,
    log: { path, digest, stdoutBytes, stderrBytes },
  });
  return { bytes, reference: { path: `${taskId}-${index}-command.json`, digest: byteDigest(bytes) } };
}

export function recordCommandLog(result, index, { output, child, stamp = '' }) {
  const { stdout, stderr } = child;
  const path = `${result.taskId ?? 'host-check'}-${index}.log`;
  const content = Buffer.concat([
    stdout ?? Buffer.alloc(0),
    stderr ?? Buffer.alloc(0),
    Buffer.from((child.error?.message ?? '') + stamp),
  ]);
  const digest = byteDigest(content);
  result.logs.push({ path, digest, commandIndex: index, origin: logOrigin(result, index, digest) });
  const { bytes, reference } = commandSource(result, index);
  writeFileSync(join(output, path), content, { flag: 'wx' });
  writeFileSync(join(output, reference.path), bytes, { flag: 'wx' });
}

function matchesSource({ bytes, reference }, result, load) {
  return load
    ? load(reference.path).equals(Buffer.from(bytes))
    : isDeepStrictEqual(
        result.reports.filter((item) => item.path === reference.path),
        [reference],
      );
}

export function checkLogOrigins(result, load) {
  if (result.logs.length !== result.commands.length) {
    throw new TypeError(`verification execution mismatch: command count ${result.taskId ?? 'host'}`);
  }
  if (
    result.taskId === undefined &&
    (!orderedWithin(result.startedAt, result.commands.at(-1)?.finishedAt, result.commands) ||
      !matchesSource(hostLaunchSource(result), result, load))
  ) {
    throw new TypeError('verification execution mismatch: host launch');
  }
  for (const [index, log] of result.logs.entries()) {
    const { stdoutBytes, stderrBytes, startedAt, finishedAt } = result.commands[index];
    if (
      !matchesSource(commandSource(result, index), result, load) ||
      log.origin !== logOrigin(result, index, log.digest) ||
      !orderedWithin(startedAt, finishedAt, []) ||
      ![stdoutBytes, stderrBytes].every((size) => Number.isSafeInteger(size) && size >= 0)
    ) {
      throw new TypeError(`verification execution mismatch: command origin ${result.taskId ?? 'host'}:${index}`);
    }
  }
  if (
    result.taskId === undefined &&
    (!result.observations.length || result.observations.some((report) => report.launchStartedAt !== result.startedAt))
  ) {
    throw new TypeError('verification execution mismatch: host launch in reporter');
  }
}
