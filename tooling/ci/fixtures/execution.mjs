import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { caseInventory } from '../verification-executions.mjs';
import { reportFixture } from './browser-reports.mjs';
import { domainFixture } from './product-domain.mjs';

export const fixtureTap = 'TAP version 13\nok 1 - fixture\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';

export const fixtureInterval = { startedAt: '2026-09-14T00:00:00.000Z', finishedAt: '2026-09-14T00:00:01.000Z' };
const startTime = Date.parse(fixtureInterval.startedAt);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function fixtureCases({ files, shard }) {
  const [part, total] = (shard ?? '1/1').split('/').map(Number);
  return files.filter((_, offset) => offset % total === part - 1)
    .map(file => ({ file, name: 'fixture', id: 'fixture', status: 'passed' }));
}

export function fixtureLog(plan, id, index, text) {
  const suites = id === 'host' ? [{ runner: 'node', files: plan.hostChecks[index].argv.slice(1) }]
    : plan.executions.filter(item => item.taskId === id && item.index === index);
  return text + suites.map(suite => {
    if (suite.runner === 'bun') return `\n${suite.files[0]}:\n(pass) fixture\n 1 pass\n 0 fail\nRan 1 test across 1 file.\n`;
    if (suite.runner === 'node' || suite.runner === 'vitest' && suite.scope === 'workspace') {
      return `\n# fluo-${suite.runner}-inventory ${caseInventory(fixtureCases(suite))}\n`;
    }
    return '';
  }).join('');
}

export function fixtureBuild(plan, archive) {
  const outputs = plan.tasks.find(task => task.id === 'build')?.outputs ?? [];
  const buildMetadata = { headSha: plan.source.headSha, treeSha: plan.source.treeSha, imageKey: plan.environment.imageKey,
    attempt: plan.attempt, planDigest: plan.semanticDigest, buildDirectories: plan.selection.buildDirectories,
    runtime: plan.environment.lock.node.primary.version, installationDigest: digest('links'), outputDigest: digest('outputs'),
    files: Object.fromEntries(outputs.filter(name => name !== 'build.json').map(name => [name, digest(archive)])) };
  return { buildMetadata, bytes: `${JSON.stringify(buildMetadata)}\n` };
}

function productFixture(plan, argv, output, reports) {
  const [, , domain, directory] = argv;
  const prefix = `react-product/${domain}`;
  const executable = `/opt/node/${plan.environment.lock.node.primary.version}/bin/node`;
  const receipt = domainFixture(join(output, prefix), domain, { head: plan.source.headSha, tree: plan.source.treeSha, output: directory, executable });
  receipt.cancellation = null;
  for (const command of [...receipt.commands, ...receipt.checks]) {
    Object.assign(command, { cancellation: null, close: true });
  }
  if (domain === 'tooling') {
    const { command, env } = receipt.commands.find(item => item.id === 'ordinary-build');
    Object.assign(receipt.restoration, { elapsedMs: 1, command, env });
  }
  for (const file of receipt.artifacts) reports.push({ path: `${prefix}/${file.path}`, digest: file.sha256 });
  return receipt;
}

function browserCases(scope, files) {
  const surfaces = scope === 'product' ? ['ordinary-browser', 'product-browser', 'fault-browser', 'reliability-browser']
    : [scope.replace(':', '-')];
  return surfaces.flatMap(surface => reportFixture(surface).suites[0].suites.flatMap(suite =>
    suite.specs.flatMap(spec => spec.tests.map(({ projectName }) => ({
      file: files.find(path => path.endsWith(`/${spec.file}`)), surface, project: projectName, name: spec.title,
      id: JSON.stringify([surface, spec.title, projectName]), status: 'passed',
    })))));
}

// Partition by position, independently of Vitest's shard assignment.
export function executionFixture(plan, taskId, inputDigest, output) {
  const { attempt } = plan;
  const host = taskId === 'host';
  const root = host ? plan.identity.root : '/workspace';
  const commands = host ? plan.hostChecks : plan.tasks.find(item => item.id === taskId).commands;
  const suites = taskId === 'host' ? plan.hostChecks.map(({ argv }, index) =>
    ({ index, runner: 'node', scope: 'host', files: argv.slice(1) }))
    : plan.executions.filter(item => item.taskId === taskId);
  const observations = suites.map(({ index, runner, scope, files, shard }) => {
    const cases = scope === 'product' || scope.startsWith('packed:') ? browserCases(scope, files)
      : fixtureCases({ files, shard });
    return {
      root, headSha: plan.source.headSha, treeSha: plan.source.treeSha, planDigest: plan.semanticDigest,
      ...(runner === 'node' ? { optionsMatch: true, argv: commands[index].executable === 'node' ? commands[index].argv : ['--test', ...files] } : {}),
      ...(runner === 'vitest' ? { suiteCount: cases.length, argv: commands[index].argv.slice(1) } : {}),
      attempt, taskId, index, runner, scope, shard, count: cases.length, cases, status: 'passed',
      declared: cases.map(({ file, id }) => JSON.stringify([file, id])),
      modules: cases.map(({ file }) => ({ file, status: 'passed', failedSuites: [] })),
    };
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
    if (argv.some(arg => arg.startsWith('--outputFile='))) {
      const report = observations.find(item => item.index === index);
      report.nativeDigest = put(`${taskId}-vitest.json`, { startTime, success: true, numTotalTests: report.count, numPassedTests: report.count,
        numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, numFailedTestSuites: 0, numPendingTestSuites: 0,
        numTotalTestSuites: report.suiteCount, numPassedTestSuites: report.suiteCount,
        testResults: report.modules.map(module => ({ name: `/workspace/${module.file}`, startTime, endTime: startTime + 1, status: 'passed',
          assertionResults: [{ title: 'fixture', fullName: 'fixture', ancestorTitles: [], status: 'passed', failureMessages: [] }] })) });
    }
    if (output && argv[1] === 'capture') {
      const domain = argv[2];
      const offset = reports.length;
      put(`react-product/${domain}/${domain}-receipt.json`, productFixture(plan, argv, output, reports));
      reports.splice(offset, 0, reports.pop());
    }
  }
  const sources = reports.splice(0);
  for (const index of new Set(observations.map(item => item.index))) {
    put(`${taskId}-${index}-events.json`, observations.filter(item => item.index === index));
  }
  reports.push(...sources);
  return { attempt, observations, reports, inputDigest: inputDigest ?? null,
    ...(host ? { root, checkout: root } : { stage: 'execution' }) };
}
