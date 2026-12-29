import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { isAbsolute, matchesGlob } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { verifyBrowserRun } from './verification-playwright.mjs';
import { validTaskTimeline } from './verification-timing.mjs';
import { checkExclusions, checkNodeInvocation } from './verification-node.mjs';
import { checkDiagnostics } from './verification-files.mjs';
import { buildSource, checkTaskOutputs } from './verification-outputs.mjs';
import {
  checkHostDriver,
  checkLocalLaunch,
  checkLogOrigins,
  checkRunnerMarkers,
  checkVitestSelection,
  commandDigest,
  runtimeFor,
} from './verification-origin.mjs';
import { preparedRoot } from './prepared-build.mjs';

function generatedSuites(catalog, full, product) {
  const suites = [];
  const react = catalog.generated.filter((path) => path.includes('.test.'));
  const browser = catalog.generated.filter(
    (path) => path.includes('.spec.') && !path.endsWith('/long-session.spec.ts'),
  );
  for (const name of catalog.starters) {
    const files = name === 'starter-react-vite-ssr' ? [...react] : ['src/app.test.ts'];
    if (name !== 'starter-microservice') files.push('src/toolchain.dto.test.ts');
    if (name === 'starter-mixed' || name === 'starter-microservice') files.push('src/math/math.handler.test.ts');
    if (name === 'starter-mixed' || name === 'starter-app') {
      for (const part of ['controller', 'repo', 'service', 'slice'])
        files.push(`src/greeting/greeting.${part}.test.ts`);
    }
    if (name === 'starter-app') files.push('test/app.e2e.test.ts');
    suites.push(
      ['vitest', name, files],
      ['vitest', `${name}:generated`, [...files, 'src/users/user.repo.test.ts', 'src/users/user.repo.slice.test.ts']],
    );
  }
  if (full) {
    const ordinary = browser.filter((file) => !file.endsWith('/product-authoring.spec.ts'));
    for (const mode of ['dev', 'production']) suites.push(['playwright', `matrix:${mode}`, ordinary]);
  }
  if (product) {
    const packed = browser.filter((file) => !file.endsWith('/deployment-transition.spec.ts'));
    suites.push(
      ['vitest', 'packed', react],
      ['playwright', 'packed:dev', packed],
      ['playwright', 'packed:production', packed],
      ['playwright', 'packed:deployment', ['tests/deployment-transition.spec.ts']],
      [
        'vitest',
        'typegen',
        [
          'src/commands/typegen-projection.test.ts',
          'src/commands/typegen-watch.test.ts',
          'src/new/react-vite-ssr-scaffold.test.ts',
        ],
      ],
    );
  }
  return suites;
}

function suitesFor({ executable, argv, env }, catalog, projects) {
  if (executable === 'node' && argv.includes('--test')) {
    const files = [...new Set([...catalog.node, ...catalog.standalone])];
    return [
      [
        'node',
        'direct',
        argv
          .slice(1)
          .filter((path) => !path.startsWith('-'))
          .flatMap((pattern) => files.filter((file) => matchesGlob(file, pattern))),
      ],
    ];
  }
  if (executable === 'bun' && argv[0] === 'test') return [['bun', 'native', argv.slice(1)]];
  if (argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture') {
    if (argv[2] === 'starters') return generatedSuites(catalog, true, true);
    // The domain owner checks exact case × engine contracts. Its normal and
    // reliability deployments deliberately exercise some of the same files.
    return [
      ['vitest', 'workspace', catalog.examples.filter((file) => file.startsWith('integration-apps/react-vite-ssr/'))],
      ['playwright', 'product', catalog.react],
    ];
  }
  if (executable !== 'pnpm') return [];
  if (argv.includes('sandbox:matrix')) return generatedSuites(catalog, env.FLUO_CLI_SANDBOX_PROFILE === 'full', false);
  if (argv.includes('test:e2e')) return [['node', 'next', catalog.next]];
  if (argv.includes('test:browser')) return [['playwright', 'studio', catalog.studio]];
  if (argv.includes('test:smoke'))
    return [
      ['node', 'reactBenchmark', catalog.reactBenchmark],
      ['playwright', 'benchmark', catalog.benchmarkBrowser],
    ];
  if (argv.includes('test') && argv.includes('--ignore-workspace'))
    return [['node', 'httpBenchmark', catalog.httpBenchmark]];
  if (argv.length === 1 && argv[0] === 'verify:docs' && catalog.docs.length) return [['node', 'docs', catalog.docs]];
  if (argv.length === 1 && argv[0] === 'test:node') return [['node', 'root', catalog.node]];
  if (argv.length === 1 && argv[0] === 'test:verify')
    return [
      ['node', 'root', catalog.node],
      ['vitest', 'workspace', projects.flatMap((name) => catalog[name])],
    ];
  if (argv[0] !== 'vitest' || argv[1] !== 'run') return [];
  const selected = argv.filter((_, index) => argv[index - 1] === '--project');
  const filters = argv.slice(2).filter((arg, index) => !arg.startsWith('-') && argv[index + 1] !== '--project');
  return [
    [
      'vitest',
      'workspace',
      (selected.length ? selected : projects)
        .flatMap((name) => catalog[name])
        .filter((file) => !filters.length || filters.some((filter) => file.startsWith(filter))),
    ],
  ];
}

export function planExecutions(tasks, catalog, manifest) {
  const projects = Object.keys(manifest.testProjects);
  return tasks.flatMap((task) =>
    task.commands.flatMap((command, index) => {
      const shard = command.argv.find((arg) => arg.startsWith('--shard='))?.slice(8);
      return suitesFor(command, catalog, projects).map(([runner, scope, files]) => ({
        taskId: task.id,
        index,
        runner,
        scope,
        files: [...files].sort(),
        ...(shard ? { shard } : {}),
      }));
    }),
  );
}

function check(condition, context) {
  if (!condition) throw new TypeError(`verification execution mismatch: ${context}`);
}

// Match the complete multiset in each owning process stream, not the order
// in which independent reporters happened to close their files.
export function verifyRunnerOutput(records, command, streams) {
  const { argv, cwd } = command;
  for (const item of records) if (item.runner === 'playwright') verifyBrowserRun(item, command);
  const vitest = records.filter((item) => item.runner === 'vitest');
  const binary = argv.indexOf('vitest');
  const expected =
    binary >= 0 ? argv.slice(binary + 1) : argv[0] === 'test:verify' ? ['run', '--no-file-parallelism'] : ['run'];
  for (const item of vitest) {
    check(isDeepStrictEqual(item.argv, expected) && item.cwd === cwd, `Vitest invocation ${item.taskId}`);
    checkVitestSelection(item);
  }
  for (const text of streams) checkRunnerMarkers(records, text, command.owner ?? command.surface ?? cwd);
}

export function ownsCommandLog(taskId, index, log) {
  const host = taskId === 'host';
  return (
    log?.path === `${host ? 'host-check' : taskId}-${index}.log` &&
    (log.commandIndex === index || (host && log.commandIndex === undefined))
  );
}

export function runnerOrigin(taskId, index, observations) {
  const bytes = JSON.stringify(observations);
  return { path: `${taskId}-${index}-events.json`, digest: createHash('sha256').update(bytes).digest('hex') };
}

// The host job may run in a different checkout than the planner. The job
// pins its physical root before executing; local receipts also bind it to Git.
export function checkOrigins(result, { taskId, hostRoot, commands }) {
  checkDiagnostics(result);
  check(taskId === 'host' || validTaskTimeline(result), `task timeline ${taskId}`);
  const root = taskId === 'host' ? hostRoot : taskId === 'packed' ? preparedRoot : '/workspace';
  check(typeof root === 'string' && isAbsolute(root), `root ${taskId}`);
  for (const index of new Set(result.observations.map((item) => item.index))) {
    const observations = result.observations.filter((item) => item.index === index);
    const command = commands[index];
    check(
      command &&
        observations.every(
          (item) =>
            item.root === root &&
            item.taskId === taskId &&
            item.attempt === result.attempt &&
            item.headSha === result.headSha &&
            item.treeSha === result.treeSha &&
            item.planDigest === result.planDigest &&
            item.launchDigest === result.launchDigest &&
            item.commandDigest === commandDigest(command) &&
            item.runtime === runtimeFor(result, command) &&
            item.commandStartedAt === result.commands[index].startedAt,
        ),
      `source ${taskId}`,
    );
    for (const item of observations) {
      if (item.runner === 'vitest') checkVitestSelection(item);
      if (item.runner !== 'playwright') checkExclusions(item);
      if (item.runner === 'playwright' && command.argv[1] !== 'capture') {
        const cwd = command.argv.includes('sandbox:matrix') ? `/tmp/fluo-${taskId}` : root;
        verifyBrowserRun(item, { ...result.commands[index], argv: command.argv, cwd });
      }
      if (item.runner === 'vitest' && command.argv[0] === 'vitest') {
        check(isDeepStrictEqual(item.argv, command.argv.slice(1)), `Vitest invocation ${taskId}`);
      }
      if (item.runner === 'node') checkNodeInvocation(item, command, root);
    }
    const origin = runnerOrigin(taskId, index, observations);
    check(
      result.reports?.some((file) => file.path === origin.path && file.digest === origin.digest),
      `runner origin ${taskId}:${index}`,
    );
  }
}

function observedFiles(report) {
  const { declared, cases, count } = report;
  check(report.status === 'passed', 'runner status');
  check(
    Array.isArray(declared) &&
      Array.isArray(cases) &&
      Number.isSafeInteger(count) &&
      count > 0 &&
      count === cases.length &&
      count === declared.length &&
      new Set(declared).size === count,
    'case inventory',
  );
  const remaining = new Set(declared);
  const files = new Set();
  let passed = 0;
  for (const { file, id, status, reason } of cases) {
    check(
      typeof file === 'string' && file && typeof id === 'string' && id && remaining.delete(JSON.stringify([file, id])),
      `missing or duplicate case ${file}:${id}`,
    );
    check(
      status === 'passed' || (status === 'skipped' && typeof reason === 'string' && reason.trim()),
      `case ${file}:${id}`,
    );
    if (status === 'passed') passed++;
    files.add(file);
  }
  check(passed > 0, 'zero passed cases');
  if (report.runner === 'vitest') {
    check(
      Array.isArray(report.modules) &&
        report.modules.every((module) => module.status === 'passed' && module.failedSuites.length === 0) &&
        isDeepStrictEqual(report.modules.map((module) => module.file).sort(), [...files].sort()),
      'suite status',
    );
  }
  return [...files].sort();
}

// Bind the producer's canonical bytes to the plan, the actual archives and
// the metadata digest that consumers recorded before restoring their inputs.
export function checkBuildMetadata(result, plan) {
  checkTaskOutputs(result);
  const metadata = result.buildMetadata;
  const producer = result.artifacts.find((file) => file.path === 'build.json');
  const archives = result.artifacts.filter((file) => file.path !== 'build.json');
  const files = Object.fromEntries(archives.map((file) => [file.path, file.digest]));
  check(
    metadata &&
      producer &&
      metadata.headSha === result.headSha &&
      metadata.treeSha === result.treeSha &&
      metadata.imageKey === result.imageKey &&
      metadata.planDigest === result.planDigest &&
      metadata.attempt === result.attempt &&
      metadata.launchDigest === result.launchDigest &&
      metadata.runtime === result.environment.selected.node.slice(1) &&
      /^[a-f0-9]{64}$/u.test(metadata.outputDigest) &&
      /^[a-f0-9]{64}$/u.test(metadata.installationDigest) &&
      archives.length === Object.keys(files).length &&
      isDeepStrictEqual(metadata.files, files) &&
      producer.digest ===
        createHash('sha256')
          .update(`${JSON.stringify(metadata)}\n`)
          .digest('hex'),
    'build metadata',
  );
  check(
    result.reports.some((file) => isDeepStrictEqual(file, buildSource(result).reference)),
    'build metadata source',
  );
  if (plan) {
    check(
      metadata.runtime === plan.environment.lock.node.primary.version &&
        isDeepStrictEqual(metadata.buildDirectories, plan.selection.buildDirectories) &&
        (!plan.attempt || metadata.attempt === plan.attempt),
      'build metadata plan',
    );
  }
}

// Reused at final Verify and when consuming an already produced local receipt.
export function compareExecutions(plan, results, { host, attempt, workflow = false }) {
  const shards = new Map();
  const owners = new Set();
  const build = results.find((result) => result.taskId === 'build');
  if (build) checkBuildMetadata(build, plan);
  const producer = build?.artifacts.find((file) => file.path === 'build.json');
  const image = results[0].imageId;
  check(typeof attempt === 'string' && attempt.length > 0 && host.attempt === attempt, 'host attempt');
  const launched = plan.launchDigest !== undefined || results.some((result) => result.launchDigest !== undefined);
  if (launched) checkLocalLaunch(host, results, plan.launchDigest);
  for (const result of [...results, host]) {
    const taskId = result === host ? 'host' : result.taskId;
    const task = plan.tasks.find((item) => item.id === taskId);
    checkTaskOutputs(result, task?.outputs);
    check(result.attempt === attempt, `attempt ${taskId}`);
    if (result === host) {
      checkHostDriver(host.driver, plan.environment.lock, workflow);
      check(host.checkout === plan.identity.root, 'host checkout');
      if (!workflow && host.root !== host.checkout) {
        try {
          check(realpathSync(host.checkout) === host.root, 'host root');
        } catch (error) {
          throw new TypeError('verification execution mismatch: host root', { cause: error });
        }
      }
    }
    if (result !== host) {
      check(result.stage === 'execution', `stage ${taskId}`);
      check(result.imageId === image, `image ${taskId}`);
      check(
        isDeepStrictEqual(result.artifacts.map((file) => file.path).sort(), [...task.outputs].sort()),
        `outputs ${taskId}`,
      );
      check(
        task.inputs.length ? producer && result.inputDigest === producer.digest : !result.inputDigest,
        `inputs ${taskId}`,
      );
    }
    const suites =
      result === host
        ? plan.hostChecks.map(({ argv }, index) => ({ index, runner: 'node', scope: 'host', files: argv.slice(1) }))
        : plan.executions.filter((item) => item.taskId === taskId);
    check(Array.isArray(result.observations) && result.observations.length === suites.length, taskId);
    checkOrigins(result, { taskId, hostRoot: host.root, commands: task?.commands ?? plan.hostChecks });
    checkLogOrigins(result);
    for (const expected of suites) {
      const matches = result.observations.filter(
        (report) =>
          report.index === expected.index && report.runner === expected.runner && report.scope === expected.scope,
      );
      check(matches.length === 1, `${taskId}:${expected.scope}`);
      const [report] = matches;
      check(
        report.attempt === attempt && report.taskId === taskId && report.shard === expected.shard,
        `stale ${taskId}`,
      );
      const sidecar = task?.commands[expected.index].argv.find((arg) => arg.startsWith('--outputFile=/evidence/'));
      if (sidecar) {
        const path = sidecar.slice('--outputFile=/evidence/'.length);
        check(
          report.nativeDigest &&
            result.reports.some((file) => file.path === path && file.digest === report.nativeDigest),
          `Vitest execution report mismatch: ${taskId}`,
        );
      }
      const files = observedFiles(report);
      const runtime = task?.runtime ?? 'host';
      const dependencies = task?.commands[expected.index].env?.FLUO_CLI_SANDBOX_DEPENDENCIES;
      for (const file of files) {
        const owner = JSON.stringify([runtime, expected.runner, expected.scope, dependencies, file]);
        if (owners.has(owner)) {
          check(
            Object.keys(plan.intentionalOverlap ?? {}).some((pattern) => matchesGlob(file, pattern)),
            `unplanned repeated file ${file}`,
          );
        }
        owners.add(owner);
      }
      if (!expected.shard) {
        check(isDeepStrictEqual(files, expected.files), `files ${taskId}:${expected.scope}`);
        continue;
      }
      const [part, total] = expected.shard.split('/').map(Number);
      const key = JSON.stringify([runtime, expected.files]);
      const group = shards.get(key) ?? { files: [], parts: new Set(), total, required: expected.files };
      check(
        Number.isSafeInteger(part) && part > 0 && part <= total && total === group.total && !group.parts.has(part),
        `duplicate shard ${taskId}`,
      );
      group.parts.add(part);
      group.files.push(...files);
      shards.set(key, group);
    }
  }
  for (const group of shards.values()) {
    check(group.parts.size === group.total && isDeepStrictEqual(group.files.sort(), group.required), 'shard union');
  }
}
