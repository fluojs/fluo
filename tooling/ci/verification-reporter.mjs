import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { inventoryMarker } from './verification-origin.mjs';
import { nodeExclusion } from './verification-node.mjs';
import { nextSnapshot } from './verification-next.mjs';
import { resultInventory, traceDigest } from './verification-files.mjs';
import { listBrowserCases } from './verification-browser-list.mjs';
import { browserExclusion, browserProjects } from './verification-playwright.mjs';

const context = JSON.parse(process.env.FLUO_TEST_OBSERVER ?? 'null');
const key = ({ file, id }) => JSON.stringify([file, id]);
const record = (runner, scope, declared, cases, count, status = 'passed', details) => {
  const { directory, nodeOptions, browserFiles: _files, vitestFiles: _vitest, selectionPath, traceDirectory, ...binding } = context;
  const root = ['workspace', 'direct', 'host', 'root', 'v5'].includes(scope) ? realpathSync(process.cwd()) : binding.root;
  const report = {
    ...binding, root, runtime: process.version, runner, scope, declared, cases, count, status, ...details,
    ...(selectionPath ? { selection: JSON.parse(readFileSync(selectionPath)) } : {}),
    ...(traceDirectory && status === 'passed' ? { traceDigest: traceDigest(resultInventory(traceDirectory)) } : {}),
    ...(runner === 'node' ? { cwd: realpathSync(process.cwd()), optionsMatch: process.env.NODE_OPTIONS === nodeOptions,
      argv: [...process.execArgv, ...process.argv.slice(1)] } : {}),
  };
  process.stderr.write(`\n# fluo-${runner}-inventory ${inventoryMarker(report)}\n`);
  writeFileSync(join(directory, `${randomUUID()}.json`), JSON.stringify(report), { flag: 'wx' });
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
  const scope = vitestScope();
  const files = context.vitestFiles[scope];
  if (files?.length) {
    const { PATH, HOME, TMPDIR, LANG, TZ, CI } = process.env;
    const directory = join(context.directory, 'selection');
    mkdirSync(directory, { recursive: true });
    context.selectionPath = join(directory, randomUUID());
    execFileSync(process.execPath, [join(import.meta.dirname, 'verification-vitest-list.mjs')], {
      env: { PATH, HOME, TMPDIR, LANG, TZ, CI, NODE_ENV: 'test', VITEST: 'true', TEST: 'true',
        FLUO_VERIFIED_BUILD: process.env.FLUO_VERIFIED_BUILD,
        FLUO_VERIFIED_BUILD_DIRECTORIES: process.env.FLUO_VERIFIED_BUILD_DIRECTORIES,
        FLUO_VERIFIED_BUILD_PLAN: process.env.FLUO_VERIFIED_BUILD_PLAN },
      input: JSON.stringify({ scope, files, shard: context.shard, output: context.selectionPath }),
      timeout: 300_000, maxBuffer: 16 * 1024 * 1024,
    });
  }
  process.env.FLUO_TEST_OBSERVER = JSON.stringify(context);
  if (!process.argv.some(arg => arg.startsWith('--reporter'))) process.argv.push('--reporter=default');
  const json = process.argv.indexOf('--reporter=json');
  if (json === -1) process.argv.push(`--reporter=${import.meta.filename}`);
  else process.argv[json] = `--reporter=${import.meta.filename}`;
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

// NODE_OPTIONS loads this module before the CLI imports its config. Never
// derive the neutral collection environment or projects in onBegin.
function collectSelection() {
  if (!context || process.env.NODE_TEST_CONTEXT || !process.argv[1]?.endsWith('/@playwright/test/cli.js')
    || process.argv[2] !== 'test') return;
  const scope = browserScope();
  const root = scope.startsWith('matrix:') || scope.startsWith('packed:') ? process.cwd() : context.root;
  const prefix = process.env.FLUO_RELIABILITY_REPORT ?? '';
  const surface = prefix ? basename(prefix, '-report.json') : scope.replace(':', '-');
  const files = scope === 'product' ? context.browserFiles[scope]?.[surface] : context.browserFiles[scope];
  return listBrowserCases({ root, scope, prefix, files, projects: browserProjects(scope, surface) });
}

const selection = collectSelection();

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

  // Vitest runs reporters concurrently. Delegate to the installed JSON
  // reporter here so the marker covers the bytes it actually serialized,
  // not whatever happens to be on disk after the child exits.
  async onInit(ctx) {
    if (!context.argv.includes('--reporter=json')) return;
    const { JsonReporter } = await import('vitest/node');
    this.native = new class extends JsonReporter {
      async writeReport(bytes) {
        await super.writeReport(bytes);
        this.digest = createHash('sha256').update(bytes).digest('hex');
      }
    }({});
    this.native.onInit(ctx);
  }

  onCoverage(coverage) { this.native?.onCoverage(coverage); }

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

  async onTestRunEnd(modules, errors, reason) {
    await this.native?.onTestRunEnd(modules);
    const count = modules.reduce((sum, module) => sum + [...module.children.allTests()].length, 0);
    const states = modules.map(module => ({
      file: relative(process.cwd(), module.moduleId),
      status: module.state(),
      failedSuites: [...module.children.allSuites()].filter(suite => suite.state() === 'failed').map(suite => suite.fullName),
    }));
    const suiteCount = modules.reduce((total, module) => total + 1 + [...module.children.allSuites()].length, 0);
    const scope = vitestScope();
    record('vitest', scope, this.declared, this.cases, count, errors.length ? 'failed' : reason,
      { modules: states, suiteCount, cwd: realpathSync(process.cwd()), nativeDigest: this.native?.digest });
  }

  printsToStdio() { return false; }

  onBegin(config, suite) {
    this.invocation = { argv: process.argv.slice(), cwd: realpathSync(process.cwd()), selection,
      configFile: config.configFile, projects: config.projects.map(project => project.name), shard: config.shard };
    this.declared = suite.allTests().map(test => key(browserCase(test)));
  }

  onTestEnd(test, result) {
    const item = browserCase(test);
    const reason = test.annotations.find(item => item.type === 'skip')?.description
      ?? (result.status === 'skipped' && item.surface === 'benchmark' ? browserExclusion(item) : undefined);
    this.cases.push({ ...item, status: result.status, reason,
      startTime: result.startTime.toISOString(), duration: result.duration });
  }

  onEnd(result) {
    const scope = browserScope();
    const run = { ...this.invocation, surface: this.cases[0]?.surface,
      startTime: result.startTime.toISOString(), duration: result.duration };
    record('playwright', scope, this.declared, this.cases, this.declared.length, result.status, { browserRuns: [run] });
  }
}

export async function* nodeEvents(events) {
  const declared = [];
  const cases = [];
  const groups = { declared: [], results: [] };
  const occurrences = new Map();
  const evidence = [];
  for await (const event of events) {
    const { type, data } = event;
    if (context.nodeScope === 'next' && type === 'test:diagnostic' && data.message.startsWith('Evidence: ')) {
      evidence.push(data.message.slice(10));
    }
    if (type === 'test:summary' && !data.file) {
      const next = data.success && context.nodeScope === 'next' && evidence.length ? nextSnapshot(context.root, evidence) : undefined;
      record('node', context.nodeScope, declared, cases, data.counts.tests, data.success ? 'passed' : 'failed',
        { counts: data.counts, groups: { ...groups, count: data.counts.suites }, next });
    }
    // A skipped describe can finish successfully without ever enqueueing a
    // leaf. Its disposition is absent from the summary's test skip count.
    const kind = type === 'test:enqueue' ? data.type : ['test:pass', 'test:fail'].includes(type) && data.details.type;
    if ((kind === 'suite' || kind === 'test')
      && data.file && !(data.line === 1 && data.column === 1 && !data.entryFile && data.name === relative(process.cwd(), data.file))) {
      const file = relative(context.root, data.entryFile ?? data.file);
      const identity = [data.line, data.column, data.name, data.testId, data.parentId, data.nesting];
      // Node 24.11 emits neither ID. Match multiplicities independently on
      // each side; testNumber is terminal-only and offset across files.
      if (data.testId === undefined && data.parentId === undefined) {
        const location = JSON.stringify([file, kind, type === 'test:enqueue', identity]);
        const ordinal = (occurrences.get(location) ?? 0) + 1;
        occurrences.set(location, ordinal);
        identity.push(ordinal);
      }
      const item = { file, id: JSON.stringify(identity), name: data.name };
      if (type === 'test:enqueue') (kind === 'suite' ? groups.declared : declared).push(key(item));
      else (kind === 'suite' ? groups.results : cases).push({
        ...item, status: type === 'test:fail' ? 'failed' : data.todo !== undefined ? 'todo' : data.skip !== undefined ? 'skipped' : 'passed',
        reason: typeof data.skip === 'string' ? data.skip
          : kind === 'test' && data.skip && process.platform === 'linux' ? nodeExclusion(item) : undefined });
    }
    yield event;
  }
}
