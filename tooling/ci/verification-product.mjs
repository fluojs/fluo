import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { domainEvidence, productDomainPlan } from './react-product-acceptance.mjs';
import { verifyRunnerOutput } from './verification-executions.mjs';

function requireChild(ok, label) {
  if (!ok) throw new TypeError(`child execution mismatch: ${label}`);
}

// Only resolve known relative names. The producer's absolute paths describe
// the Linux capture, not where Verify has downloaded those files.
function children({ root, output, artifacts }, notices) {
  const announced = new Map();
  for (const line of notices.split('\n')) {
    if (!line.startsWith('{"kind":"command-evidence"')) continue;
    const notice = JSON.parse(line);
    const path = notice.receipt?.path;
    requireChild(path && !announced.has(path), `duplicate ${path}`);
    announced.set(path, notice);
  }
  const read = (path, reference) => {
    requireChild(reference?.path === join(output, path) && artifacts.has(path)
      && artifacts.get(path) === reference.sha256, path);
    const bytes = readFileSync(join(root, path));
    requireChild(reference.bytes === bytes.length, path);
    return bytes.toString();
  };
  return {
    verify(label, entry, expected) {
      const { evidence } = entry;
      requireChild(entry.close === true || entry.closed === true, label);
      const raw = JSON.parse(read(`${label}.command-receipt.json`, evidence?.receipt));
      requireChild(raw.version === 1 && raw.complete === true && raw.closed === true
        && raw.cancelled === false && raw.forced === false && raw.error === undefined
        && Number.isFinite(raw.duration_ms) && raw.duration_ms >= 0
        && raw.exit_code === expected.exit && raw.signal === expected.signal
        && raw.executable === expected.executable && raw.cwd === expected.cwd
        && isDeepStrictEqual(raw.args, expected.args) && isDeepStrictEqual(raw.env, entry.env), label);
      const path = evidence.receipt.path;
      requireChild(isDeepStrictEqual(announced.get(path), {
        kind: 'command-evidence', receipt: evidence.receipt, exit_code: raw.exit_code,
        signal: raw.signal, closed: true, cancelled: false, duration_ms: raw.duration_ms,
      }), `notice ${label}`);
      announced.delete(path);
      for (const stream of ['stdout', 'stderr', 'log']) {
        requireChild(isDeepStrictEqual(raw[stream], evidence[stream]), `${label} ${stream}`);
      }
      const stdout = read(`${label}.stdout.raw.log`, raw.stdout);
      const stderr = read(`${label}.stderr.raw.log`, raw.stderr);
      const log = read(`${label}.log`, raw.log);
      requireChild(raw.log.bytes === raw.stdout.bytes + raw.stderr.bytes
        && raw.log.sha256 === (entry.logSha256 ?? entry.log.sha256), `log ${label}`);
      return { stdout, stderr, log };
    },
    finish() { requireChild(announced.size === 0, 'unexpected receipt'); },
  };
}

function packedCommands(source, item, observations) {
  const { root, output } = source;
  const ref = item.packagedReceipt;
  const packed = JSON.parse(readFileSync(join(root, ref.path)));
  requireChild(/^[\w-]+$/u.test(packed.attempt) && ref.path === `packed-product/pack-release-${packed.attempt}.json`, 'packed source');
  const owned = children(source, source.stdout);
  for (const entry of [...packed.commands, packed.productionServer]) {
    const label = entry.label ?? 'packed-production-server';
    const cwd = label === 'starter-provision' ? '/workspace' : packed.directory;
    const [executable, ...args] = entry.command;
    requireChild(entry.cwd === cwd && entry.close === true && typeof entry.log === 'string'
      && entry.log === join(output, `packed-product/${label}-${packed.attempt}.log`), label);
    const streams = owned.verify(`packed-product/${label}-${packed.attempt}`, entry,
      { executable, args, cwd, exit: entry.exit, signal: entry.signal });
    const records = observations.filter(report => report.scope === (label === 'starter-tests' ? 'packed' : label.replace('-', ':')));
    verifyRunnerOutput(records, { argv: args, cwd }, [streams.stderr, streams.log]);
  }
  owned.finish();
}

function captureRecords(observations, id) {
  if (id.endsWith('-browser')) return observations.filter(report => report.scope === 'product')
    .map(report => ({ ...report, cases: report.cases.filter(item => item.surface === id) }));
  if (id === 'packed-cold-dev') return observations.filter(report =>
    report.scope.startsWith('starter-') || report.scope.startsWith('matrix:'));
  if (id === 'typegen-tests') return observations.filter(report => report.scope === 'typegen');
  if (id === 'source-http') return observations.filter(report => report.scope === 'workspace');
  return [];
}

export function verifyProduct(receipt, result, { root, domain, output, log, observations }) {
  const { headSha, treeSha, environment } = result;
  const executable = `/opt/node/${environment.selected.node.slice(1)}/bin/node`;
  if (receipt.domain !== domain || receipt.cancellation !== null || receipt.failure !== undefined
    || receipt.runtime?.executable !== executable) throw new TypeError('capture source or cancellation');
  domainEvidence(root, receipt, headSha, treeSha);
  const planned = productDomainPlan(domain, output);
  const complete = item => !item.cancelled && !item.forced && !item.error && !item.cancellation;
  if (!receipt.checks.every(complete) || !receipt.commands.every((item, index) => item.id === planned[index].id
    && item.close === true && item.cancellation === null && isDeepStrictEqual(item.env, planned[index].env))) {
    throw new TypeError('capture configuration or termination');
  }
  const entries = [...receipt.commands];
  if (domain === 'tooling') {
    const ordinary = planned.find(item => item.id === 'ordinary-build');
    const restore = receipt.restoration;
    if (!complete(restore) || !Number.isFinite(restore.elapsedMs) || restore.elapsedMs < 0
      || restore.log.path !== 'deployment-restore.log' || !isDeepStrictEqual(restore.env, ordinary.env)
      || restore.command !== [ordinary.executable, ...ordinary.args].join(' ')) throw new TypeError('deployment restoration');
    planned.push({ ...ordinary, id: 'deployment-restore' });
    entries.push(restore);
  } else if (receipt.restoration.status !== 'not-needed') throw new TypeError('unexpected restoration');

  verifyBrowserResults(root, receipt, observations);
  const source = { root, output, artifacts: new Map(receipt.artifacts.map(file => [file.path, file.sha256])) };
  const owned = children(source, log);
  for (const [index, command] of planned.entries()) {
    const entry = entries[index];
    const streams = owned.verify(command.id, entry, { cwd: '/workspace', args: command.args,
      executable: command.executable === process.execPath ? executable : command.executable, exit: 0, signal: null });
    const cwd = command.id === 'typegen-tests' ? '/workspace/packages/cli'
      : command.id === 'packed-cold-dev' ? `/tmp/fluo-${result.taskId}` : '/workspace';
    verifyRunnerOutput(captureRecords(observations, command.id), { argv: command.args, cwd }, [streams.stderr, streams.log]);
    if (command.id === 'packed-product') packedCommands({ ...source, stdout: streams.stdout }, entry, observations);
  }
  owned.finish();
}

function verifyBrowserResults(root, receipt, observations) {
  const browser = observations.filter(item => item.runner === 'playwright'
    && (item.scope === 'product' || item.scope.startsWith('packed:')));
  const cases = new Map();
  const key = (surface, item) => JSON.stringify([surface, item.file, item.name, item.project, item.status]);
  for (const test of browser.flatMap(item => item.cases)) {
    const identity = key(test.surface, test);
    if (cases.has(identity)) throw new TypeError('duplicate browser execution inventory');
    cases.set(identity, test.id);
  }
  for (const check of receipt.checks.filter(item => item.browserReport)) {
    const report = JSON.parse(readFileSync(join(root, check.browserReport.path)));
    const prefix = check.env.FLUO_RELIABILITY_REPORT ?? '';
    let count = 0;
    const visit = suite => {
      for (const spec of suite.specs ?? []) {
        for (const [index, test] of spec.tests.entries()) {
          const result = test.results[0];
          const file = (prefix ? 'examples/react-vite-ssr/tests/' : 'tests/') + (spec.file ?? suite.file);
          const identity = key(check.id, { file, name: spec.title, project: test.projectName, status: result.status });
          const id = cases.get(identity);
          if (!cases.delete(identity)) throw new TypeError('browser execution inventory');
          // Playwright can merge projects into one JSON spec. Its ID belongs to
          // the first project; the reporter stream binds every project's ID.
          if (!index && (!spec.id || id !== `${prefix}:${spec.id}`)) throw new TypeError('browser execution identity');
          if (spec.ok !== true || result.error || result.errors?.length || result.retry > 0) {
            throw new TypeError('browser result failure');
          }
          count++;
        }
      }
      for (const child of suite.suites ?? []) visit(child);
    };
    visit(report);
    if (report.stats?.expected !== count || report.stats.unexpected !== 0
      || report.stats.flaky !== 0 || report.stats.skipped !== 0) throw new TypeError('browser statistics');
  }
  if (cases.size) throw new TypeError('unexpected browser execution inventory');
}
