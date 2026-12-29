import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fixtureMarker, notice } from './command-capture.mjs';
import { reportFixture } from './browser-reports.mjs';
import { browserTime, instant } from './clock.mjs';
import { domainFixture } from './product-domain.mjs';
import { nextFixture } from './next.mjs';
import { nodeInvocation } from '../verification-node.mjs';
import { buildSource } from '../verification-outputs.mjs';
import { RUNTIME_FLOOR_PLAN } from '../../testing/node-runtime-floor.mjs';
import { bunStamp, commandDigest, commandSource, hostLaunchSource, logOrigin } from '../verification-origin.mjs';

export const fixtureTap =
  'TAP version 13\nok 1 - fixture\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';

export function fixtureInterval(task, index) {
  if (task.hostTime) return { startedAt: task.hostTime, finishedAt: task.hostTime };
  if (task.hostChecks) return { startedAt: instant(index * 5), finishedAt: instant(index * 5 + 5) };
  const owner = task.commands.findIndex(({ argv }) =>
    argv.some(
      (arg) =>
        arg.startsWith('--outputFile=') || ['capture', 'test:browser', 'test:smoke', 'sandbox:matrix'].includes(arg),
    ),
  );
  if (index === owner) return { startedAt: instant(40), finishedAt: instant(800) };
  const start = index < owner ? index + 1 : 810 + index * 5;
  return { startedAt: instant(start), finishedAt: instant(start + (index < owner ? 1 : 5)) };
}
const startTime = Date.parse(instant(80));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const trace = 'process-fix123/driver.log';
const traceBytes = 'synthetic regression trace\n';

function fixtureCases({ files, shard }) {
  const [part, total] = (shard ?? '1/1').split('/').map(Number);
  return files
    .filter((_, offset) => offset % total === part - 1)
    .map((file) => ({ file, name: 'fixture', id: 'fixture', status: 'passed' }));
}

function nativeFixture(report) {
  return {
    startTime,
    success: true,
    numTotalTests: report.count,
    numPassedTests: report.count,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    numFailedTestSuites: 0,
    numPendingTestSuites: 0,
    numTotalTestSuites: report.suiteCount,
    numPassedTestSuites: report.suiteCount,
    testResults: report.modules.map((module) => ({
      name: `/workspace/${module.file}`,
      startTime,
      endTime: startTime + 1,
      status: 'passed',
      assertionResults: [
        { title: 'fixture', fullName: 'fixture', ancestorTitles: [], status: 'passed', failureMessages: [] },
      ],
    })),
  };
}

function directBrowser(plan, suite, cases) {
  const { scope, taskId } = suite;
  const studio = scope === 'studio';
  const benchmark = scope === 'benchmark';
  const surface = scope.replace(':', '-');
  const cwd = studio
    ? '/workspace/packages/studio'
    : benchmark
      ? '/workspace/tooling/benchmarks/react-app-comparison'
      : `/tmp/fluo-${taskId}`;
  const projects = studio ? [''] : benchmark ? ['fluo', 'next', 'react-router', 'tanstack-start'] : ['chrome'];
  const config = benchmark ? 'fixture/playwright.config.mjs' : 'playwright.config.ts';
  const argv = [
    `/opt/node/${plan.environment.lock.node.primary.version}/bin/node`,
    `${cwd}/node_modules/@playwright/test/cli.js`,
    'test',
    studio ? '-c' : '--config',
    config,
  ];
  const run = { argv, cwd, configFile: join(cwd, config), projects, shard: null, surface, ...browserTime(surface) };
  const task = plan.tasks.find((item) => item.id === taskId);
  if (task.commands[suite.index].env?.FLUO_CLI_SANDBOX_DEPENDENCIES === 'fresh') {
    const { startedAt } = fixtureInterval(task, suite.index);
    run.startTime = new Date(Date.parse(startedAt) + (scope === 'matrix:dev' ? 1 : 3)).toISOString();
  }
  run.selection = cases.flatMap((item) =>
    projects.map((project) => [item.file, `:${project}-${item.file}`, item.name, project]),
  );
  return {
    browserRuns: [run],
    cases: cases.flatMap((item) =>
      projects.map((project) => ({
        ...item,
        project,
        surface,
        id: `:${project}-${item.file}`,
        startTime: run.startTime,
        duration: 0,
      })),
    ),
  };
}

export function fixtureLog(plan, id, { index, text, output }) {
  const command = plan.tasks.find((task) => task.id === id)?.commands[index];
  if (command?.argv[0] === 'tooling/testing/node-runtime-floor.mjs') {
    if (command.argv[1] === '--bundle') return '.omo/verification/runtime-floor/runtime-floor-exercise.mjs\n';
    const nodeVersion = plan.environment.lock.node[id === 'build' ? 'primary' : 'floor'].version;
    return JSON.stringify({
      nodeVersion,
      passed: true,
      behaviors: RUNTIME_FLOOR_PLAN.behaviors.map((name) => ({ name, passed: true })),
    });
  }
  if (command?.argv[1] === 'capture') {
    if (!output) return text;
    const domain = command.argv[2];
    const receipt = JSON.parse(readFileSync(join(output, `react-product/${domain}/${domain}-receipt.json`)));
    const children = [...receipt.commands];
    if (domain === 'tooling') children.push(receipt.restoration);
    return children.map((child) => notice(child.evidence)).join('');
  }
  const suites =
    id === 'host'
      ? [{ index, scope: 'host', runner: 'node', files: plan.hostChecks[index].argv.slice(1) }]
      : plan.executions.filter((item) => item.taskId === id && item.index === index);
  return (
    text +
    suites
      .map((suite) => {
        const record = fixtureReport(plan, id, suite);
        if (record.runner === 'vitest' && record.argv.includes('--reporter=json')) {
          record.nativeDigest = digest(JSON.stringify(nativeFixture(record)));
        }
        if (suite.runner === 'bun') {
          return (
            `\nbun test v${command.runtimeVersion} (fixture)\n${suite.files[0]}:\n(pass) fixture\n 1 pass\n 0 fail\nRan 1 test across 1 file.\n` +
            bunStamp(record, command, record.root)
          );
        }
        return (record.next ? `\nℹ Evidence: ${record.next.evidence}\n` : '') + fixtureMarker(record);
      })
      .join('')
  );
}

export function bindFixtureLogs(result, output) {
  if (result.taskId === undefined && !result.reports.some((file) => file.path === 'host-launch.json')) {
    const { reference, bytes } = hostLaunchSource(result);
    result.reports.push(reference);
    if (output) writeFileSync(join(output, reference.path), bytes);
  }
  if (result.taskId === 'build' && !result.reports.length) {
    const { reference, bytes } = buildSource(result);
    result.reports.push(reference);
    if (output) writeFileSync(join(output, reference.path), bytes);
  }
  for (const [index, log] of result.logs.entries()) {
    log.origin = logOrigin(result, index, log.digest);
    const command = result.commands[index];
    if (command.stdoutBytes === undefined) {
      command.stdoutBytes = output ? readFileSync(join(output, log.path)).length : 0;
      if (output && command.command.executable === 'bun') {
        const record = result.observations.find((item) => item.index === index);
        command.stdoutBytes -= Buffer.byteLength(bunStamp(record, command.command, record.root));
      }
      command.stderrBytes = 0;
      const { reference, bytes } = commandSource(result, index);
      result.reports.push(reference);
      if (output) writeFileSync(join(output, reference.path), bytes);
    }
  }
  return result;
}

export function fixtureBuild(plan, archive) {
  const outputs = plan.tasks.find((task) => task.id === 'build')?.outputs ?? [];
  const buildMetadata = {
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    imageKey: plan.environment.imageKey,
    attempt: plan.attempt,
    planDigest: plan.semanticDigest,
    launchDigest: plan.launchDigest,
    buildDirectories: plan.selection.buildDirectories,
    runtime: plan.environment.lock.node.primary.version,
    installationDigest: digest('links'),
    outputDigest: digest('outputs'),
    files: Object.fromEntries(outputs.filter((name) => name !== 'build.json').map((name) => [name, digest(archive)])),
  };
  return { buildMetadata, bytes: `${JSON.stringify(buildMetadata)}\n` };
}

function productFixture(plan, argv, { output, reports, observations }) {
  const [, , domain, directory] = argv;
  const prefix = `react-product/${domain}`;
  const { node, pnpm, platform } = plan.environment.lock;
  const executable = `/opt/node/${node.primary.version}/bin/node`;
  const receipt = domainFixture(join(output, prefix), domain, {
    head: plan.source.headSha,
    tree: plan.source.treeSha,
    output: directory,
    executable,
    observations,
  });
  receipt.runtime = {
    node: `v${node.primary.version}`,
    executable,
    platform: platform.os,
    arch: platform.arch,
    pnpm: pnpm.version,
  };
  receipt.cancellation = null;
  for (const command of [...receipt.commands, ...receipt.checks]) {
    Object.assign(command, { cancellation: null, close: true });
  }
  for (const file of receipt.artifacts) reports.push({ path: `${prefix}/${file.path}`, digest: file.sha256 });
  return receipt;
}

function browserCases(scope, files) {
  const surfaces =
    scope === 'product'
      ? ['ordinary-browser', 'product-browser', 'fault-browser', 'reliability-browser']
      : [scope.replace(':', '-')];
  return surfaces.flatMap((surface) =>
    reportFixture(surface).suites[0].suites.flatMap((suite) =>
      suite.specs.flatMap((spec) =>
        spec.tests.map(({ projectName, results }) => ({
          startTime: results[0].startTime,
          duration: results[0].duration,
          file: files.find((path) => path.endsWith(`/${spec.file}`)),
          surface,
          project: projectName,
          name: spec.title,
          id: `${scope === 'product' ? `/evidence/react-product/tooling/${surface}-report.json` : ''}:${JSON.stringify([spec.file, spec.title, projectName])}`,
          status: 'passed',
        })),
      ),
    ),
  );
}

function fixtureReport(plan, taskId, { index, runner, scope, files, shard }) {
  const task = plan.tasks.find((item) => item.id === taskId);
  const root = task ? '/workspace' : plan.identity.root;
  const command = (task?.commands ?? plan.hostChecks)[index];
  const runtime =
    runner === 'bun' ? command.runtimeVersion : `v${plan.environment.lock.node[task?.runtime ?? 'primary'].version}`;
  const nested = scope === 'product' || scope.startsWith('packed:');
  const initial = nested ? browserCases(scope, files) : fixtureCases({ files, shard });
  const { cases, browserRuns } =
    runner === 'playwright' && !nested
      ? directBrowser(plan, { scope, taskId, index }, initial)
      : { cases: initial, browserRuns: [] };
  const outer = command.argv;
  const argv =
    outer[0] === 'vitest'
      ? outer.slice(1)
      : outer[0] === 'test:verify'
        ? ['run', '--no-file-parallelism']
        : scope === 'workspace'
          ? ['run', 'integration-apps/react-vite-ssr']
          : scope === 'typegen'
            ? ['run', '-c', 'vitest.config.ts', ...files]
            : ['run'];
  const cwd =
    scope === 'workspace'
      ? root
      : scope === 'typegen'
        ? `${root}/packages/cli`
        : scope === 'packed'
          ? '/consumer'
          : `/tmp/fluo-${taskId}`;
  return {
    root,
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    planDigest: plan.semanticDigest,
    runtime,
    commandDigest: commandDigest(command),
    commandStartedAt: fixtureInterval(task ?? plan, index).startedAt,
    ...(taskId === 'host' ? { launchStartedAt: plan.launchTime ?? instant(0) } : { launchDigest: plan.launchDigest }),
    ...(runner === 'node'
      ? {
          optionsMatch: true,
          groups: { declared: [], results: [], count: 0 },
          counts: {
            tests: cases.length,
            passed: cases.length,
            failed: 0,
            skipped: 0,
            todo: 0,
            cancelled: 0,
            suites: 0,
          },
          ...nodeInvocation(command, files, root),
        }
      : {}),
    ...(scope === 'next' ? { next: nextFixture(runtime, plan.attempt).snapshot } : {}),
    ...(command.env?.FLUO_BACKGROUND_EVIDENCE
      ? { traceDigest: digest(JSON.stringify([[trace, digest(traceBytes)]])) }
      : {}),
    ...(runner === 'playwright' ? { browserRuns } : {}),
    ...(runner === 'vitest'
      ? {
          suiteCount: cases.length,
          argv,
          cwd,
          selection: fixtureCases({ files, shard }).map(({ file, id, name }) => [file, id, name]),
        }
      : {}),
    attempt: plan.attempt,
    taskId,
    index,
    runner,
    scope,
    shard,
    count: cases.length,
    cases,
    status: 'passed',
    declared: cases.map(({ file, id }) => JSON.stringify([file, id])),
    modules: cases.map(({ file }) => ({ file, status: 'passed', failedSuites: [] })),
  };
}

// Partition by position, independently of Vitest's shard assignment.
export function executionFixture(plan, taskId, inputDigest, output) {
  const { attempt } = plan;
  const host = taskId === 'host';
  const commands = host ? plan.hostChecks : plan.tasks.find((item) => item.id === taskId).commands;
  const suites = host
    ? plan.hostChecks.map(({ argv }, index) => ({ index, runner: 'node', scope: 'host', files: argv.slice(1) }))
    : plan.executions.filter((item) => item.taskId === taskId);
  const observations = suites.map((suite) => fixtureReport(plan, taskId, suite));
  if (output && observations.some((item) => item.traceDigest)) {
    const path = join(output, 'react-product/runner-regressions', trace);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, traceBytes);
  }
  const next = observations.find((item) => item.scope === 'next');
  const contents = next && nextFixture(next.runtime, attempt).contents;
  const diagnostics = next?.next.files.map(({ name, size, digest }) => {
    const path = `${taskId}-diagnostics/source-1/${name}`;
    if (output) {
      mkdirSync(dirname(join(output, path)), { recursive: true });
      writeFileSync(join(output, path), contents[name]);
    }
    return { path, size, digest };
  });
  const reports = [];
  const put = (path, payload) => {
    const bytes = JSON.stringify(payload);
    if (output) {
      mkdirSync(dirname(join(output, path)), { recursive: true });
      writeFileSync(join(output, path), bytes);
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    reports.push({ path, digest });
    return digest;
  };
  for (const [index, { argv }] of commands.entries()) {
    if (argv.some((arg) => arg.startsWith('--outputFile='))) {
      const report = observations.find((item) => item.index === index);
      report.nativeDigest = put(`${taskId}-vitest.json`, nativeFixture(report));
    }
    if (output && argv[1] === 'capture') {
      const domain = argv[2];
      const offset = reports.length;
      const owned = observations.filter((record) => record.index === index);
      put(
        `react-product/${domain}/${domain}-receipt.json`,
        productFixture(plan, argv, { output, reports, observations: owned }),
      );
      reports.splice(offset, 0, reports.pop());
    }
  }
  const sources = reports.splice(0);
  for (const index of new Set(observations.map((item) => item.index))) {
    put(
      `${taskId}-${index}-events.json`,
      observations.filter((item) => item.index === index),
    );
  }
  reports.push(...sources);
  return {
    attempt,
    observations,
    reports,
    diagnostics,
    inputDigest: inputDigest ?? null,
    ...(host
      ? {
          root: plan.identity.root,
          checkout: plan.identity.root,
          startedAt: plan.launchTime ?? instant(0),
          driver: { node: `v${plan.environment.lock.node.primary.version}`, platform: 'linux', arch: 'arm64' },
        }
      : { stage: 'execution', launchDigest: plan.launchDigest, startedAt: instant(0), completedAt: instant(1000) }),
  };
}
