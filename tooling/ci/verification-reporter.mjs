import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { caseInventory } from './verification-executions.mjs';
import { listBrowserCases } from './verification-browser-list.mjs';

const context = JSON.parse(process.env.FLUO_TEST_OBSERVER ?? 'null');
const key = ({ file, id }) => JSON.stringify([file, id]);
const record = (runner, scope, declared, cases, count, status = 'passed', details) => {
  const { directory, nodeOptions, browserFiles: _files, ...binding } = context;
  const root = ['workspace', 'direct', 'host', 'root', 'v5'].includes(scope) ? realpathSync(process.cwd()) : binding.root;
  writeFileSync(join(directory, `${randomUUID()}.json`), JSON.stringify({
    ...binding, root, runner, scope, declared, cases, count, status, ...details,
    ...(runner === 'node' ? { optionsMatch: process.env.NODE_OPTIONS === nodeOptions, argv: [...process.execArgv, ...process.argv.slice(1)] } : {}),
  }), { flag: 'wx' });
};

// The same pnpm command may start nested generated apps. Attach only at the
// Vitest CLI boundary and never instrument processes launched by a test.
if (context && process.env.NODE_TEST_CONTEXT) {
  delete process.env.NODE_OPTIONS;
  delete process.env.PW_TEST_REPORTER;
  delete process.env.FLUO_TEST_OBSERVER;
} else if (context && !context.argv && basename(process.argv[1] ?? '') === 'vitest.mjs' && process.argv.includes('run')) {
  // Vitest reloads CLI reporters through its own loader, after reporter injection.
  context.argv = process.argv.slice(2);
  process.env.FLUO_TEST_OBSERVER = JSON.stringify(context);
  if (!process.argv.some(arg => arg.startsWith('--reporter'))) process.argv.push('--reporter=default');
  process.argv.push(`--reporter=${import.meta.filename}`);
  const shutdown = join(import.meta.dirname, 'verification-shutdown-reporter.ts');
  if (context.root === process.cwd() && process.env.FLUO_VITEST_SHUTDOWN_DEBUG === '1' && existsSync(shutdown)) {
    process.argv.push(`--reporter=${shutdown}`);
  }
  delete process.env.NODE_OPTIONS;
  delete process.env.PW_TEST_REPORTER;
}

function vitestScope() {
  if (existsSync('.fluo-cli-sandbox.json')) {
    if (process.env.FLUO_PRODUCT_ACCEPTANCE === '1') return 'packed';
    const { projectName } = JSON.parse(readFileSync('.fluo-cli-sandbox.json', 'utf8'));
    return projectName + (existsSync('src/users/user.repo.slice.test.ts') ? ':generated' : '');
  }
  return process.cwd().endsWith('/packages/cli') ? 'typegen' : 'workspace';
}

function browserScope() {
  if (process.env.FLUO_BROWSER_SUITE) return 'product';
  if (process.env.FLUO_PRODUCT_ACCEPTANCE === '1'
    && basename(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ?? '').startsWith('packed-deployment-')) return 'packed:deployment';
  if (existsSync('.fluo-cli-sandbox.json')) {
    const mode = process.env.FLUO_REACT_STARTER_SERVER_COMMAND === 'dev' ? 'dev' : 'production';
    return `${process.env.FLUO_PRODUCT_ACCEPTANCE === '1' ? 'packed' : 'matrix'}:${mode}`;
  }
  return process.cwd().endsWith('/packages/studio') ? 'studio' : 'benchmark';
}

const vitestCase = test => ({ file: relative(process.cwd(), test.module.moduleId), id: test.id, name: test.fullName });
const browserCase = test => ({
  file: relative(['product', 'studio', 'benchmark'].includes(browserScope()) ? context.root : process.cwd(), test.location.file),
  id: `${process.env.FLUO_RELIABILITY_REPORT ?? ''}:${test.id}`, name: test.title,
  project: test.parent.project().name,
  surface: process.env.FLUO_RELIABILITY_REPORT
    ? basename(process.env.FLUO_RELIABILITY_REPORT, '-report.json') : browserScope().replace(':', '-'),
});

// Vitest and Playwright both load the default reporter constructor.
export default class VerificationReporter {
  declared = [];
  cases = [];

  onTestModuleCollected(module) {
    for (const test of module.children.allTests()) this.declared.push(key(vitestCase(test)));
  }

  onTestCaseResult(test) {
    const { state, note } = test.result();
    const item = vitestCase(test);
    let reason = note;
    // Vitest runIf(false) has no note. Verify this case's Git precondition
    // independently; unrelated or unexplained skips still fail aggregation.
    if (state === 'skipped' && !note && test.options.mode === 'skip'
      && item.file === 'tooling/governance/verify-lane-ledger-identity.test.ts'
      && test.name === 'rejects an absolute worktree path rooted under the current linked worktree') {
      const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { encoding: 'utf8', timeout: 10_000 }).trim();
      if (dirname(common) === process.cwd()) reason = 'requires a linked worktree; running in the primary checkout';
    }
    this.cases.push({ ...item, status: state, reason });
  }

  onTestRunEnd(modules, errors, reason) {
    const count = modules.reduce((sum, module) => sum + [...module.children.allTests()].length, 0);
    const states = modules.map(module => ({
      file: relative(process.cwd(), module.moduleId),
      status: module.state(),
      failedSuites: [...module.children.allSuites()].filter(suite => suite.state() === 'failed').map(suite => suite.fullName),
    }));
    const suiteCount = modules.reduce((total, module) => total + 1 + [...module.children.allSuites()].length, 0);
    const scope = vitestScope();
    process.stderr.write(`\n# fluo-vitest-inventory ${caseInventory(this.cases, scope)}\n`);
    record('vitest', scope, this.declared, this.cases, count, errors.length ? 'failed' : reason,
      { modules: states, suiteCount, cwd: realpathSync(process.cwd()) });
  }

  printsToStdio() { return false; }

  onBegin(config, suite) {
    const scope = browserScope();
    this.invocation = { argv: process.argv.slice(), cwd: realpathSync(process.cwd()),
      configFile: config.configFile, projects: config.projects.map(project => project.name), shard: config.shard };
    // Product and packed surfaces already have a separate file × title ×
    // project contract, including their deliberate --grep-invert exclusions.
    if (scope !== 'product' && !scope.startsWith('packed:')) {
      const root = scope.startsWith('matrix:') ? process.cwd() : context.root;
      this.invocation.selection = listBrowserCases(root, this.invocation.projects, context.browserFiles[scope]);
    }
    this.declared = suite.allTests().map(test => key(browserCase(test)));
  }

  onTestEnd(test, result) {
    const reason = test.annotations.find(item => item.type === 'skip')?.description
      ?? (browserScope() === 'benchmark' ? `benchmark project ${test.parent.project().name}` : undefined);
    this.cases.push({ ...browserCase(test), status: result.status, reason,
      startTime: result.startTime.toISOString(), duration: result.duration });
  }

  onEnd(result) {
    const scope = browserScope();
    const run = { ...this.invocation, surface: this.cases[0]?.surface,
      startTime: result.startTime.toISOString(), duration: result.duration };
    process.stderr.write(`\n# fluo-playwright-inventory ${caseInventory(this.cases, scope, run)}\n`);
    record('playwright', scope, this.declared, this.cases, this.declared.length, result.status, { browserRuns: [run] });
  }
}

function skipReason(file, skip) {
  if (typeof skip === 'string') return skip;
  if (!skip) return undefined;
  if (file.endsWith('/duplicate-module-safety.test.mjs')) return 'FLUO_RUN_PACKED_DUPLICATE_MODULE_SAFETY opt-in';
  if (file.endsWith('/workflow-preparation.test.mjs')) return 'platform or FLUO_CWD_CHECK_TEST opt-in';
  if (['implementation-recovery.test.mjs', 'verification-concurrency.test.mjs', 'issue-3943.test.mts',
    'lane-v4-cli.test.mjs', 'managed-execution.test.mjs', 'resources.test.mts'].includes(basename(file))) {
    return `platform exclusion on ${process.platform}`;
  }
}

export async function* nodeEvents(events) {
  const declared = [];
  const cases = [];
  for await (const event of events) {
    const { type, data } = event;
    if (type === 'test:summary' && !data.file) {
      process.stderr.write(`\n# fluo-node-inventory ${caseInventory(cases)}\n`);
      record('node', context.nodeScope, declared, cases, data.counts.tests, data.success ? 'passed' : 'failed');
    }
    if ((type === 'test:enqueue' && data.type === 'test' || ['test:pass', 'test:fail'].includes(type) && data.details.type === 'test')
      && data.file && !(data.line === 1 && data.column === 1 && !data.entryFile && data.name === relative(process.cwd(), data.file))) {
      const file = relative(context.root, data.entryFile ?? data.file);
      const item = { file, id: JSON.stringify([data.line, data.column, data.name]), name: data.name };
      if (type === 'test:enqueue') declared.push(key(item));
      else cases.push({ ...item, status: type === 'test:fail' ? 'failed' : data.todo ? 'todo' : data.skip ? 'skipped' : 'passed',
        reason: skipReason(file, data.skip) });
    }
    yield event;
  }
}
