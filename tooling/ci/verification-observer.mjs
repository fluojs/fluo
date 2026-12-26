import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import { checkOrigins, caseInventory, runnerOrigin } from './verification-executions.mjs';

// A reduced runner checkout can execute non-product commands without the
// example. Captures always require the product owner's executable plan.
const product = existsSync(new URL('../../examples/react-vite-ssr/tests/verify-background-starter.mjs', import.meta.url))
  ? await import('./react-product-acceptance.mjs') : undefined;

function verifyProduct(receipt, result, { root, domain, output }) {
  const { headSha, treeSha, observations, environment } = result;
  const executable = `/opt/node/${environment.selected.node.slice(1)}/bin/node`;
  if (!product || receipt.domain !== domain || receipt.cancellation !== null || receipt.failure !== undefined
    || receipt.runtime?.executable !== executable) throw new TypeError('capture source or cancellation');
  product.domainEvidence(root, receipt, headSha, treeSha);
  const planned = product.productDomainPlan(domain, output);
  const complete = item => !item.cancelled && !item.forced && !item.error && !item.cancellation;
  if (!receipt.checks.every(complete) || !receipt.commands.every((item, index) => item.id === planned[index].id
    && item.close === true && item.cancellation === null && isDeepStrictEqual(item.env, planned[index].env))) {
    throw new TypeError('capture configuration or termination');
  }
  if (domain === 'tooling') {
    const ordinary = planned.find(item => item.id === 'ordinary-build');
    const restore = receipt.restoration;
    if (!complete(restore) || !Number.isFinite(restore.elapsedMs) || restore.elapsedMs < 0
      || restore.log.path !== 'deployment-restore.log' || !isDeepStrictEqual(restore.env, ordinary.env)
      || restore.command !== [ordinary.executable, ...ordinary.args].join(' ')) throw new TypeError('deployment restoration');
  } else if (receipt.restoration.status !== 'not-needed') throw new TypeError('unexpected restoration');

  const native = [];
  const visit = (suite, surface) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        native.push(JSON.stringify([surface, basename(spec.file ?? suite.file), spec.title, test.projectName, test.results[0].status]));
      }
    }
    for (const child of suite.suites ?? []) visit(child, surface);
  };
  for (const check of receipt.checks) {
    if (check.browserReport) visit(JSON.parse(readFileSync(join(root, check.browserReport.path))), check.id);
  }
  const browser = observations.filter(item => item.runner === 'playwright'
    && (item.scope === 'product' || item.scope.startsWith('packed:')));
  const cases = browser.flatMap(item => item.cases.map(test =>
    JSON.stringify([test.surface, basename(test.file), test.name, test.project, test.status])));
  if (!isDeepStrictEqual(cases.sort(), native.sort())) throw new TypeError('browser execution inventory');
}

function matchesVitest(report, observed, command) {
  const start = Date.parse(command.startedAt);
  const end = Date.parse(command.finishedAt);
  if (!Number.isSafeInteger(report.startTime) || !(start <= report.startTime && report.startTime <= end)) return false;
  if (!observed || report.success !== true || report.numTotalTests !== observed.count || !observed.count
    || report.numTotalTestSuites !== observed.suiteCount || report.numPassedTestSuites !== observed.suiteCount
    || report.numFailedTestSuites !== 0 || report.numPendingTestSuites !== 0 || report.numTodoTests !== 0
    || report.numFailedTests !== 0 || report.snapshot?.failure === true
    || !Array.isArray(report.testResults) || report.testResults.length !== observed.modules.length) return false;
  const skipped = observed.cases.filter(item => item.status === 'skipped').length;
  if (report.numPendingTests !== skipped || report.numPassedTests !== observed.count - skipped) return false;
  // Native JSON omits Vitest IDs and joins suite names with spaces. Match
  // the complete multiset, including repeated titles in different modules.
  const remaining = new Set(observed.modules.map(module => join(observed.root, module.file)));
  const actual = [];
  for (const suite of report.testResults) {
    if (!Number.isSafeInteger(suite.startTime) || !Number.isFinite(suite.endTime)
      || suite.startTime < report.startTime || suite.endTime < suite.startTime || suite.endTime > end
      || !remaining.delete(suite.name) || suite.status !== 'passed' || suite.message
      || !Array.isArray(suite.assertionResults) || !suite.assertionResults.length) return false;
    for (const item of suite.assertionResults) {
      if (!Array.isArray(item.ancestorTitles) || typeof item.title !== 'string'
        || !['passed', 'skipped'].includes(item.status) || item.failureMessages?.length) return false;
      const names = item.title ? [...item.ancestorTitles, item.title] : item.ancestorTitles;
      if (item.fullName !== names.join(' ')) return false;
      actual.push(JSON.stringify([suite.name, names.join(' > '), item.status]));
    }
  }
  const expected = observed.cases.map(item => JSON.stringify([join(observed.root, item.file), item.name, item.status]));
  return !remaining.size && isDeepStrictEqual(actual.sort(), expected.sort());
}

export function executionReports(task, result, output) {
  const { observations } = result;
  const root = realpathSync(output);
  const reports = [];
  const load = (path, expected) => {
    const file = realpathSync(resolve(root, path));
    if (!file.startsWith(`${root}${sep}`)) throw new TypeError('execution report escapes result directory');
    const bytes = readFileSync(file);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (expected && expected !== digest) throw new TypeError(`verification execution mismatch: artifact changed ${path}`);
    reports.push({ path, digest });
    return bytes;
  };
  for (const index of new Set(observations.map(item => item.index))) {
    const records = observations.filter(item => item.index === index);
    const origin = runnerOrigin(task.id, index, records);
    load(origin.path, origin.digest);
  }
  checkOrigins({ ...result, reports }, { taskId: task.id, hostRoot: result.root, commands: task.commands });
  for (const [index, { argv }] of task.commands.entries()) {
    const records = observations.filter(item => item.index === index);
    const nodes = records.filter(item => item.runner === 'node');
    const log = () => readFileSync(join(root, `${task.id === 'host' ? 'host-check' : task.id}-${index}.log`), 'utf8');
    if (task.commands[index].executable === 'bun') {
      const actual = bunReport({}, log());
      if (records.length !== 1 || caseInventory(records[0].cases) !== caseInventory(actual.cases)) {
        throw new TypeError(`verification execution mismatch: Bun inventory ${task.id}`);
      }
    }
    if (argv[0] === 'vitest' || argv[0] === 'test:verify' && argv.length === 1) {
      const inventories = Array.from(log().matchAll(/^# fluo-vitest-inventory (.+)$/gmu), match => match[1]);
      const expected = records.filter(item => item.runner === 'vitest').map(item => caseInventory(item.cases));
      if (expected.length !== 1 || !isDeepStrictEqual(inventories, expected)) {
        throw new TypeError(`verification execution mismatch: Vitest inventory ${task.id}`);
      }
    }
    if (nodes.length || argv.includes('--test-reporter=tap')) {
      const text = log();
      if (argv.includes('--test-reporter=tap')) {
        const [observed] = nodes;
        const titles = Array.from(text.matchAll(/^ok \d+ - (.+)$/gmu), match => match[1]);
        const passed = observed?.cases.filter(item => item.status === 'passed').length;
        const summaries = [...text.matchAll(/^# tests (\d+)\n# suites \d+\n# pass (\d+)\n# fail 0\n# cancelled 0\n# skipped (\d+)\n# todo 0$/gmu)];
        if (!observed || !passed || !isDeepStrictEqual(titles.sort(), observed.cases.map(item => item.name).sort())
          || summaries.length !== 1 || Number(summaries[0][1]) !== observed.count
          || Number(summaries[0][2]) !== passed || Number(summaries[0][3]) !== observed.count - passed) {
          throw new TypeError(`TAP execution report mismatch: ${task.id}`);
        }
      }
      const inventories = Array.from(text.matchAll(/^# fluo-node-inventory (.+)$/gmu), match => match[1]);
      if (!isDeepStrictEqual(inventories.sort(), nodes.map(item => caseInventory(item.cases)).sort())) {
        throw new TypeError(`verification execution mismatch: Node inventory ${task.id}`);
      }
    }
    const sidecar = argv.find(arg => arg.startsWith('--outputFile=/evidence/'));
    if (sidecar) {
      const bytes = load(sidecar.slice('--outputFile=/evidence/'.length));
      const observed = observations.find(item => item.index === index && item.runner === 'vitest');
      if (!matchesVitest(JSON.parse(bytes), observed, result.commands[index])
        || observed.nativeDigest !== createHash('sha256').update(bytes).digest('hex')) {
        throw new TypeError(`Vitest execution report mismatch: ${task.id}`);
      }
    }
    if (argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture') {
      const domain = argv[2];
      const directory = `react-product/${domain}`;
      const receipt = JSON.parse(load(`${directory}/${domain}-receipt.json`));
      try {
        verifyProduct(receipt, result, { root: realpathSync(join(root, directory)), domain, output: argv[3] });
      } catch (cause) {
        throw new TypeError(`product execution report mismatch: ${domain}: ${cause.message}`, { cause });
      }
      for (const artifact of receipt.artifacts) {
        if (!/^[a-f0-9]{64}$/u.test(artifact.sha256) || resolve('/', directory, artifact.path) !== `/${directory}/${artifact.path}`) {
          throw new TypeError('invalid execution artifact reference');
        }
        load(`${directory}/${artifact.path}`, artifact.sha256);
      }
    }
  }
  return reports;
}

function bunReport(binding, stderr) {
  // Bun 1.2.3 predates the JUnit reporter. Each native command owns one
  // file; require its path, named passes and both independent summary counts.
  const text = stripVTControlCharacters(stderr);
  const file = text.match(/^(.+\.test\.mjs):$/mu)?.[1];
  const count = Number(text.match(/^Ran (\d+) tests? across 1 file/mu)?.[1]);
  const cases = Array.from(text.matchAll(/^\(pass\) (.+?)(?: \[[\d.]+ms\])?$/gmu),
    ([, id]) => ({ file, id, name: id, status: 'passed' }));
  if (!file || !/^\s*0 fail$/mu.test(text) || cases.length !== count || !count || Number(text.match(/^\s*(\d+) pass$/mu)?.[1]) !== count) {
    throw new TypeError('incomplete native Bun execution');
  }
  return { ...binding, runner: 'bun', scope: 'native', cases, count, status: 'passed',
    declared: cases.map(item => JSON.stringify([item.file, item.id])) };
}

export function observeCommand({ suites, binding, root, output }, command, run) {
  if (!suites.length) return { result: run({}), observations: [] };
  const finish = (result, observations) => {
    if (output && observations.length) {
      const { path } = runnerOrigin(binding.taskId, binding.index, observations);
      writeFileSync(join(output, path), JSON.stringify(observations), { flag: 'wx' });
    }
    return { result, observations };
  };
  if (command.executable === 'bun') {
    const result = run({});
    return finish(result, result.status === 0 ? [bunReport({ ...binding, root: realpathSync(root) }, result.stderr)] : []);
  }
  const directory = mkdtempSync(join(tmpdir(), 'fluo-observe-'));
  try {
    const nodeScope = suites.find(suite => suite.runner === 'node')?.scope;
    const reporter = join(import.meta.dirname, 'verification-reporter.mjs');
    const options = [`--import=${reporter}`];
    if (nodeScope) {
      options.push(`--test-reporter=${join(import.meta.dirname, 'verification-node-reporter.mjs')}`);
      if (command.argv.includes('--test-reporter=tap')) {
        // Keep TAP on stdout. Node fsyncs file destinations (even /dev/null)
        // on close; the runner retains stderr alongside stdout in its log.
        options.push('--test-reporter-destination=stderr', '--test-reporter-destination=stdout');
      }
    }
    const result = run({
      // Node reports physical entry paths, including for a symlinked TMPDIR.
      FLUO_TEST_OBSERVER: JSON.stringify({ ...binding, directory, root: realpathSync(root), nodeScope, nodeOptions: options.join(' '), shard: suites[0].shard }),
      NODE_OPTIONS: options.join(' '),
      ...(suites.some(suite => suite.runner === 'playwright') ? { PW_TEST_REPORTER: reporter } : {}),
    });
    const observations = [];
    for (const name of readdirSync(directory)) {
      const report = JSON.parse(readFileSync(join(directory, name), 'utf8'));
      const sidecar = command.argv.find(arg => arg.startsWith('--outputFile=/evidence/'));
      if (result.status === 0 && report.runner === 'vitest' && sidecar) {
        const bytes = readFileSync(join(output, sidecar.slice('--outputFile=/evidence/'.length)));
        report.nativeDigest = createHash('sha256').update(bytes).digest('hex');
      }
      const product = report.scope === 'product' && observations.find(item => item.scope === 'product');
      if (product) {
        if (report.status !== 'passed') product.status = report.status;
        product.declared.push(...report.declared);
        product.cases.push(...report.cases);
        product.count += report.count;
      } else {
        observations.push(report);
      }
    }
    return finish(result, observations);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
