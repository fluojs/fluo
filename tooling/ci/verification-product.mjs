import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { browserFiles, domainEvidence, productDomainPlan } from './react-product-acceptance.mjs';
import { verifyBrowserResults } from './verification-playwright.mjs';
import { checkProductFiles } from './verification-product-files.mjs';
import { checkRunnerMarkers } from './verification-origin.mjs';
import { verifyRunnerOutput } from './verification-executions.mjs';
import { orderedWithin } from './verification-timing.mjs';

export function productSelection(files) {
  return Object.fromEntries(
    Object.entries(browserFiles)
      .filter(([surface]) => surface.endsWith('-browser') && surface !== 'soak-browser')
      .map(([surface, specs]) => [surface, files.filter((path) => specs.some((spec) => path.endsWith(`/${spec}`)))]),
  );
}

function requireChild(ok, label) {
  if (!ok) throw new TypeError(`child execution mismatch: ${label}`);
}

// Only resolve known relative names. The producer's absolute paths describe
// the Linux capture, not where Verify has downloaded those files.
function children({ root, output, artifacts, command }, notices) {
  const announced = new Map();
  const intervals = [];
  for (const line of notices.split('\n')) {
    if (!line.startsWith('{"kind":"command-evidence"')) continue;
    const notice = JSON.parse(line);
    const path = notice.receipt?.path;
    requireChild(path && !announced.has(path), `duplicate ${path}`);
    announced.set(path, notice);
  }
  const read = (path, reference) => {
    requireChild(
      reference?.path === join(output, path) && artifacts.has(path) && artifacts.get(path) === reference.sha256,
      path,
    );
    const bytes = readFileSync(join(root, path));
    requireChild(reference.bytes === bytes.length, path);
    return bytes.toString();
  };
  return {
    verify(label, entry, expected) {
      const { evidence } = entry;
      requireChild(entry.close === true || entry.closed === true, label);
      const raw = JSON.parse(read(`${label}.command-receipt.json`, evidence?.receipt));
      requireChild(
        raw.version === 1 &&
          raw.complete === true &&
          raw.closed === true &&
          raw.cancelled === false &&
          raw.forced === false &&
          raw.error === undefined &&
          Number.isFinite(raw.duration_ms) &&
          raw.duration_ms >= 0 &&
          raw.exit_code === expected.exit &&
          raw.signal === expected.signal &&
          raw.executable === expected.executable &&
          raw.cwd === expected.cwd &&
          isDeepStrictEqual(raw.args, expected.args) &&
          isDeepStrictEqual(raw.env, entry.env),
        label,
      );
      const owner = expected.parent ?? command;
      requireChild(orderedWithin(owner.startedAt, owner.finishedAt, [raw]), `interval ${label}`);
      if (!expected.parent) intervals.push(raw);
      const path = evidence.receipt.path;
      requireChild(
        isDeepStrictEqual(announced.get(path), {
          kind: 'command-evidence',
          receipt: evidence.receipt,
          exit_code: raw.exit_code,
          signal: raw.signal,
          closed: true,
          cancelled: false,
          duration_ms: raw.duration_ms,
        }),
        `notice ${label}`,
      );
      announced.delete(path);
      for (const stream of ['stdout', 'stderr', 'log']) {
        requireChild(isDeepStrictEqual(raw[stream], evidence[stream]), `${label} ${stream}`);
      }
      const stdout = read(`${label}.stdout.raw.log`, raw.stdout);
      checkRunnerMarkers([], stdout, label);
      const stderr = read(`${label}.stderr.raw.log`, raw.stderr);
      const log = read(`${label}.log`, raw.log);
      requireChild(
        raw.log.bytes === raw.stdout.bytes + raw.stderr.bytes &&
          raw.log.sha256 === (entry.logSha256 ?? entry.log.sha256),
        `log ${label}`,
      );
      return { stdout, stderr, log, startedAt: raw.startedAt, finishedAt: raw.finishedAt };
    },
    finish() {
      requireChild(announced.size === 0, 'unexpected receipt');
      requireChild(orderedWithin(command.startedAt, command.finishedAt, intervals), 'interval or order');
    },
  };
}

function packedCommands(source, item, observations) {
  const { root, output } = source;
  const ref = item.packagedReceipt;
  const packed = JSON.parse(readFileSync(join(root, ref.path)));
  requireChild(
    /^[\w-]+$/u.test(packed.attempt) && ref.path === `packed-product/pack-release-${packed.attempt}.json`,
    'packed source',
  );
  const owned = children(source, source.stdout);
  const verify = (entry, label, parent) => {
    const cwd = label === 'starter-provision' ? '/workspace' : packed.directory;
    const [executable, ...args] = entry.command;
    requireChild(
      entry.cwd === cwd &&
        entry.close === true &&
        typeof entry.log === 'string' &&
        entry.log === join(output, `packed-product/${label}-${packed.attempt}.log`),
      label,
    );
    const streams = owned.verify(`packed-product/${label}-${packed.attempt}`, entry, {
      executable,
      args,
      cwd,
      exit: entry.exit,
      signal: entry.signal,
      parent,
    });
    const records = observations.filter(
      (report) => report.scope === (label === 'starter-tests' ? 'packed' : label.replace('-', ':')),
    );
    verifyRunnerOutput(
      records,
      { argv: args, cwd, surface: label, startedAt: streams.startedAt, finishedAt: streams.finishedAt },
      [streams.stderr, streams.log],
    );
    return streams;
  };
  for (const entry of packed.commands) {
    if (entry.label === 'packed-production') {
      const server = verify(packed.productionServer, 'packed-production-server');
      verify(entry, entry.label, server);
    } else {
      verify(entry, entry.label);
    }
  }
  owned.finish();
  return packed;
}

function captureRecords(observations, id) {
  if (id.endsWith('-browser'))
    return observations
      .filter((report) => report.scope === 'product')
      .map((report) => ({
        ...report,
        cases: report.cases.filter((item) => item.surface === id),
        browserRuns: report.browserRuns.filter((item) => item.surface === id),
      }));
  if (id === 'packed-cold-dev')
    return observations.filter((report) => report.scope.startsWith('starter-') || report.scope.startsWith('matrix:'));
  if (id === 'typegen-tests') return observations.filter((report) => report.scope === 'typegen');
  if (id === 'source-http') return observations.filter((report) => report.scope === 'workspace');
  return [];
}

export function verifyProduct(receipt, result, { root, domain, output, log, observations, command: parent }) {
  const { headSha, treeSha, environment } = result;
  const executable = checkProductRuntime(receipt, environment);
  if (
    receipt.domain !== domain ||
    receipt.cancellation !== null ||
    receipt.failure !== undefined ||
    observations.some((item) => item.browserRuns?.some((run) => run.argv[0] !== executable))
  ) {
    throw new TypeError('capture source or cancellation');
  }
  domainEvidence(root, receipt, headSha, treeSha);
  const planned = productDomainPlan(domain, output);
  const complete = (item) => !item.cancelled && !item.forced && !item.error && !item.cancellation;
  if (
    !receipt.checks.every(complete) ||
    !receipt.commands.every(
      (item, index) =>
        item.id === planned[index].id &&
        item.close === true &&
        item.cancellation === null &&
        isDeepStrictEqual(item.env, planned[index].env),
    )
  ) {
    throw new TypeError('capture configuration or termination');
  }
  const entries = [...receipt.commands];
  if (domain === 'tooling') {
    const ordinary = planned.find((item) => item.id === 'ordinary-build');
    const restore = receipt.restoration;
    if (
      !complete(restore) ||
      !Number.isFinite(restore.elapsedMs) ||
      restore.elapsedMs < 0 ||
      restore.log.path !== 'deployment-restore.log' ||
      !isDeepStrictEqual(restore.env, ordinary.env) ||
      restore.command !== [ordinary.executable, ...ordinary.args].join(' ')
    )
      throw new TypeError('deployment restoration');
    planned.push({ ...ordinary, id: 'deployment-restore' });
    entries.push(restore);
  } else if (receipt.restoration.status !== 'not-needed') throw new TypeError('unexpected restoration');

  verifyBrowserResults(root, receipt, observations);
  const source = {
    root,
    output,
    command: parent,
    artifacts: new Map(receipt.artifacts.map((file) => [file.path, file.sha256])),
  };
  const owned = children(source, log);
  let packed;
  for (const [index, command] of planned.entries()) {
    const entry = entries[index];
    const streams = owned.verify(command.id, entry, {
      cwd: '/workspace',
      args: command.args,
      executable: command.executable === process.execPath ? executable : command.executable,
      exit: 0,
      signal: null,
    });
    const cwd =
      command.id === 'typegen-tests'
        ? '/workspace/packages/cli'
        : command.id === 'packed-cold-dev'
          ? `/tmp/fluo-${result.taskId}`
          : '/workspace';
    verifyRunnerOutput(
      captureRecords(observations, command.id),
      {
        argv: command.args,
        cwd,
        owner: command.id,
        surface: command.browserReport ? command.id : undefined,
        startedAt: streams.startedAt,
        finishedAt: streams.finishedAt,
      },
      [streams.stderr, streams.log],
    );
    if (command.id === 'packed-product')
      packed = packedCommands({ ...source, command: streams, stdout: streams.stdout }, entry, observations);
  }
  owned.finish();
  if (packed) {
    requireChild(
      packed.productionServer.command[0] === executable && packed.commands[0].command[0] === executable,
      'packed Node runtime',
    );
  }
  checkProductFiles(receipt, planned, { root, output, packed });
}

export function checkProductRuntime(receipt, environment) {
  const { node, pnpm } = environment.selected;
  const executable = `/opt/node/${node.slice(1)}/bin/node`;
  if (
    !isDeepStrictEqual(receipt.runtime, { executable, node, pnpm, platform: environment.os, arch: environment.arch })
  ) {
    throw new TypeError('capture runtime mismatch');
  }
  return executable;
}
