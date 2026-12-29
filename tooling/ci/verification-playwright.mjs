import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export function browserProjects(scope, surface) {
  if (scope === 'studio') return [''];
  if (scope === 'benchmark') return ['fluo', 'next', 'react-router', 'tanstack-start'];
  if (scope === 'product') return surface === 'reliability-browser' ? ['chromium', 'firefox', 'webkit'] : [''];
  if (scope.startsWith('matrix:') || scope.startsWith('packed:')) return ['chrome'];
  throw new TypeError(`Unknown Playwright scope: ${scope}`);
}

const benchmarkOwners = new Map([
  ['Next products expose client hydration before development edits', 'next'],
  ['Fluo listing does not load unrelated destination controls', 'fluo'],
  ['Fluo hydrates from one HTTP-selected initial data transfer', 'fluo'],
  ['Fluo catalog defers the audio resource until approved jukebox navigation', 'fluo'],
]);

const modeExclusions = new Map([
  [
    'keeps an A shell on B navigation and updates only after explicit document choice',
    ['dev', 'deployment-transition', 'The independent A/B deployment fixture needs a production server build.'],
  ],
  [
    'reports a real missing mapped asset and preserves the last approved page',
    ['dev', 'deployment-transition', 'The independent A/B deployment fixture needs a production server build.'],
  ],
  [
    'retains the approved shell after a mapped page import fails until explicit document exit',
    ['dev', 'production-hydration', 'Build-mapped chunks are only served by the production browser.'],
  ],
  [
    'updates a React component and CSS over the app WebSocket without losing eligible state',
    ['production', 'production-hydration', 'Fast Refresh is development only.'],
  ],
  [
    'retains the document and worker through server restart and failed-bootstrap correction',
    ['production', 'production-hydration', 'Server recovery is development only.'],
  ],
  [
    'reloads a shared graph only after readiness and aligns SSR with the client',
    ['production', 'production-hydration', 'Shared development reload is development only.'],
  ],
  [
    'rebuilds the installed dev process on watched env and Vite configuration saves',
    ['production', 'production-hydration', 'Process configuration reload is development only.'],
  ],
]);

export function browserExclusion({ surface, file, name, project }) {
  if (surface === 'benchmark' && file === 'tooling/benchmarks/react-app-comparison/tests/apps-browser.spec.mjs') {
    const owner = benchmarkOwners.get(name);
    if (owner && owner !== project) return `requires benchmark project ${owner}`;
  }
  const exclusion = modeExclusions.get(name);
  if (
    exclusion &&
    project === 'chrome' &&
    surface === `matrix-${exclusion[0]}` &&
    file === `tests/${exclusion[1]}.spec.ts`
  ) {
    return exclusion[2];
  }
}

// Resolve the package-script expansions at their scheduled owner. The full
// CLI tail includes file selectors, project names and intentional grep filters.
function invocation({ scope, root }, { argv, cwd, surface }) {
  if (scope === 'studio' && argv.includes('test:browser')) {
    return { cwd: join(root, 'packages/studio'), args: ['test', '-c', 'playwright.config.ts'] };
  }
  if (scope === 'benchmark' && argv.includes('test:smoke')) {
    return {
      cwd: join(root, 'tooling/benchmarks/react-app-comparison'),
      args: ['test', '--config', 'fixture/playwright.config.mjs'],
    };
  }
  if (scope.startsWith('matrix:') && argv.includes('sandbox:matrix')) {
    return { cwd, args: ['test', '--config', 'playwright.config.ts'] };
  }
  if (scope === 'product' && argv[2] === 'test:reliability') {
    return {
      cwd: join(root, 'integration-apps/react-vite-ssr'),
      args: ['test', '--config', 'playwright.reliability.config.ts', ...argv.slice(3)],
    };
  }
  if (argv.includes('playwright') && surface) {
    const args = argv.slice(argv.indexOf('playwright') + 1);
    if (scope === 'product') return { cwd: join(root, 'integration-apps/react-vite-ssr'), args };
    if (scope.startsWith('packed:')) return { cwd, args };
  }
  throw new TypeError(`Playwright invocation owner: ${scope}`);
}

function interval(value, lower, upper) {
  const { startTime, duration } = value;
  const start = Date.parse(startTime);
  if (
    !Number.isFinite(start) ||
    new Date(start).toISOString() !== startTime ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    !(lower <= start && start + duration <= upper)
  )
    throw new TypeError('Playwright timing');
  return start;
}

export function verifyBrowserRun(record, command) {
  const { cases, scope, browserRuns } = record;
  const expected = invocation(record, command);
  const run = browserRuns?.[0];
  const surface = command.surface ?? scope.replace(':', '-');
  const projects = browserProjects(scope, surface);
  const config = expected.args[Math.max(expected.args.lastIndexOf('--config'), expected.args.indexOf('-c')) + 1];
  if (
    !Array.isArray(browserRuns) ||
    browserRuns.length !== 1 ||
    run?.surface !== surface ||
    !Array.isArray(run.argv) ||
    !run.argv[0]?.endsWith('/node') ||
    !run.argv[1]?.endsWith('/node_modules/@playwright/test/cli.js') ||
    !isDeepStrictEqual(run.argv.slice(2), expected.args) ||
    run.cwd !== expected.cwd ||
    run.configFile !== resolve(expected.cwd, config) ||
    run.shard !== null ||
    !isDeepStrictEqual(run.projects, projects) ||
    !isDeepStrictEqual([...new Set(cases.map((item) => item.project))].sort(), projects.toSorted())
  ) {
    throw new TypeError(`Playwright invocation: ${surface}`);
  }
  const start = interval(run, Date.parse(command.startedAt), Date.parse(command.finishedAt));
  const observed = cases.map(({ file, id, name, project }) => JSON.stringify([file, id, name, project]));
  const expectedCases = run.selection?.map((item) => JSON.stringify(item));
  if (
    !Array.isArray(expectedCases) ||
    !expectedCases.length ||
    new Set(expectedCases).size !== expectedCases.length ||
    !isDeepStrictEqual(expectedCases.sort(), observed.sort())
  ) {
    throw new TypeError(`Playwright selection: ${surface} differs from Playwright inventory`);
  }
  for (const item of cases) {
    if (item.surface !== surface || !item.id?.split(':').at(-1)) throw new TypeError('Playwright inventory');
    const exclusion = browserExclusion(item);
    if (exclusion ? item.status !== 'skipped' || item.reason !== exclusion : item.status !== 'passed') {
      throw new TypeError(`Playwright skip mismatch: ${item.file} ${item.name} ${item.project}`);
    }
    // Worker timestamps have millisecond precision, but total time is fractional.
    interval(item, start, Math.ceil(start + run.duration));
  }
}

export function verifyBrowserResults(root, receipt, observations) {
  const browser = observations.filter(
    (item) => item.runner === 'playwright' && (item.scope === 'product' || item.scope.startsWith('packed:')),
  );
  const cases = new Map();
  const key = (surface, item) => JSON.stringify([surface, item.file, item.name, item.project, item.status]);
  for (const test of browser.flatMap((item) => item.cases)) {
    const identity = key(test.surface, test);
    if (cases.has(identity)) throw new TypeError('duplicate browser execution inventory');
    cases.set(identity, test);
  }
  const runs = new Map();
  for (const run of browser.flatMap((item) => item.browserRuns)) {
    if (runs.has(run.surface)) throw new TypeError('duplicate Playwright invocation');
    runs.set(run.surface, run);
  }
  for (const check of receipt.checks.filter((item) => item.browserReport)) {
    const report = JSON.parse(readFileSync(join(root, check.browserReport.path)));
    const run = runs.get(check.id);
    if (
      !runs.delete(check.id) ||
      !isDeepStrictEqual(report.config?.argv, run.argv) ||
      report.config.configFile !== run.configFile ||
      report.config.shard !== run.shard ||
      !isDeepStrictEqual(
        report.config.projects?.map((item) => item.name),
        run.projects,
      )
    ) {
      throw new TypeError(`Playwright invocation: ${check.id}`);
    }
    if (report.stats?.startTime !== run.startTime || report.stats.duration !== run.duration) {
      throw new TypeError('Playwright timing: stats');
    }
    const prefix = check.env.FLUO_RELIABILITY_REPORT ?? '';
    let count = 0;
    const visit = (suite) => {
      for (const spec of suite.specs ?? []) {
        for (const [index, test] of spec.tests.entries()) {
          const result = test.results[0];
          const file = (prefix ? 'integration-apps/react-vite-ssr/tests/' : 'tests/') + (spec.file ?? suite.file);
          const identity = key(check.id, { file, name: spec.title, project: test.projectName, status: result.status });
          const observed = cases.get(identity);
          if (!cases.delete(identity)) throw new TypeError('browser execution inventory');
          if (observed.startTime !== result.startTime || observed.duration !== result.duration) {
            throw new TypeError('Playwright timing: result');
          }
          // Playwright can merge projects into one JSON spec. Its ID belongs to
          // the first project; the reporter stream binds every project's ID.
          if (!index && (!spec.id || observed.id !== `${prefix}:${spec.id}`))
            throw new TypeError('browser execution identity');
          if (
            spec.ok !== true ||
            result.error ||
            result.errors?.length ||
            result.retry !== 0 ||
            test.results.length !== 1 ||
            test.projectId !== test.projectName
          ) {
            throw new TypeError('browser result failure');
          }
          count++;
        }
      }
      for (const child of suite.suites ?? []) visit(child);
    };
    visit(report);
    if (
      report.stats?.expected !== count ||
      report.stats.unexpected !== 0 ||
      report.stats.flaky !== 0 ||
      report.stats.skipped !== 0
    )
      throw new TypeError('browser statistics');
  }
  if (cases.size || runs.size) throw new TypeError('unexpected browser execution inventory');
}
