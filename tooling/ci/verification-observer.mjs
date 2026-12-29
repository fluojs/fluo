import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import { checkOrigins, runnerOrigin, verifyRunnerOutput } from './verification-executions.mjs';
import { bunStamp, checkLogOrigins, commandDigest } from './verification-origin.mjs';
import { checkDiagnostics, ownsTraces, traceRoot } from './verification-files.mjs';
import { buildSource, checkFloorOutput, checkTaskOutputs } from './verification-outputs.mjs';
import { subsequent, termination, withCleanup } from './verification-failure.mjs';

// A reduced runner checkout can execute non-product commands without the
// example. Captures always require the product owner's executable plan.
const product = existsSync(
  new URL('../../integration-apps/react-vite-ssr/tests/verify-background-starter.mjs', import.meta.url),
)
  ? await import('./verification-product.mjs')
  : undefined;

function matchesVitest(report, observed, command) {
  const start = Date.parse(command.startedAt);
  const end = Date.parse(command.finishedAt);
  if (!Number.isSafeInteger(report.startTime) || !(start <= report.startTime && report.startTime <= end)) return false;
  if (
    !observed ||
    report.success !== true ||
    report.numTotalTests !== observed.count ||
    !observed.count ||
    report.numTotalTestSuites !== observed.suiteCount ||
    report.numPassedTestSuites !== observed.suiteCount ||
    report.numFailedTestSuites !== 0 ||
    report.numPendingTestSuites !== 0 ||
    report.numTodoTests !== 0 ||
    report.numFailedTests !== 0 ||
    report.snapshot?.failure === true ||
    !Array.isArray(report.testResults) ||
    report.testResults.length !== observed.modules.length
  )
    return false;
  const skipped = observed.cases.filter((item) => item.status === 'skipped').length;
  if (report.numPendingTests !== skipped || report.numPassedTests !== observed.count - skipped) return false;
  // Native JSON omits Vitest IDs and joins suite names with spaces. Match
  // the complete multiset, including repeated titles in different modules.
  const remaining = new Set(observed.modules.map((module) => join(observed.root, module.file)));
  const actual = [];
  for (const suite of report.testResults) {
    if (
      !Number.isSafeInteger(suite.startTime) ||
      !Number.isFinite(suite.endTime) ||
      suite.startTime < report.startTime ||
      suite.endTime < suite.startTime ||
      suite.endTime > end ||
      !remaining.delete(suite.name) ||
      suite.status !== 'passed' ||
      suite.message ||
      !Array.isArray(suite.assertionResults) ||
      !suite.assertionResults.length
    )
      return false;
    for (const item of suite.assertionResults) {
      if (
        !Array.isArray(item.ancestorTitles) ||
        typeof item.title !== 'string' ||
        !['passed', 'skipped'].includes(item.status) ||
        item.failureMessages?.length
      )
        return false;
      const names = item.title ? [...item.ancestorTitles, item.title] : item.ancestorTitles;
      if (item.fullName !== names.join(' ')) return false;
      actual.push(JSON.stringify([suite.name, names.join(' > '), item.status]));
    }
  }
  const expected = observed.cases.map((item) =>
    JSON.stringify([join(observed.root, item.file), item.name, item.status]),
  );
  return !remaining.size && isDeepStrictEqual(actual.sort(), expected.sort());
}

export function executionReports(task, result, output) {
  const { observations } = result;
  const root = realpathSync(output);
  checkDiagnostics(result, root);
  checkTaskOutputs(result, task.outputs);
  const reports = [];
  const load = (path, expected) => {
    const file = realpathSync(resolve(root, path));
    if (!file.startsWith(`${root}${sep}`)) throw new TypeError('execution report escapes result directory');
    const bytes = readFileSync(file);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (expected && expected !== digest)
      throw new TypeError(`verification execution mismatch: artifact changed ${path}`);
    reports.push({ path, digest });
    return bytes;
  };
  if (task.id === 'build') {
    const { reference } = buildSource(result);
    load(reference.path, reference.digest);
  }
  for (const index of new Set(observations.map((item) => item.index))) {
    const records = observations.filter((item) => item.index === index);
    const origin = runnerOrigin(task.id, index, records);
    load(origin.path, origin.digest);
  }
  checkOrigins({ ...result, reports }, { taskId: task.id, hostRoot: result.root, commands: task.commands });
  for (const [index, { argv }] of task.commands.entries()) {
    const records = observations.filter((item) => item.index === index);
    const nodes = records.filter((item) => item.runner === 'node');
    const raw = readFileSync(join(root, `${task.id === 'host' ? 'host-check' : task.id}-${index}.log`));
    const text = raw.toString('utf8');
    checkFloorOutput(task.commands[index], result.environment?.selected?.node, text);
    if (task.commands[index].executable === 'bun') {
      const actual = bunReport({}, text);
      if (
        records.length !== 1 ||
        !isDeepStrictEqual(records[0].cases, actual.cases) ||
        actual.runtime !== records[0].runtime
      ) {
        throw new TypeError(`verification execution mismatch: Bun inventory ${task.id}`);
      }
    }
    const sidecar = argv.find((arg) => arg.startsWith('--outputFile=/evidence/'));
    if (sidecar) {
      const bytes = load(sidecar.slice('--outputFile=/evidence/'.length));
      const observed = records.find((item) => item.runner === 'vitest');
      if (
        !matchesVitest(JSON.parse(bytes), observed, result.commands[index]) ||
        observed.nativeDigest !== createHash('sha256').update(bytes).digest('hex')
      ) {
        throw new TypeError(`Vitest execution report mismatch: ${task.id}`);
      }
    }
    if (argv.includes('--test-reporter=tap')) {
      const [observed] = nodes;
      const titles = Array.from(text.matchAll(/^ok \d+ - (.+)$/gmu), (match) => match[1]);
      const passed = observed?.cases.filter((item) => item.status === 'passed').length;
      const summaries = [
        ...text.matchAll(
          /^# tests (\d+)\n# suites \d+\n# pass (\d+)\n# fail 0\n# cancelled 0\n# skipped (\d+)\n# todo 0$/gmu,
        ),
      ];
      if (
        !observed ||
        !passed ||
        !isDeepStrictEqual(titles.sort(), observed.cases.map((item) => item.name).sort()) ||
        summaries.length !== 1 ||
        Number(summaries[0][1]) !== observed.count ||
        Number(summaries[0][2]) !== passed ||
        Number(summaries[0][3]) !== observed.count - passed
      ) {
        throw new TypeError(`TAP execution report mismatch: ${task.id}`);
      }
    }
    const capture = argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture';
    const cwd = argv.includes('sandbox:matrix') ? `/tmp/fluo-${task.id}` : '/workspace';
    verifyRunnerOutput(capture ? [] : records, { ...result.commands[index], argv, cwd, owner: `${task.id}:${index}` }, [
      text,
    ]);
    if (capture) {
      const domain = argv[2];
      const directory = `react-product/${domain}`;
      const receipt = JSON.parse(load(`${directory}/${domain}-receipt.json`));
      try {
        if (!product) throw new TypeError('missing product evidence owner');
        product.verifyProduct(receipt, result, {
          root: realpathSync(join(root, directory)),
          domain,
          output: argv[3],
          log: text,
          observations: records,
          command: result.commands[index],
        });
      } catch (cause) {
        throw new TypeError(`product execution report mismatch: ${domain}: ${cause.message}`, { cause });
      }
      for (const artifact of receipt.artifacts) {
        if (
          !/^[a-f0-9]{64}$/u.test(artifact.sha256) ||
          resolve('/', directory, artifact.path) !== `/${directory}/${artifact.path}`
        ) {
          throw new TypeError('invalid execution artifact reference');
        }
        load(`${directory}/${artifact.path}`, artifact.sha256);
      }
    }
    const { stdoutBytes, stderrBytes, command } = result.commands[index];
    const stamp = command.executable === 'bun' ? bunStamp(records[0], command, records[0].root) : '';
    if (
      createHash('sha256').update(raw).digest('hex') !== result.logs[index].digest ||
      stdoutBytes + stderrBytes + Buffer.byteLength(stamp) !== raw.length ||
      !text.endsWith(stamp)
    ) {
      throw new TypeError(`verification execution mismatch: command origin ${task.id}:${index}`);
    }
  }
  checkLogOrigins(result, load);
  return reports;
}

function bunReport(binding, stream) {
  // Bun 1.2.3 predates the JUnit reporter. Each native command owns one
  // file; require its path, named passes and both independent summary counts.
  const text = stripVTControlCharacters(stream);
  const runtime = text.match(/^bun test v(\d+\.\d+\.\d+) /mu)?.[1];
  const file = text.match(/^(.+\.test\.mjs):$/mu)?.[1];
  const count = Number(text.match(/^Ran (\d+) tests? across 1 file/mu)?.[1]);
  const cases = Array.from(text.matchAll(/^\(pass\) (.+?)(?: \[[\d.]+ms\])?$/gmu), ([, id]) => ({
    file,
    id,
    name: id,
    status: 'passed',
  }));
  if (
    !file ||
    !/^\s*0 fail$/mu.test(text) ||
    cases.length !== count ||
    !count ||
    Number(text.match(/^\s*(\d+) pass$/mu)?.[1]) !== count
  ) {
    throw new TypeError('incomplete native Bun execution');
  }
  return {
    ...binding,
    runtime,
    runner: 'bun',
    scope: 'native',
    cases,
    count,
    status: 'passed',
    declared: cases.map((item) => JSON.stringify([item.file, item.id])),
  };
}

export function observeCommand(context, command, run) {
  let child;
  try {
    return observe(context, command, (env) => {
      child = run(env);
      return child;
    });
  } catch (error) {
    const exit = child && termination(child);
    if (exit === undefined) throw error;
    throw subsequent(new Error(`command ${context.binding.index} failed: ${exit}\n${child.stderr ?? ''}`), error);
  }
}

function observe({ suites, binding, root, output }, command, run) {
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
    return finish(
      result,
      result.status === 0
        ? [
            bunReport(
              { ...binding, root: realpathSync(root), commandDigest: commandDigest(command) },
              `${result.stdout ?? ''}${result.stderr ?? ''}`,
            ),
          ]
        : [],
    );
  }
  const directory = mkdtempSync(join(tmpdir(), 'fluo-observe-'));
  return withCleanup(
    () => {
      const nodeScope = suites.find((suite) => suite.runner === 'node')?.scope;
      const vitestFiles = Object.fromEntries(
        suites.filter((suite) => suite.runner === 'vitest').map((suite) => [suite.scope, suite.files]),
      );
      const browserFiles = Object.fromEntries(
        suites
          .filter((suite) => suite.runner === 'playwright')
          .map((suite) => [
            suite.scope,
            suite.scope === 'product' ? product.productSelection(suite.files) : suite.files,
          ]),
      );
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
      const traceDirectory = ownsTraces(command) ? join(output, traceRoot) : undefined;
      if (traceDirectory && existsSync(traceDirectory))
        throw new TypeError('regression traces require a fresh directory');
      const result = run({
        // Node reports physical entry paths, including for a symlinked TMPDIR.
        FLUO_TEST_OBSERVER: JSON.stringify({
          ...binding,
          commandDigest: commandDigest(command),
          directory,
          root: realpathSync(root),
          nodeScope,
          traceDirectory,
          browserFiles,
          vitestFiles,
          nodeOptions: options.join(' '),
          shard: suites[0].shard,
        }),
        NODE_OPTIONS: options.join(' '),
        ...(suites.some((suite) => suite.runner === 'playwright') ? { PW_TEST_REPORTER: reporter } : {}),
      });
      const observations = [];
      for (const name of readdirSync(directory)) {
        if (name === 'selection') continue;
        const report = JSON.parse(readFileSync(join(directory, name), 'utf8'));
        const product = report.scope === 'product' && observations.find((item) => item.scope === 'product');
        if (product) {
          if (report.status !== 'passed') product.status = report.status;
          product.browserRuns.push(...report.browserRuns);
          product.declared.push(...report.declared);
          product.cases.push(...report.cases);
          product.count += report.count;
        } else {
          observations.push(report);
        }
      }
      return finish(result, observations);
    },
    () => rmSync(directory, { recursive: true, force: true }),
  );
}
