import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { schemaFailure } from '../../.agents/workflow-contracts/schema-validator.mjs';
import { isProsePath, resolveVerificationScope } from './detect-pr-verification-scope.mjs';
import { readVerificationCatalog } from './test-catalog.mjs';
import { checkBuildMetadata, compareExecutions, ownsCommandLog, planExecutions } from './verification-executions.mjs';
import { executionReports } from './verification-observer.mjs';
import { checkLocalLaunch, checkLogOrigins } from './verification-origin.mjs';
import { passed, passedCommand, passedResult } from './verification-failure.mjs';
import { orderedWithin, validTaskTimeline } from './verification-timing.mjs';
import { checkResultFiles } from './verification-files.mjs';
import { checkArtifactDirectory, checkTaskOutputs } from './verification-outputs.mjs';
import {
  imageKeyFor,
  loadWorkspaceEnvironmentLock,
  validateVerificationEnvironment,
} from './verification-environment.mjs';

const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const WIDE_PACKAGE_SELECTION = 500;
const receiptSchema = JSON.parse(
  readFileSync(new URL('./local-verification-receipt.schema.json', import.meta.url), 'utf8'),
);

export const digest = (value) => createHash('sha256').update(value).digest('hex');

export function semanticPlanDigest(plan) {
  const { semanticDigest: _discard, attempt: _attempt, launchDigest: _launch, identity, ...rest } = plan;
  return digest(
    JSON.stringify({
      ...rest,
      identity: { ...identity, root: '<checkout>', baseRef: identity.baseSha },
    }),
  );
}

const nestedPath = (root, candidate) => candidate === root || candidate.startsWith(`${root}${sep}`);
const isoTimestamp = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function readVerificationManifest(path = new URL('./local-verification-manifest.json', import.meta.url)) {
  const value = JSON.parse(readFileSync(path, 'utf8'));
  if (
    !value ||
    typeof value !== 'object' ||
    value.version !== 2 ||
    !Array.isArray(value.tasks) ||
    !Array.isArray(value.hostChecks) ||
    !Array.isArray(value.rules) ||
    !Array.isArray(value.companions) ||
    !value.scope ||
    !Array.isArray(value.scope.fullPrefixes) ||
    !Array.isArray(value.scope.fullPaths)
  ) {
    throw new TypeError('local verification manifest must have version 2, tasks and rules.');
  }
  return value;
}

function isManifestChange(path) {
  return path === 'package.json' || path === 'pnpm-lock.yaml' || path.endsWith('/package.json');
}

function isCleanDistChange(path) {
  return isManifestChange(path) || path.startsWith('tooling/') || path.includes('/src/') || path.startsWith('tsconfig');
}

function isDocsChange(path) {
  return (
    path.startsWith('docs/') ||
    /(^|\/)README(?:\.ko)?\.md$/u.test(path) ||
    /^packages\/[^/]+\/.+\.md$/u.test(path) ||
    path.startsWith('tooling/governance/')
  );
}

export function verificationModeForChanges(changedFiles, manifest = readVerificationManifest()) {
  return resolveVerificationScope(changedFiles, { scope: manifest.scope }).mode;
}

const COMPANION_TRIGGERS = {
  documentation: isDocsChange,
  'global-setup': (path) => /global[-_]?setup|setup\.(?:[cm]?[jt]s)$/iu.test(path),
  'module-importer': (path) => path.endsWith('.mjs') || path.includes('/import'),
  'package-manifest': isManifestChange,
  'public-source': (path) => path.startsWith('packages/') && path.includes('/src/'),
};

function companionDefinitions(manifest) {
  const definitions = new Map();
  for (const definition of manifest.companions) {
    if (
      !definition ||
      typeof definition !== 'object' ||
      typeof definition.id !== 'string' ||
      definition.id.length === 0
    ) {
      throw new TypeError('local verification companion trigger is malformed.');
    }
    if (definitions.has(definition.id)) {
      throw new TypeError(`local verification companion trigger is duplicate: ${definition.id}`);
    }
    if (typeof definition.when !== 'string' || definition.when.length === 0) {
      throw new TypeError(`local verification companion trigger is malformed: ${definition.id}`);
    }
    if (!Object.hasOwn(COMPANION_TRIGGERS, definition.when)) {
      throw new TypeError(`local verification companion trigger is unknown: ${definition.when}`);
    }
    if (!Array.isArray(definition.commands) || definition.commands.length === 0) {
      throw new TypeError(`local verification companion ${definition.id} has no executable commands.`);
    }
    definitions.set(definition.id, definition);
  }
  return definitions;
}

function companionChecks(changedFiles, manifest) {
  const definitions = companionDefinitions(manifest);
  return [...definitions.values()]
    .filter((definition) => changedFiles.some(COMPANION_TRIGGERS[definition.when]))
    .map((definition) => definition.id)
    .sort();
}

const isCompatibilityBootstrap = ({ executable, argv }) =>
  executable === 'pnpm' &&
  (argv.join(' ') === 'install --frozen-lockfile' ||
    argv[0] === 'build' ||
    (argv.includes('run') && argv.includes('build')));

function consumesReactTypegen({ executable, argv }) {
  if (argv.includes('tooling/ci/prepare-react-typegen.mjs') || argv.includes('install')) return false;
  if (executable === 'node') {
    return (
      argv.some((arg) => arg.startsWith('integration-apps/react-vite-ssr/')) ||
      (argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture')
    );
  }
  if (executable !== 'pnpm') return false;
  const examplePackage = argv.some(
    (arg) => arg === '@fluojs/example-react-vite-ssr' || arg === '--filter=@fluojs/example-react-vite-ssr',
  );
  return (
    argv.includes('integration-apps/tsconfig.json') ||
    argv.some((arg) => /^integration-apps\/react-vite-ssr(?:\/|$)/u.test(arg)) ||
    (examplePackage &&
      argv.some((arg) => ['build', 'typecheck', 'typegen:check', 'test', 'test:browser'].includes(arg))) ||
    (argv.includes('vitest') &&
      argv.some((arg, index) => arg === '--project' && argv[index + 1] === 'examples') &&
      !argv.some((arg) => arg.startsWith('integration-apps/'))) ||
    (['typecheck', 'test', 'test:verify'].includes(argv[0]) && argv.length === 1)
  );
}

// Keep standalone consumers and smoke commands on the original task. Only the
// package suite and its runtime-local bootstrap belong on the second worker.
function splitScopedPackages(task) {
  const primary = task.id === 'packages-1';
  if (!primary && task.id !== 'compatibility-floor' && task.id !== 'compatibility-next') return [task];
  const suite = task.commands.find(({ argv }) => argv[0] === 'vitest' && argv[3] === 'packages');
  if (!suite) throw new TypeError(`missing scoped package suite: ${task.id}`);
  const shard = (index) => ({ ...suite, argv: [...suite.argv, `--shard=${index}/2`] });
  return [
    { ...task, commands: task.commands.map((command) => (command === suite ? shard(1) : command)) },
    {
      ...task,
      id: primary ? 'packages-2' : `${task.id}-2`,
      capabilities: primary ? ['packages-2'] : task.capabilities,
      commands: [...task.commands.filter(isCompatibilityBootstrap), shard(2)],
    },
  ];
}

/** Full-PR only: split one composite secondary definition into four package shards plus one smoke task. */
function expandCompatibilityTask(task) {
  const bootstrap = task.commands.filter(isCompatibilityBootstrap);
  const packagesIndex = task.commands.findIndex(
    ({ executable, argv }) =>
      executable === 'pnpm' && argv.includes('vitest') && argv.includes('--project') && argv.includes('packages'),
  );
  if (packagesIndex === -1) throw new TypeError(`compatibility task ${task.id} omits package tests`);
  const packagesCommand = task.commands[packagesIndex];
  const smoke = task.commands.filter(
    (_, index) => index !== packagesIndex && !isCompatibilityBootstrap(task.commands[index]),
  );
  if (!smoke.length) throw new TypeError(`compatibility task ${task.id} omits smoke/locked coverage`);
  return [1, 2, 3, 4]
    .map((shard) => {
      const id = `${task.id}-${shard}`;
      return {
        ...task,
        id,
        dependencies: [],
        inputs: [],
        outputs: [],
        commands: [
          ...bootstrap,
          {
            ...packagesCommand,
            argv: [
              ...packagesCommand.argv,
              `--shard=${shard}/4`,
              '--reporter=json',
              '--reporter=default',
              `--outputFile=/evidence/${id}-vitest.json`,
            ],
          },
        ],
      };
    })
    .concat([
      {
        ...task,
        id: `${task.id}-smoke`,
        dependencies: [],
        inputs: [],
        outputs: [],
        commands: [...bootstrap, ...smoke],
      },
    ]);
}

export function buildVerificationPlan({
  changedFiles,
  identity,
  manifest = readVerificationManifest(),
  profile = 'pr',
  recipe,
  lock = loadWorkspaceEnvironmentLock(),
  root = fileURLToPath(new URL('../../', import.meta.url)),
  forceFull = false,
}) {
  if (!Array.isArray(changedFiles) || changedFiles.some((file) => typeof file !== 'string')) {
    throw new TypeError('changedFiles must be an array of paths.');
  }
  if (!['pr', 'extended'].includes(profile)) throw new TypeError(`unknown verification profile: ${profile}`);
  if (typeof forceFull !== 'boolean') throw new TypeError('forceFull must be a boolean');
  if (!hasExactIdentity(identity) || !identity.clean)
    throw new TypeError('plan requires an exact clean source identity');
  if (
    manifest.hostChecks?.length !== 1 ||
    manifest.hostChecks[0].id !== 'runner-integration' ||
    manifest.hostChecks[0].executable !== 'node' ||
    manifest.hostChecks[0].cwd !== '.' ||
    JSON.stringify(manifest.hostChecks[0].argv) !==
      JSON.stringify(['--test', 'tooling/ci/verification-runner.docker-test.mjs'])
  ) {
    throw new TypeError('missing required host Docker integration check');
  }
  const definitions = companionDefinitions(manifest);
  const testCatalog = readVerificationCatalog(root, changedFiles, identity);
  const notApplicableCommands = [];
  const companionIds = companionChecks(changedFiles, manifest);
  const selection = resolveVerificationScope(changedFiles, {
    root,
    scope: manifest.scope,
    forceFull: forceFull || profile === 'extended',
  });
  const mode = selection.mode;
  const cleanDist = changedFiles.some(isCleanDistChange);
  const taskIds = new Set(manifest.tasks.map((task) => task.id));
  if (taskIds.size !== 17 || manifest.tasks.length !== 17)
    throw new TypeError('missing or duplicate required verification task');
  const required = [
    'build',
    'static',
    ...Array.from({ length: 4 }, (_, i) => `packages-${i + 1}`),
    'tooling-1',
    'tooling-2',
    'react-product',
    'starters',
    'studio',
    'compatibility-floor',
    'compatibility-next',
    'runtime-floor',
    'native-bun',
    'native-web',
    'packed',
  ];
  if (required.some((id) => !taskIds.has(id))) throw new TypeError('missing required capability task');
  const applicableBenchmark = changedFiles.some((file) => file.startsWith('tooling/benchmarks/http-comparison/'));
  const applicableReactBenchmark = changedFiles.some((file) =>
    file.startsWith('tooling/benchmarks/react-app-comparison/'),
  );
  let tasks = manifest.tasks.map((definition) => {
    if (
      !['primary', 'compat24', 'compat26', 'runtimeFloor'].includes(definition.runtime) ||
      !Array.isArray(definition.dependencies) ||
      !Array.isArray(definition.capabilities) ||
      !Array.isArray(definition.inputs) ||
      !Array.isArray(definition.outputs) ||
      !Array.isArray(definition.commands) ||
      definition.commands.length === 0
    ) {
      throw new TypeError(`malformed verification task: ${definition.id}`);
    }
    const commands = definition.commands
      .filter(
        (item) =>
          !item.when ||
          (item.when === 'isolated-benchmark' && applicableBenchmark) ||
          (item.when === 'react-app-benchmark' && applicableReactBenchmark) ||
          (item.when.startsWith('package:') &&
            (mode === 'full' || selection.packageNames.includes(item.when.slice(8)))),
      )
      .map((item) => {
        if (
          !['pnpm', 'node', 'bun'].includes(item.executable) ||
          !Array.isArray(item.argv) ||
          item.argv.some((arg) => typeof arg !== 'string') ||
          item.cwd !== '.'
        ) {
          throw new TypeError(`malformed command in ${definition.id}`);
        }
        const argv = item.argv.map((arg) => arg.replaceAll('{baseSha}', identity.baseSha));
        // The isolated benchmark graphs still use pnpm 10 manifest overrides and measurement baselines.
        if (item.when === 'isolated-benchmark' || item.when === 'react-app-benchmark') {
          argv.unshift('--package=pnpm@10.4.1', 'dlx', 'pnpm');
        }
        return { ...item, argv };
      });
    if (profile === 'extended' && definition.id.startsWith('compatibility-')) {
      const packages = commands.findIndex(({ argv }) => argv.includes('--project') && argv.includes('packages'));
      if (packages === -1) throw new TypeError(`compatibility task ${definition.id} omits package tests`);
      commands.splice(packages, 1);
      commands.push(
        ...[['typecheck'], ['exec', 'oxlint'], ['verify:public-export-tsdoc'], ['test:verify']].map((argv) => ({
          executable: 'pnpm',
          argv,
          cwd: '.',
        })),
      );
      const starter = commands.find((item) => item.env?.FLUO_CLI_SANDBOX_PROFILE);
      if (!starter) throw new TypeError(`compatibility task ${definition.id} omits starter coverage`);
      starter.env = { ...starter.env, FLUO_CLI_SANDBOX_PROFILE: 'full' };
    }
    if (profile === 'extended' && definition.id === 'starters') {
      commands.push({
        executable: 'pnpm',
        argv: ['--dir', 'packages/cli', 'sandbox:matrix'],
        cwd: '.',
        env: { FLUO_CLI_SANDBOX_PROFILE: 'full', FLUO_CLI_SANDBOX_DEPENDENCIES: 'fresh' },
      });
    }
    return {
      ...definition,
      commands,
      capabilities: definition.capabilities.filter(
        (capability) =>
          (capability !== 'isolated-benchmark' || applicableBenchmark) &&
          (capability !== 'react-app-benchmark' || applicableReactBenchmark),
      ),
    };
  });
  if (mode !== 'full') {
    const command = (executable, argv, env) => ({ executable, argv, cwd: '.', ...(env ? { env } : {}) });
    const install = command('pnpm', ['install', '--frozen-lockfile']);
    const task = (id) => tasks.find((item) => item.id === id);
    const selected = new Set(['static', ...selection.tasks]);
    const packagePaths = selection.packageDirectories
      .filter((path) => path.startsWith('packages/'))
      .map((path) => `${path}/`);
    const examplePaths = selection.packageDirectories
      .filter((path) => path.startsWith('integration-apps/'))
      .map((path) => `${path}/`);
    const appPaths = selection.packageDirectories.filter((path) => path.startsWith('apps/')).map((path) => `${path}/`);
    const toolingPaths = [
      ...new Set([
        ...selection.toolingPaths.filter((path) => !path.endsWith('.mjs')),
        ...selection.packageDirectories.filter((path) => path.startsWith('tooling/')).map((path) => `${path}/`),
      ]),
    ].sort();
    const docs =
      companionIds.includes('documentation-governance') ||
      changedFiles.some((path) => isProsePath(path) && !path.startsWith('.changeset/'));
    const needsBuild = mode === 'scoped' && selection.buildDirectories.length > 0;
    if (needsBuild) selected.add('build');
    const buildCommands = [install, command('pnpm', ['-r', ...selection.buildFilters, '--if-present', 'run', 'build'])];
    if (selected.has('runtime-floor')) buildCommands.push(...task('build').commands.slice(2));
    task('build').commands = buildCommands;
    task('build').outputs = [
      'build.tar',
      'build.json',
      ...(selected.has('runtime-floor') ? ['runtime-floor.tar'] : []),
    ];
    task('build').capabilities = ['install', 'build', ...(selected.has('runtime-floor') ? ['runtime-bundle'] : [])];
    const staticTask = task('static');
    staticTask.dependencies = needsBuild ? ['build'] : [];
    staticTask.inputs = needsBuild ? ['build.tar'] : [];
    staticTask.outputs = [];
    staticTask.commands = [install, command('pnpm', ['format:check'])];
    staticTask.capabilities = ['format', 'changeset', 'platform-governance'];
    const typecheckNames = selection.typecheckNames;
    if (typecheckNames.length) {
      staticTask.commands.push(
        command('pnpm', [
          '-r',
          ...typecheckNames.map((name) => `--filter=${name}`),
          '--if-present',
          'run',
          'typecheck',
        ]),
      );
      staticTask.capabilities.push('typecheck');
    }
    if (examplePaths.length) {
      staticTask.commands.push(command('pnpm', ['exec', 'tsc', '-p', 'integration-apps/tsconfig.json', '--noEmit']));
      if (!staticTask.capabilities.includes('typecheck')) staticTask.capabilities.push('typecheck');
    }
    if (toolingPaths.length) {
      staticTask.commands.push(command('pnpm', ['exec', 'tsc', '-p', 'tsconfig.tools.json', '--noEmit']));
    }
    const lintPaths = selection.packageDirectories.length
      ? selection.packageDirectories
      : changedFiles.filter((path) => /\.(?:[cm]?[jt]sx?|json)$/u.test(path));
    if (lintPaths.length) {
      staticTask.commands.push(
        command('pnpm', ['exec', 'oxlint', '--no-error-on-unmatched-pattern', ...lintPaths]),
        command('pnpm', ['verify:public-export-tsdoc']),
      );
      staticTask.capabilities.push('lint', 'declaration-importers');
    }
    staticTask.commands.push(
      command('pnpm', ['verify:platform-consistency-governance']),
      command('node', [
        'tooling/release/verify-changeset-release-lane.mjs',
        '--lane=stable',
        `--base-ref=${identity.baseSha}`,
      ]),
    );
    if (docs) {
      staticTask.commands.push(command('pnpm', ['verify:docs']));
      staticTask.capabilities.push('docs', 'documentation-governance');
    }
    if (companionIds.includes('source-copy-inventory')) {
      staticTask.commands.push(command('node', ['--test', 'tooling/ci/prepared-build.test.mjs']));
      staticTask.capabilities.push('source-copy-inventory');
    }
    if (packagePaths.length) {
      selected.add('packages-1');
      // Consume restored dist before package tests exercise destructive writers.
      task('packages-1').commands = [
        install,
        ...task('packages-1').commands.filter(({ when }) => when?.startsWith('package:')),
        command('pnpm', ['vitest', 'run', '--project', 'packages', ...packagePaths, '--maxWorkers=1']),
      ];
      for (const id of ['compatibility-floor', 'compatibility-next']) {
        selected.add(id);
        task(id).commands = [
          install,
          buildCommands[1],
          command('pnpm', ['vitest', 'run', '--project', 'packages', ...packagePaths, '--maxWorkers=1']),
        ];
        if (selected.has('starters'))
          task(id).commands.push(
            command('pnpm', ['--dir', 'packages/cli', 'sandbox:matrix'], {
              FLUO_CLI_SANDBOX_PROFILE: 'smoke',
              FLUO_CLI_SANDBOX_DEPENDENCIES: 'locked',
            }),
          );
      }
    }
    if (
      examplePaths.length ||
      appPaths.length ||
      toolingPaths.length ||
      selection.toolingPaths.some((path) => path.endsWith('.mjs'))
    ) {
      selected.add('tooling-1');
      const tooling = task('tooling-1');
      const product = examplePaths.includes('integration-apps/react-vite-ssr/');
      tooling.commands = [install];
      tooling.capabilities = [];
      for (const [project, paths] of [
        ['apps', appPaths],
        ['examples', examplePaths],
        ['tooling', toolingPaths],
      ]) {
        if (!paths.length) continue;
        tooling.commands.push(command('pnpm', ['vitest', 'run', '--project', project, ...paths, '--maxWorkers=1']));
        tooling.capabilities.push(project === 'tooling' ? 'tooling-1' : project);
      }
      const nodePaths = selection.toolingPaths.filter((path) => path.endsWith('.mjs'));
      if (nodePaths.length) {
        const nodeTests = command('node', ['--test', ...nodePaths]);
        tooling.commands.push(nodeTests);
        if (!selected.has('compatibility-floor')) {
          selected.add('compatibility-floor');
          task('compatibility-floor').commands = [install, buildCommands[1]];
        }
        task('compatibility-floor').commands.push(nodeTests);
      }
      if (product) {
        const original = manifest.tasks.find((item) => item.id === 'tooling-1');
        tooling.commands.push(
          ...original.commands.filter((item) =>
            item.argv.some((arg) => arg.startsWith('integration-apps/react-vite-ssr/tests/')),
          ),
        );
        selected.add('react-product');
      }
    }
    tasks = tasks.filter(({ id }) => selected.has(id));
    if (
      packagePaths.length &&
      testCatalog.packages.filter((file) => packagePaths.some((path) => file.startsWith(path))).length >=
        WIDE_PACKAGE_SELECTION
    ) {
      tasks = tasks.flatMap(splitScopedPackages);
    }
    for (const item of tasks) {
      if (!needsBuild) {
        item.dependencies = item.dependencies.filter((id) => id !== 'build');
        item.inputs = [];
      }
    }
  }
  if (profile === 'pr' && mode === 'full') {
    if (
      changedFiles.some(
        (path) => (path.startsWith('.agents/') || path.startsWith('tooling/')) && /\.(?:[cm]?[jt]s)$/u.test(path),
      )
    ) {
      tasks
        .find(({ id }) => id === 'compatibility-floor')
        .commands.push({ executable: 'pnpm', argv: ['test:node'], cwd: '.' });
    }
    tasks = tasks.flatMap((task) => (task.id.startsWith('compatibility-') ? expandCompatibilityTask(task) : [task]));
  }
  if (!testCatalog.apps.length) {
    const reason = 'no-suite: apps has no matching test files in target checkout';
    for (const task of tasks) {
      task.commands = task.commands.filter((command) => {
        if (
          command.executable !== 'pnpm' ||
          !command.argv.includes('vitest') ||
          command.argv[command.argv.indexOf('--project') + 1] !== 'apps'
        )
          return true;
        notApplicableCommands.push({ taskId: task.id, command, reason });
        return false;
      });
      task.capabilities = task.capabilities.filter((capability) => capability !== 'apps');
    }
    if (mode !== 'full')
      tasks = tasks.filter(
        (task) =>
          task.id !== 'tooling-1' || task.commands.some(({ argv }) => argv.join(' ') !== 'install --frozen-lockfile'),
      );
  }
  // Resolve preparation after all scoped reconstruction, compatibility expansion
  // and no-suite filtering. Each consumer restores only package dist, not artifacts.
  for (const task of tasks) {
    const commands = task.commands.filter(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs'));
    task.commands = commands;
    const consumer = commands.findIndex(consumesReactTypegen);
    if (consumer === -1) continue;
    const prefix = commands.slice(0, consumer);
    let bootstrap = prefix.findLastIndex(isCompatibilityBootstrap);
    if (
      (!task.inputs.includes('build.tar') &&
        !prefix.some((command) => isCompatibilityBootstrap(command) && command.argv.includes('build'))) ||
      (mode !== 'full' &&
        ['packages/cli', 'packages/react', 'packages/platform-fastify', 'packages/validation', 'packages/vite'].some(
          (directory) => !selection.buildDirectories.includes(directory),
        ))
    ) {
      // The all-examples compiler also reads React when only another example changed.
      commands.splice(bootstrap + 1, 0, {
        executable: 'pnpm',
        argv: [
          '-r',
          '--filter=@fluojs/cli...',
          '--filter=@fluojs/example-react-vite-ssr^...',
          '--if-present',
          'run',
          'build',
        ],
        cwd: '.',
      });
      bootstrap += 1;
    }
    commands.splice(bootstrap + 1, 0, {
      executable: 'node',
      argv: ['tooling/ci/prepare-react-typegen.mjs'],
      cwd: '.',
    });
  }
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  for (const task of tasks) {
    if (task.dependencies.some((dependency) => !taskById.has(dependency) || dependency === task.id)) {
      throw new TypeError(`missing dependency or cycle for ${task.id}`);
    }
  }
  const seen = new Set();
  const visiting = new Set();
  const visit = (id) => {
    if (visiting.has(id)) throw new TypeError(`verification task cycle: ${id}`);
    if (seen.has(id)) return;
    visiting.add(id);
    for (const dependency of taskById.get(id).dependencies) visit(dependency);
    visiting.delete(id);
    seen.add(id);
  };
  for (const task of tasks) visit(task.id);
  const capabilityTasks = {};
  for (const task of tasks) {
    for (const capability of task.capabilities) {
      (capabilityTasks[capability] ??= []).push(task.id);
    }
  }
  for (const id of companionIds) {
    if (!definitions.has(id) || !capabilityTasks[id]?.length)
      throw new TypeError(`missing companion capability: ${id}`);
  }
  for (const rule of manifest.rules) {
    if (!rule || typeof rule.prefix !== 'string' || !Array.isArray(rule.commands))
      throw new TypeError('malformed manifest rule');
  }
  const environmentLockDigest = digest(JSON.stringify(lock));
  const imageKey = imageKeyFor(lock, recipe?.dockerfile, recipe?.installer);
  const plan = {
    changedFiles: [...changedFiles],
    cleanDist,
    capabilityTasks,
    companionChecks: companionIds,
    environment: { lock, lockDigest: environmentLockDigest, imageKey },
    executions: planExecutions(tasks, testCatalog, manifest),
    intentionalOverlap: manifest.intentionalOverlap,
    hostChecks: manifest.hostChecks,
    identity,
    manifestDigest: digest(JSON.stringify(manifest)),
    mode,
    notApplicableCapabilities: {
      ...Object.fromEntries(
        manifest.tasks
          .flatMap((task) => task.capabilities)
          .filter((capability) => !capabilityTasks[capability])
          .map((capability) => [capability, 'outside changed workspace and explicit companion closure']),
      ),
      ...(applicableBenchmark ? {} : { 'isolated-benchmark': 'no isolated benchmark changes' }),
      ...(applicableReactBenchmark ? {} : { 'react-app-benchmark': 'no React comparison changes' }),
      ...(testCatalog.apps.length ? {} : { apps: 'no-suite: apps has no matching test files in target checkout' }),
    },
    notApplicableCommands,
    profile,
    forceFull,
    selection,
    source: { headSha: identity.headSha, treeSha: identity.treeSha, baseSha: identity.baseSha },
    tasks,
    testCatalog,
    version: 2,
  };
  return { ...plan, semanticDigest: semanticPlanDigest(plan) };
}

function hasExactIdentity(identity) {
  return Boolean(
    identity &&
    typeof identity.root === 'string' &&
    identity.root.length > 0 &&
    typeof identity.baseRef === 'string' &&
    identity.baseRef.length > 0 &&
    typeof identity.clean === 'boolean' &&
    DIGEST.test(identity.worktreeStatusDigest) &&
    [identity.headSha, identity.treeSha, identity.baseSha, identity.mergeBase].every((value) => SHA.test(value)) &&
    [identity.changedFilesDigest, identity.diffDigest].every((value) => DIGEST.test(value)),
  );
}

function commandRequiresNpm({ executable, argv }) {
  if (executable === 'node') {
    return argv[0] === 'tooling/ci/react-product-acceptance.mjs' && argv[1] === 'capture' && argv[2] === 'starters';
  }
  if (executable !== 'pnpm') return false;
  if (
    argv[0] === 'test:verify' ||
    argv.includes('sandbox:matrix') ||
    argv.includes('test:browser') ||
    (argv[0] === 'exec' && argv[1] === 'npm')
  )
    return true;
  if (argv[0] !== 'vitest' || argv[1] !== 'run') return false;
  if (argv.includes('--project') && !argv.includes('packages')) return false;
  // The local scaffold packs with npm; the packed declaration test installs
  // with npm. Match their test inputs, not the (larger) build closure.
  const filters = argv.filter((arg) => arg.startsWith('packages/'));
  return (
    !filters.length ||
    filters.some(
      (filter) =>
        'packages/cli/src/new/scaffold.test.ts'.startsWith(filter) ||
        'packages/email/src/node/packed-consumer-typecheck.test.ts'.startsWith(filter),
    )
  );
}

export function taskToolPolicy(lock, task) {
  const floor = task.runtime === 'runtimeFloor';
  return {
    node: lock.node[floor ? 'floor' : task.runtime].version,
    pnpm: floor ? undefined : lock.pnpm.version,
    requiresNpm: !floor && task.commands.some(commandRequiresNpm),
  };
}

export function selectedToolsMatch(policy, selected) {
  if (selected?.node !== `v${policy.node}` || selected.pnpm !== policy.pnpm) return false;
  // npm ships inside the locked Node archive, without its own version pin.
  // Earlier non-floor results also observed it on commands that don't use it.
  if (selected.npm === undefined) return !policy.requiresNpm;
  return policy.pnpm !== undefined && typeof selected.npm === 'string' && /^\d+\.\d+\.\d+$/u.test(selected.npm);
}

export function laneReviewKey({ work_sha256, reviews_sha256, headSha, baseSha, reviewAcceptedAt }) {
  return digest(JSON.stringify([work_sha256, reviews_sha256, headSha, baseSha, reviewAcceptedAt]));
}

export function matchesLaneReview(review, source, startedAt) {
  return (
    schemaFailure(receiptSchema.properties.laneReview, review, 'laneReview') === null &&
    review.headSha === source.headSha &&
    review.baseSha === source.baseSha &&
    isoTimestamp(review.reviewAcceptedAt) &&
    Date.parse(review.reviewAcceptedAt) < Date.parse(startedAt)
  );
}

export function validateReceipt(receipt, recipe) {
  const validation = validateEnvelope(receipt, recipe);
  if (!validation.valid) return validation;
  try {
    for (const result of [receipt.hostChecks, ...receipt.taskResults]) checkLogOrigins(result);
    checkLocalLaunch(receipt.hostChecks, receipt.taskResults);
  } catch (error) {
    return { valid: false, reason: error.message };
  }
  return validation;
}

function validateEnvelope(receipt, recipe) {
  const failure = schemaFailure(receiptSchema, receipt, 'receipt');
  if (failure !== null) return { valid: false, reason: failure };
  if (receipt.version !== 2 || !passed(receipt)) {
    return { valid: false, reason: 'receipt is not a passed v2 receipt' };
  }
  if (
    !hasExactIdentity(receipt.identity) ||
    !receipt.identity.clean ||
    !DIGEST.test(receipt.manifestDigest) ||
    !DIGEST.test(receipt.planDigest) ||
    !DIGEST.test(receipt.environmentLockDigest) ||
    receipt.source.headSha !== receipt.identity.headSha ||
    receipt.source.treeSha !== receipt.identity.treeSha ||
    receipt.source.baseSha !== receipt.identity.baseSha ||
    receipt.imageIdentity.key !== receipt.environment.imageKey ||
    !/^sha256:[0-9a-f]{64}$/u.test(receipt.imageIdentity.id ?? '')
  ) {
    return { valid: false, reason: 'receipt identity or digest is malformed' };
  }
  if (
    !isoTimestamp(receipt.startedAt) ||
    !isoTimestamp(receipt.completedAt) ||
    Date.parse(receipt.completedAt) < Date.parse(receipt.startedAt)
  ) {
    return { valid: false, reason: 'receipt timestamps are malformed' };
  }
  if (
    !receipt.environment.lock ||
    !Array.isArray(receipt.taskResults) ||
    receipt.taskResults.length === 0 ||
    !Array.isArray(receipt.logs) ||
    !Array.isArray(receipt.artifacts) ||
    digest(JSON.stringify(receipt.environment.lock)) !== receipt.environmentLockDigest
  ) {
    return { valid: false, reason: 'receipt is missing environment or task evidence' };
  }
  const host = receipt.hostChecks;
  if (
    !isDeepStrictEqual(receipt.laneReview, host?.laneReview) ||
    (receipt.laneReview !== undefined && !matchesLaneReview(receipt.laneReview, receipt.source, receipt.startedAt))
  ) {
    return { valid: false, reason: 'receipt lane review mismatch' };
  }
  const stages = receipt.stages.map((stage) => stage.id);
  const expected = ['host', 'environment', ...receipt.taskResults.map((task) => task.taskId), 'aggregate'];
  if (
    !receipt.stages.every(passed) ||
    stages.length !== expected.length ||
    stages[0] !== 'host' ||
    stages[1] !== 'environment' ||
    stages.at(-1) !== 'aggregate' ||
    !expected.every((id) => stages.includes(id)) ||
    [host, ...receipt.taskResults].some(
      (result) =>
        result?.attempt !== receipt.attempt || result.observations.some((report) => report.attempt !== receipt.attempt),
    )
  ) {
    return { valid: false, reason: 'receipt execution attempt or stage is incomplete' };
  }
  if (
    !passedResult(host, 'host-checks') ||
    host.planDigest !== receipt.planDigest ||
    host.headSha !== receipt.source.headSha ||
    host.treeSha !== receipt.source.treeSha ||
    !Array.isArray(host.commands) ||
    host.commands.length === 0 ||
    !host.commands.every(passedCommand) ||
    !Array.isArray(host.logs) ||
    host.logs.length !== host.commands.length
  ) {
    return { valid: false, reason: 'receipt is missing successful host integration evidence' };
  }
  // Only the local host commands share the receipt writer's clock.
  if (
    host.taskId !== undefined ||
    host.startedAt !== receipt.startedAt ||
    !orderedWithin(receipt.startedAt, receipt.completedAt, host.commands)
  ) {
    return { valid: false, reason: 'receipt host timeline mismatch' };
  }
  if (!receipt.taskResults.every(validTaskTimeline)) return { valid: false, reason: 'receipt task timeline mismatch' };
  if (
    receipt.taskResults.some(
      (result) =>
        !passedResult(result, result.taskId) ||
        result.headSha !== receipt.source.headSha ||
        result.treeSha !== receipt.source.treeSha ||
        result.planDigest !== receipt.planDigest ||
        result.imageKey !== receipt.imageIdentity.key ||
        result.imageId !== receipt.imageIdentity.id ||
        !Array.isArray(result.commands) ||
        result.commands.length === 0 ||
        result.commands.some(
          (item) =>
            !passedCommand(item) ||
            [item.identityBefore, item.identityAfter].some(
              (boundary) =>
                boundary?.headSha !== receipt.source.headSha ||
                boundary?.treeSha !== receipt.source.treeSha ||
                boundary?.statusDigest !== digest(''),
            ),
        ),
    )
  ) {
    return { valid: false, reason: 'receipt task is failed, incomplete or stale' };
  }
  try {
    for (const result of receipt.taskResults) {
      validateVerificationEnvironment(
        { lock: receipt.environment.lock, actual: result.environment, imageKey: receipt.imageIdentity.key },
        recipe,
      );
    }
  } catch (error) {
    return { valid: false, reason: `receipt environment mismatch: ${error.message}` };
  }
  if (
    new Set(receipt.taskResults.map((item) => item.taskId)).size !== receipt.taskResults.length ||
    !receipt.logs.every((item) => typeof item.path === 'string' && DIGEST.test(item.digest)) ||
    !receipt.artifacts.every((item) => typeof item.path === 'string' && DIGEST.test(item.digest))
  ) {
    return { valid: false, reason: 'receipt task/log/artifact evidence is malformed' };
  }
  const inventory = new Map(receipt.logs.map((file) => [file.path, file.digest]));
  const outputs = new Map(receipt.artifacts.map((file) => [file.path, file.digest]));
  const hostFile = receipt.logs.find((file) => file.path.endsWith('/results/host-checks.json'));
  if (
    !hostFile ||
    inventory.size !== receipt.logs.length ||
    outputs.size !== receipt.artifacts.length ||
    isAbsolute(hostFile.path) ||
    normalize(hostFile.path) !== hostFile.path ||
    hostFile.path.startsWith('../')
  ) {
    return { valid: false, reason: 'receipt has missing or duplicate evidence paths' };
  }
  const directory = dirname(hostFile.path);
  for (const result of [host, ...receipt.taskResults]) {
    const id = result === host ? 'host' : result.taskId;
    try {
      checkTaskOutputs(result);
    } catch (error) {
      return { valid: false, reason: error.message };
    }
    if (
      !Array.isArray(result.logs) ||
      result.logs.length !== result.commands.length ||
      !result.logs.every((log, index) => ownsCommandLog(id, index, log)) ||
      !inventory.delete(`${directory}/${result === host ? 'host-checks' : id}.json`)
    ) {
      return { valid: false, reason: `receipt command log ownership mismatch: ${id}` };
    }
    for (const file of [...result.logs, ...result.reports]) {
      const path = `${directory}/${file.path}`;
      if (inventory.get(path) !== file.digest || !inventory.delete(path)) {
        return { valid: false, reason: `receipt mismatched or repeated log: ${id}` };
      }
    }
    for (const file of result.artifacts ?? []) {
      const path = `${dirname(directory)}/artifacts/${file.path}`;
      if (outputs.get(path) !== file.digest || !outputs.delete(path)) {
        return { valid: false, reason: `receipt mismatched or repeated artifact: ${id}` };
      }
    }
  }
  if (inventory.size || outputs.size) return { valid: false, reason: 'receipt contains unowned evidence' };
  return { valid: true };
}

export function receiptIsCurrent(receipt, identity, recipe) {
  return (
    validateReceipt(receipt, recipe).valid &&
    hasExactIdentity(identity) &&
    receipt.identity.clean &&
    identity.clean &&
    [
      'root',
      'baseRef',
      'headSha',
      'treeSha',
      'baseSha',
      'mergeBase',
      'changedFilesDigest',
      'diffDigest',
      'worktreeStatusDigest',
    ].every((key) => receipt.identity[key] === identity[key])
  );
}

export function receiptMatchesPlan(receipt, identity, plan, recipe) {
  if (
    !receiptIsCurrent(receipt, identity, recipe) ||
    !plan ||
    typeof plan !== 'object' ||
    plan.version !== 2 ||
    receipt.profile !== plan.profile ||
    (receipt.forceFull ?? false) !== plan.forceFull ||
    JSON.stringify(receipt.source) !== JSON.stringify(plan.source) ||
    receipt.manifestDigest !== plan.manifestDigest ||
    receipt.planDigest !== semanticPlanDigest(plan) ||
    receipt.environmentLockDigest !== plan.environment.lockDigest ||
    receipt.imageIdentity.key !== plan.environment.imageKey ||
    JSON.stringify(receipt.capabilityTasks) !== JSON.stringify(plan.capabilityTasks) ||
    JSON.stringify(receipt.hostChecks.commands.map(({ command }) => command)) !== JSON.stringify(plan.hostChecks) ||
    !Array.isArray(plan.tasks) ||
    receipt.taskResults.length !== plan.tasks.length
  ) {
    return false;
  }
  try {
    compareExecutions(plan, receipt.taskResults, {
      host: receipt.hostChecks,
      attempt: plan.attempt ?? receipt.attempt,
    });
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
  return plan.tasks.every((expected) => {
    const result = receipt.taskResults.find((item) => item.taskId === expected.id);
    return (
      result &&
      result.commands.length === expected.commands.length &&
      selectedToolsMatch(taskToolPolicy(plan.environment.lock, expected), result.environment.selected) &&
      expected.outputs.every((name) =>
        result.artifacts.some((file) => file.path === name || file.path.startsWith(`${name}/`)),
      ) &&
      result.commands.every((item, index) => JSON.stringify(item.command) === JSON.stringify(expected.commands[index]))
    );
  });
}

export function validateReceiptEvidence(receipt, { worktree, receiptPath, receiptSha256 }, recipe) {
  // executionReports below checks the original bytes after the runner's
  // detailed inventory checks, not just the references in the envelope.
  const validation = validateEnvelope(receipt, recipe);
  if (!validation.valid) return validation;
  if (typeof worktree !== 'string' || typeof receiptPath !== 'string' || !DIGEST.test(receiptSha256)) {
    return { valid: false, reason: 'receipt evidence reference is malformed' };
  }
  const root = resolve(worktree);
  const evidenceRoot = resolve(root, '.omo', 'verification');
  const candidateReceipt = resolve(root, receiptPath);
  if (!nestedPath(evidenceRoot, candidateReceipt) || !existsSync(candidateReceipt)) {
    return { valid: false, reason: 'receipt evidence path escapes or is missing' };
  }
  let realEvidenceRoot;
  let realReceipt;
  let realWorktree;
  try {
    realWorktree = realpathSync(root);
    realEvidenceRoot = realpathSync(evidenceRoot);
    realReceipt = realpathSync(candidateReceipt);
  } catch {
    return { valid: false, reason: 'receipt evidence path is unresolved' };
  }
  if (
    realEvidenceRoot !== resolve(realWorktree, '.omo', 'verification') ||
    !nestedPath(realEvidenceRoot, realReceipt)
  ) {
    return { valid: false, reason: 'receipt evidence path escapes' };
  }
  const receiptBytes = readFileSync(realReceipt);
  if (digest(receiptBytes) !== receiptSha256) {
    return { valid: false, reason: 'receipt evidence digest is stale' };
  }
  try {
    if (JSON.stringify(JSON.parse(receiptBytes)) !== JSON.stringify(receipt)) {
      return { valid: false, reason: 'receipt content differs from the referenced bytes' };
    }
    return validateReceiptOriginals(receipt, root);
  } catch (error) {
    return { valid: false, reason: `receipt execution evidence invalid: ${error.message}` };
  }
}

// The producer has a validated envelope but no published receipt yet.
export function validateReceiptOriginals(receipt, root) {
  const evidenceRoot = resolve(root, '.omo', 'verification');
  const realWorktree = realpathSync(root);
  const realEvidenceRoot = resolve(realWorktree, '.omo', 'verification');
  for (const file of [...receipt.logs, ...receipt.artifacts]) {
    const candidate = resolve(root, file.path);
    if (!nestedPath(evidenceRoot, candidate) || !existsSync(candidate)) {
      return { valid: false, reason: 'receipt log or artifact path escapes or is missing' };
    }
    try {
      const actual = realpathSync(candidate);
      if (
        !nestedPath(realEvidenceRoot, actual) ||
        actual !== resolve(realWorktree, file.path) ||
        digest(readFileSync(actual)) !== file.digest
      ) {
        return { valid: false, reason: 'receipt log or artifact digest is stale' };
      }
    } catch {
      return { valid: false, reason: 'receipt log or artifact path is unresolved' };
    }
  }
  try {
    for (const result of [...receipt.taskResults, receipt.hostChecks]) {
      const host = result === receipt.hostChecks;
      const name = host ? 'host-checks' : result.taskId;
      const file = receipt.logs.find((log) => log.path.endsWith(`/results/${name}.json`));
      const path = resolve(root, file.path);
      const bytes = readFileSync(path);
      if (digest(bytes) !== file.digest || JSON.stringify(JSON.parse(bytes)) !== JSON.stringify(result)) {
        return { valid: false, reason: `receipt ${host ? 'host integration' : `task result ${name}`} is stale` };
      }
      if (name === 'build') checkBuildMetadata(result);
      const task = { id: host ? 'host' : name, commands: result.commands.map((item) => item.command) };
      if (JSON.stringify(executionReports(task, result, dirname(path))) !== JSON.stringify(result.reports)) {
        return { valid: false, reason: `receipt execution report changed: ${name}` };
      }
    }
    checkLocalLaunch(receipt.hostChecks, receipt.taskResults);
    const directory = dirname(receipt.logs.find((file) => file.path.endsWith('/results/host-checks.json')).path);
    checkResultFiles(resolve(root, directory), [...receipt.taskResults, receipt.hostChecks]);
    checkArtifactDirectory(
      resolve(root, directory, '..', 'artifacts'),
      receipt.taskResults.flatMap((task) => task.artifacts.map((file) => file.path)),
    );
  } catch (error) {
    return { valid: false, reason: `receipt execution evidence invalid: ${error.message}` };
  }
  return { valid: true };
}

export function manifestPath(root) {
  return resolve(root, 'tooling/ci/local-verification-manifest.json');
}
