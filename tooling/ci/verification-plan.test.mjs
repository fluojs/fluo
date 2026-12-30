import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { buildVerificationPlan, readVerificationManifest } from './local-verification.mjs';
import { collectIdentity } from './verify-local.mjs';

const identity = {
  baseRef: 'origin/main',
  baseSha: 'b'.repeat(40),
  changedFilesDigest: 'c'.repeat(64),
  clean: true,
  diffDigest: 'd'.repeat(64),
  headSha: 'a'.repeat(40),
  mergeBase: 'e'.repeat(40),
  root: '/repo',
  treeSha: 'f'.repeat(40),
  worktreeStatusDigest: '0'.repeat(64),
};

function catalogFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-test-catalog-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  };
  put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
  put('apps/docs/package.json', JSON.stringify({ name: 'fixture-docs', scripts: { typecheck: 'tsc --noEmit' } }));
  put('apps/other/package.json', '{"name":"fixture-other"}');
  put('apps/docs/index.ts', 'export const value = 1;');
  const manifest = readVerificationManifest();
  put('tooling/ci/local-verification-manifest.json', JSON.stringify(manifest));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  const commit = () => {
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  return { root, put, commit, manifest };
}

test('catalog: absent apps suite -> explicit exclusion without losing full or docs coverage', (t) => {
  const { root, manifest } = catalogFixture(t);

  for (const options of [{}, { forceFull: true }, { profile: 'extended' }]) {
    const plan = buildVerificationPlan({ changedFiles: ['apps/docs/index.ts'], identity, root, manifest, ...options });

    assert.equal(plan.capabilityTasks.apps, undefined);
    assert.equal(plan.notApplicableCapabilities.apps, 'no-suite: apps has no matching test files in target checkout');
    assert.ok(
      plan.notApplicableCommands.some(
        ({ command, reason }) => command.argv.includes('apps') && reason.startsWith('no-suite:'),
      ),
    );
    assert.deepEqual(plan.tasks.find(({ id }) => id === 'static').outputs, []);
    assert.ok(plan.capabilityTasks.typecheck);
    if (options.forceFull || options.profile === 'extended') {
      assert.equal(plan.tasks.length, options.profile === 'extended' ? 17 : 25);
      const tooling = plan.tasks.find(({ id }) => id === 'tooling-1');
      assert.ok(tooling.commands.some(({ argv }) => argv.includes('examples')));
      assert.ok(tooling.commands.some(({ argv }) => argv.includes('--shard=1/2')));
      assert.ok(!tooling.commands.some(({ argv }) => argv.includes('tooling/ci/react-product-acceptance.mjs')));
      assert.ok(
        plan.tasks
          .find(({ id }) => id === 'react-product')
          .commands.some(({ argv }) => argv.includes('tooling/ci/react-product-acceptance.mjs')),
      );
    } else {
      assert.deepEqual(
        plan.tasks.map(({ id }) => id),
        ['static'],
      );
    }
  }
});

test('catalog: future apps test -> automatically selected from target root', (t) => {
  const { root, put, manifest } = catalogFixture(t);
  put(
    'apps/docs/index.test.ts',
    'import {test,expect} from "vitest";import {value} from "./index";test("value",()=>expect(value).toBe(1));',
  );
  put('apps/docs/.next/ignored.test.ts', 'throw Error("excluded");');
  put('apps/docs/node_modules/dependency/ignored.test.ts', 'throw Error("dependency");');

  const plan = buildVerificationPlan({ changedFiles: ['apps/docs/index.ts'], identity, root, manifest });

  assert.deepEqual(plan.capabilityTasks.apps, ['tooling-1']);
  assert.equal(plan.notApplicableCapabilities.apps, undefined);
  assert.deepEqual(plan.testCatalog.apps, ['apps/docs/index.test.ts']);

  put('apps/docs/value.spec.ts', 'import {test} from "vitest";test("missed",()=>{});');
  assert.throws(
    () => buildVerificationPlan({ changedFiles: ['apps/docs/value.spec.ts'], identity, root, manifest }),
    /unowned test file: apps\/docs\/value\.spec\.ts/u,
  );
});

for (const operation of ['delete', 'owner-rename', 'pattern-rename']) {
  test(`catalog: last apps test ${operation} -> rejects coverage loss instead of no-suite`, (t) => {
    const { root, put, commit, manifest } = catalogFixture(t);
    put('apps/docs/index.test.ts', 'export const tested = true;');
    const base = commit();
    if (operation === 'delete') rmSync(join(root, 'apps/docs/index.test.ts'));
    else
      renameSync(
        join(root, 'apps/docs/index.test.ts'),
        join(root, operation === 'owner-rename' ? 'apps/other/index.test.ts' : 'apps/docs/index.ts'),
      );
    commit();
    const actual = collectIdentity(root, base);

    assert.throws(
      () => buildVerificationPlan({ changedFiles: actual.changedFiles, identity: actual, root, manifest }),
      /coverage-loss.*apps\/docs/u,
    );
  });
}

for (const archive of [true, false]) {
  test(`catalog: package retirement ${archive ? 'with archive docs' : 'with no remaining files'} -> no coverage-loss`, (t) => {
    const { root, put, commit, manifest } = catalogFixture(t);
    put('packages/retired-platform/package.json', JSON.stringify({ name: '@fluojs/retired-platform' }));
    put('packages/retired-platform/src/adapter.test.ts', 'export const retired = true;');
    const base = commit();
    rmSync(join(root, 'packages/retired-platform/src'), { recursive: true, force: true });
    rmSync(join(root, 'packages/retired-platform/package.json'));
    if (archive) put('packages/retired-platform/README.md', '# Archived package\n');
    commit();
    const actual = collectIdentity(root, base);

    const plan = buildVerificationPlan({ changedFiles: actual.changedFiles, identity: actual, root, manifest });

    assert.equal(plan.mode, 'full');
    assert.equal(plan.tasks.length, 25);
    assert.deepEqual(plan.testCatalog.packages, []);
  });
}

for (const scenario of [
  { name: 'unknown owner without a base manifest', baseManifest: false, targetManifest: false, remainingSource: false },
  { name: 'active package losing its last test', baseManifest: true, targetManifest: true, remainingSource: false },
  { name: 'removed manifest with remaining source', baseManifest: true, targetManifest: false, remainingSource: true },
]) {
  test(`catalog: package retirement ${scenario.name} -> keeps coverage-loss`, (t) => {
    const { root, put, commit, manifest } = catalogFixture(t);
    if (scenario.baseManifest)
      put('packages/retired-platform/package.json', JSON.stringify({ name: '@fluojs/retired-platform' }));
    put('packages/retired-platform/src/index.test.ts', 'export const tested = true;');
    if (scenario.remainingSource) put('packages/retired-platform/src/index.ts', 'export const live = true;');
    const base = commit();
    rmSync(join(root, 'packages/retired-platform/src/index.test.ts'));
    if (scenario.baseManifest && !scenario.targetManifest) rmSync(join(root, 'packages/retired-platform/package.json'));
    put('packages/retired-platform/README.md', '# Archive notice\n');
    commit();
    const actual = collectIdentity(root, base);

    const buildPlan = () =>
      buildVerificationPlan({ changedFiles: actual.changedFiles, identity: actual, root, manifest });

    assert.throws(buildPlan, /coverage-loss: packages\/retired-platform/u);
  });
}

test('catalog: unowned package spec alongside a passing suite -> fails before selection', (t) => {
  const { root, put, commit, manifest } = catalogFixture(t);
  put('packages/http/src/owned.test.ts', 'import {test} from "vitest";test("owned",()=>{});');
  const base = commit();
  put('packages/http/src/unowned.spec.ts', 'import {test} from "vitest";test("missed",()=>{throw Error("missed")});');
  commit();
  const actual = collectIdentity(root, base);

  assert.throws(
    () => buildVerificationPlan({ changedFiles: actual.changedFiles, identity: actual, root, manifest }),
    /unowned.*packages\/http\/src\/unowned\.spec\.ts/u,
  );
});

test('catalog: lane scripts -> run each root Node test once per selected runtime without helpers', (t) => {
  const { root, put, manifest, commit } = catalogFixture(t);
  const { packageManager, scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  put('package.json', JSON.stringify({ packageManager, scripts }));
  const directory = '.agents/skills/execute-lane/scripts';
  const base = commit();
  put(`${directory}/helper.mjs`, 'export const expected = 42;');
  put(`${directory}/fixtures/input.mjs`, 'throw Error("fixture executed as a test");');
  const files = ['guard', 'ownership', 'review'].map((name) => `${directory}/${name}.test.mjs`);
  for (const file of files) {
    put(
      file,
      `import test from 'node:test'; import assert from 'node:assert/strict';
      import { expected } from './helper.mjs'; test('${file}', () => assert.equal(expected, 42));`,
    );
  }
  const head = commit();

  for (const [ref, profile, tasks] of [
    [head, 'pr', ['static']],
    [base, 'pr', ['static', 'compatibility-floor-smoke']],
    [base, 'extended', ['static', 'compatibility-floor', 'compatibility-next']],
  ]) {
    const source = collectIdentity(root, ref);
    const plan = buildVerificationPlan({
      root,
      manifest,
      changedFiles: source.changedFiles,
      identity: source,
      profile,
    });
    const suites = plan.executions.filter((suite) => suite.files.some((file) => file.startsWith(`${directory}/`)));

    assert.equal(plan.mode, 'full');
    assert.deepEqual(
      suites.map((suite) => suite.taskId),
      tasks,
    );
    for (const suite of suites) {
      assert.equal(suite.runner, 'node');
      assert.equal(suite.scope, 'root');
      assert.deepEqual(suite.files, files);
      const task = plan.tasks.find((item) => item.id === suite.taskId);
      const script = profile === 'extended' && suite.taskId !== 'static' ? 'test:verify' : 'test:node';
      assert.deepEqual(task.commands[suite.index], { executable: 'pnpm', argv: [script], cwd: '.' });
    }
  }
  const run = spawnSync('node', ['--test', ...files], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.match(run.stdout, /(?:#|ℹ) pass 3\b/u);
  for (const file of files) assert.ok(run.stdout.includes(file), file);
});

test('catalog: checkout without Git metadata -> rejects missing Node glob and unowned nested tests', (t) => {
  const { root, put, manifest } = catalogFixture(t);
  renameSync(join(root, '.git'), join(root, '.fixture-git'));
  const directory = '.agents/skills/execute-lane/scripts';
  const guard = `${directory}/guard.test.mjs`;
  put(guard, 'throw Error("inventory must not execute tests");');
  const plan = () => buildVerificationPlan({ root, manifest, changedFiles: [guard], identity });

  assert.deepEqual(plan().testCatalog.node, [guard]);
  put('package.json', JSON.stringify({ scripts: { 'test:node': 'node --test tooling/ci/*.test.mjs' } }));
  assert.throws(plan, /test:node file selection differs from ownership/u);
  put('package.json', readFileSync(new URL('../../package.json', import.meta.url)));
  put(`${directory}/nested/missed.test.mjs`, 'throw Error("unowned");');
  assert.throws(plan, /unowned test file: .*nested\/missed\.test\.mjs/u);
});

test('Vitest: zero-match selected command -> nonzero real process exit', () => {
  const repository = new URL('../../', import.meta.url).pathname;
  const run = (filter) =>
    spawnSync('pnpm', ['vitest', 'run', '--project', 'tooling', filter, '--maxWorkers=1'], {
      cwd: repository,
      encoding: 'utf8',
      timeout: 120_000,
    });

  const missing = run('tooling/ci/nonexistent-3956.test.ts');

  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stdout + missing.stderr, /No test files found/u);
});

test('catalog: Node-only tooling TS tests -> excluded from Vitest and executed in full profiles', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const nodeTests = globSync('tooling/**/*.test.ts', { cwd: root, exclude: ['**/node_modules/**'] }).filter((file) =>
    /from ['"]node:test['"]/u.test(readFileSync(join(root, file), 'utf8')),
  );
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  assert.ok(nodeTests.length > 0);

  for (const options of [{ forceFull: true }, { profile: 'extended' }]) {
    const plan = buildVerificationPlan({ changedFiles: ['packages/email/src/index.ts'], identity, root, ...options });

    assert.equal(plan.tasks.length, options.profile === 'extended' ? 17 : 25);
    for (const file of nodeTests) {
      assert.ok(!plan.testCatalog.tooling.includes(file), `${file} must not enter Vitest`);
      const commands = plan.tasks
        .flatMap((task) => task.commands)
        .filter(({ executable, argv }) => executable === 'node' && argv[0] === '--test' && argv.includes(file));
      assert.equal(commands.length, 1, `${file} must have one canonical Node execution`);
      const result = spawnSync(commands[0].executable, commands[0].argv, {
        cwd: root,
        encoding: 'utf8',
        timeout: 120_000,
        env,
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /# tests [1-9][0-9]*/u);
      assert.match(result.stdout, /# fail 0/u);
    }
  }
});

test('buildVerificationPlan: email leaf -> executes affected packages without unrelated suites', () => {
  const plan = buildVerificationPlan({ changedFiles: ['packages/email/src/index.ts'], identity });

  assert.equal(plan.mode, 'scoped');
  assert.ok(plan.tasks.length < 16);
  const packages = plan.tasks.filter(({ id }) => id.startsWith('packages-'));
  assert.equal(packages.length, 1);
  assert.ok(packages[0].commands.some(({ argv }) => argv.includes('packages/email/')));
  assert.ok(packages[0].commands.every(({ argv }) => !argv.includes('packages/core/')));
  assert.ok(
    plan.tasks.find(({ id }) => id === 'build').commands.some(({ argv }) => argv.includes('--filter=@fluojs/email')),
  );
});

for (const suite of [
  {
    owner: 'platform-nextjs',
    executable: 'pnpm',
    argv: ['--filter', '@fluojs/platform-nextjs', 'test:e2e'],
    paths: [
      'packages/platform-nextjs/src/index.ts',
      'packages/platform-nextjs/e2e/fixture/backend.ts',
      'packages/http/src/index.ts',
    ],
    builds: ['platform-nextjs', 'core', 'http', 'runtime'],
  },
  {
    owner: 'email',
    executable: 'node',
    argv: ['--test', 'packages/email/tests/queue-binary-attachments.node.test.mjs'],
    paths: [
      'packages/email/src/index.ts',
      'packages/email/tests/queue-binary-attachments.node.test.mjs',
      'packages/notifications/src/index.ts',
    ],
    builds: ['email', 'queue', 'notifications', 'core', 'runtime'],
  },
  {
    owner: 'discord',
    executable: 'node',
    argv: ['--test', 'packages/discord/src/webhook-cancellation.test.ts'],
    paths: [
      'packages/discord/src/index.ts',
      'packages/discord/src/webhook-cancellation.test.ts',
      'packages/notifications/src/index.ts',
    ],
    builds: ['discord', 'notifications', 'core', 'runtime'],
  },
]) {
  test(`buildVerificationPlan: ${suite.owner} real host/emitted suite -> one primary execution after its build closure`, () => {
    for (const [changedFiles, options] of [
      ...suite.paths.map((path) => [[path], {}]),
      [['packages/email/src/index.ts'], { forceFull: true }],
      [['packages/email/src/index.ts'], { profile: 'extended' }],
      [['package.json'], {}],
    ]) {
      const plan = buildVerificationPlan({ changedFiles, identity, ...options });
      const executions = plan.tasks.flatMap((task) =>
        task.commands
          .filter(
            ({ executable, argv }) =>
              executable === suite.executable && JSON.stringify(argv) === JSON.stringify(suite.argv),
          )
          .map((command) => ({ task, command })),
      );

      assert.equal(executions.length, 1, changedFiles.join(','));
      const { task, command } = executions[0];
      assert.equal(task.id, 'packages-1');
      assert.equal(task.runtime, 'primary');
      assert.equal(command.cwd, '.');
      assert.deepEqual(task.dependencies, ['build']);
      assert.deepEqual(task.inputs, ['build.tar']);
      assert.deepEqual(task.commands[0].argv, ['install', '--frozen-lockfile']);
      // Package tests may deliberately clean shared dist after a packed snapshot.
      // Host/emitted consumers must use the archive before that writer runs.
      const consumer = task.commands.indexOf(command);
      const packageTests = task.commands.findIndex(
        ({ executable, argv }) => executable === 'pnpm' && argv.includes('vitest') && argv.includes('packages'),
      );
      assert.ok(
        consumer > 0 && consumer < packageTests,
        `${suite.owner}: restored build must be consumed before package Vitest (${plan.mode}/${plan.profile})`,
      );
      if (plan.mode === 'scoped') {
        for (const name of suite.builds) {
          assert.ok(plan.selection.buildDirectories.includes(`packages/${name}`), `${suite.owner}: ${name}`);
          assert.ok(
            plan.tasks
              .find(({ id }) => id === 'build')
              .commands.some(({ argv }) => argv.includes(`--filter=@fluojs/${name}`)),
            name,
          );
        }
      }
    }
    for (const path of ['packages/i18n/src/index.ts', 'docs/reference/node-support.md']) {
      const plan = buildVerificationPlan({ changedFiles: [path], identity });
      assert.equal(
        plan.tasks
          .flatMap(({ commands }) => commands)
          .some(
            ({ executable, argv }) =>
              executable === suite.executable && JSON.stringify(argv) === JSON.stringify(suite.argv),
          ),
        false,
        path,
      );
      assert.ok(!plan.selection.buildDirectories.includes(`packages/${suite.owner}`), path);
    }
  });
}

test('buildVerificationPlan: native-web selection -> standalone lifecycle harness remains separate from real workerd', () => {
  for (const [changedFiles, options] of [
    [['package.json'], {}],
    [['packages/platform-cloudflare-workers/src/index.ts'], {}],
    [['packages/http/src/index.ts'], {}],
    [['docs/reference/node-support.md'], { profile: 'extended' }],
  ]) {
    const plan = buildVerificationPlan({ changedFiles, identity, ...options });
    const task = plan.tasks.find(({ id }) => id === 'native-web');
    assert.ok(task);
    for (const file of [
      'tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.test.mjs',
      'tooling/native-runtime/cloudflare-workers-response-cookie-conformance.test.mjs',
    ]) {
      assert.equal(
        task.commands.filter(
          ({ executable, argv }) => executable === 'node' && JSON.stringify(argv) === JSON.stringify(['--test', file]),
        ).length,
        1,
        file,
      );
      assert.equal(
        plan.tasks
          .filter(({ id }) => id !== 'native-web')
          .flatMap(({ commands }) => commands)
          .filter(({ argv }) => argv.includes(file)).length,
        0,
        file,
      );
    }
    assert.ok(
      task.commands.some(
        ({ executable, argv }) =>
          executable === 'bun' && argv.includes('tooling/native-runtime/response-cookie-conformance.test.mjs'),
      ),
    );
    assert.ok(
      task.commands.some(({ argv }) =>
        argv.includes('packages/testing/src/portability/web-runtime-adapter-portability.test.ts'),
      ),
    );
    assert.deepEqual(task.inputs, ['build.tar']);
    assert.deepEqual(task.dependencies, ['build']);
  }
});

test('buildVerificationPlan: CLI script changes -> retain the Node script regression suite', () => {
  for (const file of ['packages/cli/scripts/local-test-env.mjs', 'packages/cli/scripts/local-test-env.test.mjs']) {
    const plan = buildVerificationPlan({ changedFiles: [file], identity });

    assert.equal(plan.mode, 'scoped');
    assert.ok(
      plan.tasks.some(({ commands }) =>
        commands.some(
          ({ executable, argv }) =>
            executable === 'node' && argv.includes('--test') && argv.includes('packages/cli/scripts/*.test.mjs'),
        ),
      ),
    );
  }
});

for (const changedFiles of [
  ['.agents/skills/execute-lane/scripts/guard.mjs'],
  ['.agents/skills/execute-lane/scripts/guard.test.mjs'],
  ['tooling/ci/local-verification.mjs'],
  ['.agents/skills/execute-lane/scripts/guard.mjs', 'tooling/ci/local-verification.mjs', 'packages/cli/src/index.ts'],
]) {
  test(`buildVerificationPlan: script PR ${changedFiles.join(', ')} -> one independently built floor Node suite`, () => {
    const plan = buildVerificationPlan({ changedFiles, identity });

    assert.equal(plan.mode, 'full');
    assert.equal(plan.tasks.length, 25);
    assert.equal(readVerificationManifest().tasks.length, 17);
    assert.equal(plan.environment.lock.node.compat24.version, '24.11.0');
    const floor = plan.tasks.filter(({ runtime }) => runtime === 'compat24');
    const executions = floor.flatMap((task) =>
      task.commands
        .filter(({ executable, argv }) => executable === 'pnpm' && argv.join(' ') === 'test:node')
        .map((command) => ({ task, command })),
    );
    assert.equal(executions.length, 1);
    assert.equal(executions[0].task.id, 'compatibility-floor-smoke');
    assert.deepEqual(
      executions[0].task.commands.slice(0, 2).map(({ argv }) => argv),
      [['install', '--frozen-lockfile'], ['build']],
    );
    assert.ok(executions[0].task.commands.indexOf(executions[0].command) > 1);
    assert.deepEqual(executions[0].task.inputs, []);
    assert.deepEqual(executions[0].command, { executable: 'pnpm', argv: ['test:node'], cwd: '.' });
    assert.ok(executions[0].task.commands.some(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'smoke'));
    assert.equal(
      plan.tasks
        .filter(({ runtime }) => runtime === 'compat26')
        .flatMap(({ commands }) => commands)
        .filter(({ argv }) => argv.join(' ') === 'test:node').length,
      0,
    );
  });
}

test('buildVerificationPlan: scoped Node companion -> same paths on primary and independently built floor', () => {
  const plan = buildVerificationPlan({ changedFiles: ['packages/cli/scripts/local-test-env.mjs'], identity });

  assert.equal(plan.mode, 'scoped');
  const primary = plan.tasks
    .find(({ id }) => id === 'tooling-1')
    .commands.find(({ executable, argv }) => executable === 'node' && argv[0] === '--test');
  const floor = plan.tasks.find(({ id }) => id === 'compatibility-floor');
  assert.equal(floor.runtime, 'compat24');
  assert.deepEqual(primary.argv, ['--test', ...plan.selection.toolingPaths.filter((path) => path.endsWith('.mjs'))]);
  assert.equal(
    floor.commands.filter(({ executable, argv }) => executable === 'node' && argv[0] === '--test').length,
    1,
  );
  assert.deepEqual(
    floor.commands.find(({ executable, argv }) => executable === 'node' && argv[0] === '--test'),
    primary,
  );
  assert.equal(floor.commands.filter(({ argv }) => argv[0] === 'install').length, 1);
  assert.equal(floor.commands.filter(({ argv }) => argv.includes('build')).length, 1);
  assert.ok(
    floor.commands.findIndex(({ argv }) => argv[0] === '--test') >
      floor.commands.findIndex(({ argv }) => argv.includes('build')),
  );
  assert.ok(floor.commands.some(({ argv }) => argv.includes('packages/cli/')));
  assert.ok(floor.commands.some(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'smoke'));
  assert.deepEqual(floor.inputs, []);
  assert.ok(
    plan.tasks.find(({ id }) => id === 'compatibility-next').commands.every(({ argv }) => argv[0] !== '--test'),
  );
});

test('buildVerificationPlan: tooling-only scoped Node companion -> selects existing floor bootstrap once', (t) => {
  const { root, manifest } = catalogFixture(t);
  manifest.scope.companionEdges.push({
    owners: ['fixture-other'],
    toolingPaths: ['tooling/ci/*.test.mjs'],
  });
  const plan = buildVerificationPlan({ changedFiles: ['apps/other/index.ts'], identity, root, manifest });

  assert.equal(plan.mode, 'scoped');
  const primary = plan.tasks
    .find(({ id }) => id === 'tooling-1')
    .commands.find(({ executable, argv }) => executable === 'node' && argv[0] === '--test');
  const floor = plan.tasks.find(({ id }) => id === 'compatibility-floor');
  assert.ok(floor);
  assert.equal(floor.runtime, 'compat24');
  assert.deepEqual(floor.commands, [
    { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
    { executable: 'pnpm', argv: ['-r', ...plan.selection.buildFilters, '--if-present', 'run', 'build'], cwd: '.' },
    primary,
  ]);
  assert.deepEqual(floor.dependencies, []);
  assert.deepEqual(floor.inputs, []);
});

for (const changedFiles of [
  ['packages/email/src/index.ts'],
  ['docs/reference/node-support.md'],
  ['.agents/skills/execute-lane/SKILL.md'],
]) {
  test(`buildVerificationPlan: unrelated ${changedFiles[0]} -> no extra floor Node execution`, () => {
    const plan = buildVerificationPlan({ changedFiles, identity });

    assert.ok(
      plan.tasks
        .filter(({ runtime }) => runtime === 'compat24')
        .every(({ commands }) =>
          commands.every(
            ({ executable, argv }) =>
              !(executable === 'node' && argv[0] === '--test') && argv.join(' ') !== 'test:node',
          ),
        ),
    );
    if (changedFiles[0].startsWith('packages/')) {
      assert.deepEqual(
        plan.tasks.map(({ id }) => id),
        ['build', 'static', 'packages-1', 'compatibility-floor', 'compatibility-next'],
      );
    }
  });
}

test('buildVerificationPlan: prose docs -> no build or runtime prerequisites', () => {
  const plan = buildVerificationPlan({ changedFiles: ['docs/reference/node-support.md'], identity });

  assert.equal(plan.mode, 'docs');
  assert.deepEqual(
    plan.tasks.map(({ id }) => id),
    ['static'],
  );
  assert.deepEqual(plan.tasks[0].dependencies, []);
  assert.deepEqual(plan.tasks[0].inputs, []);
  assert.ok(plan.tasks[0].commands.some(({ argv }) => argv.includes('verify:docs')));
});

test('buildVerificationPlan: a single package Markdown guide selects documentation governance', () => {
  const plan = buildVerificationPlan({ changedFiles: ['packages/graphql/field-resolver-rfc.md'], identity });

  assert.deepEqual(plan.capabilityTasks['documentation-governance'], ['static']);
  assert.ok(plan.selection.packageNames.includes('@fluojs/graphql'));
  assert.ok(
    plan.tasks
      .find(({ id }) => id === 'static')
      .commands.some(({ executable, argv }) => executable === 'pnpm' && argv.join(' ') === 'verify:docs'),
  );
});

test('buildVerificationPlan: adding package Markdown preserves a source change’s runtime and companion selection', () => {
  const source = 'packages/graphql/src/index.ts';
  const original = buildVerificationPlan({ changedFiles: [source], identity });
  const mixed = buildVerificationPlan({ changedFiles: [source, 'packages/graphql/field-resolver-rfc.md'], identity });
  assert.deepEqual(mixed.selection, original.selection);
  assert.deepEqual(
    mixed.tasks.filter(({ id }) => id !== 'static'),
    original.tasks.filter(({ id }) => id !== 'static'),
  );
  assert.deepEqual(mixed.capabilityTasks['documentation-governance'], ['static']);
});

test('buildVerificationPlan: explicit full and extended -> exact expanded task inventories', () => {
  for (const [options, expected] of [
    [{ forceFull: true }, 25],
    [{ profile: 'extended' }, 17],
  ]) {
    const plan = buildVerificationPlan({ changedFiles: ['packages/email/src/index.ts'], identity, ...options });

    assert.equal(plan.mode, 'full');
    assert.equal(plan.tasks.length, expected);
  }
});

test('a framework recipe changed alone retains the executable regression shards in the frozen PR plan', () => {
  for (const path of ['docs/guides/jwt-module-example.md', 'docs/architecture/caching.ko.md']) {
    const plan = buildVerificationPlan({ changedFiles: [path], identity });
    assert.equal(plan.mode, 'full');
    for (const id of [
      'build',
      'static',
      'tooling-1',
      'tooling-2',
      'packages-1',
      'packages-2',
      'packages-3',
      'packages-4',
    ]) {
      assert.ok(
        plan.tasks.some((task) => task.id === id),
        `${path}: ${id}`,
      );
    }
  }
});

test('buildVerificationPlan: representative affected inputs -> full coverage and explicit apps exclusion', () => {
  for (const changedFiles of [
    ['packages/email/src/index.ts'],
    ['packages/http/src/index.ts'],
    ['packages/core/package.json'],
    ['docs/reference/node-support.md'],
    ['packages/studio/src/index.ts'],
    [],
  ]) {
    const selected = buildVerificationPlan({ changedFiles, identity });
    const full = buildVerificationPlan({ changedFiles, identity, forceFull: true });
    const extended = buildVerificationPlan({ changedFiles, identity, profile: 'extended' });

    assert.equal(full.tasks.length, 25);
    assert.equal(extended.tasks.length, 17);
    assert.ok(
      selected.tasks.every(
        ({ id }) =>
          full.tasks.some((task) => task.id === id) ||
          (id.startsWith('compatibility-') && full.tasks.some((task) => task.id.startsWith(`${id}-`))),
      ),
    );
    assert.deepEqual(
      full.notApplicableCommands.map(({ taskId }) => taskId),
      ['tooling-1'],
    );
    for (const capability of [
      'examples',
      'studio-browser',
      'generated-starters',
      'packed-consumers',
      'runtime-floor',
      'bun-routing',
      'web-portability',
      'tooling-1',
      'tooling-2',
      'react-product',
      'compatibility-floor',
      'compatibility-next',
      'packages-1',
      'packages-2',
      'packages-3',
      'packages-4',
    ]) {
      assert.ok(full.capabilityTasks[capability]?.length, capability);
      assert.ok(extended.capabilityTasks[capability]?.length, capability);
    }
    for (const id of ['compatibility-floor', 'compatibility-next']) {
      const task = extended.tasks.find((task) => task.id === id);
      for (const argv of ['build', 'typecheck', 'exec oxlint', 'verify:public-export-tsdoc', 'test:verify']) {
        assert.ok(task.commands.some((command) => command.argv.join(' ') === argv));
      }
      assert.ok(task.commands.some(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'full'));
    }
  }
});

test('buildVerificationPlan: leaf plus release metadata -> release check without docs-site build', () => {
  const plan = buildVerificationPlan({
    changedFiles: ['packages/email/src/index.ts', '.changeset/sample.md'],
    identity,
  });

  assert.equal(plan.mode, 'scoped');
  assert.ok(plan.tasks.every(({ outputs }) => !outputs.includes('docs-site')));
  assert.ok(
    plan.tasks
      .find(({ id }) => id === 'static')
      .commands.some(({ argv }) => argv.includes('tooling/release/verify-changeset-release-lane.mjs')),
  );
});

test('the canonical PR plan covers all required groups within twenty-eight expanded jobs', () => {
  // Given
  const changedFiles = ['tooling/ci/verify-local.mjs'];

  // When
  const plan = buildVerificationPlan({ changedFiles, identity });

  // Then
  assert.equal(plan.version, 2);
  assert.equal(plan.profile, 'pr');
  assert.equal(plan.tasks.length + 3, 28);
  assert.deepEqual(
    plan.tasks.map(({ id }) => id),
    [
      'build',
      'static',
      'packages-1',
      'packages-2',
      'packages-3',
      'packages-4',
      'tooling-1',
      'tooling-2',
      'react-product',
      'starters',
      'studio',
      'compatibility-floor-1',
      'compatibility-floor-2',
      'compatibility-floor-3',
      'compatibility-floor-4',
      'compatibility-floor-smoke',
      'compatibility-next-1',
      'compatibility-next-2',
      'compatibility-next-3',
      'compatibility-next-4',
      'compatibility-next-smoke',
      'runtime-floor',
      'native-bun',
      'native-web',
      'packed',
    ],
  );
});

test('nonroot reliability task downloads all browsers without requesting OS installation', () => {
  // Given / When: resolve the product task run under the caller's nonroot UID.
  const plan = buildVerificationPlan({
    changedFiles: ['integration-apps/react-vite-ssr/tests/long-session.spec.ts'],
    identity,
  });
  const install = plan.tasks
    .find(({ id }) => id === 'react-product')
    .commands.find(({ argv }) => argv.includes('playwright') && argv.includes('install'));
  // Then: OS dependencies belong to the locked image, not a task-side su prompt.
  assert.ok(install);
  assert.deepEqual(install.argv.slice(install.argv.indexOf('install') + 1), ['chromium', 'firefox', 'webkit']);
});

test('all companion requirements resolve to executable tasks rather than duplicate full suites', () => {
  // Given
  const changedFiles = ['packages/core/package.json', 'packages/core/src/index.mjs', 'docs/reference/node-support.md'];

  // When
  const plan = buildVerificationPlan({ changedFiles, identity });

  // Then
  const commands = plan.tasks.flatMap(({ commands }) => commands);
  assert.equal(
    commands.filter(({ executable, argv }) => executable === 'pnpm' && argv.join(' ') === 'test:verify').length,
    0,
  );
  for (const companion of plan.companionChecks) {
    const providers = plan.capabilityTasks[companion];
    assert.ok(providers?.length > 0, companion);
    assert.ok(
      providers.every((id) => plan.tasks.some((task) => task.id === id)),
      companion,
    );
  }
});

test('the PR catalog executes reliability receipt regressions from the dedicated product owner', () => {
  // Given: the affected receipt consumer belongs to the existing tooling task.
  const changedFiles = ['integration-apps/react-vite-ssr/tests/reliability-handoff.mjs'];
  // When: the canonical runner resolves its executable PR tasks.
  const plan = buildVerificationPlan({ changedFiles, identity });
  // Then: the regression is executed in the selected tooling task.
  const commands = plan.tasks.find(({ id }) => id === 'tooling-1').commands;
  assert.ok(
    commands.some(
      ({ executable, argv }) =>
        executable === 'node' &&
        argv[0] === '--test' &&
        argv.includes('integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs'),
    ),
  );
  const packedRunner = commands.find(
    ({ executable, argv }) =>
      executable === 'node' &&
      argv.length === 2 &&
      argv[0] === '--test' &&
      argv[1] === 'integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs',
  );
  assert.ok(packedRunner);
  assert.equal(packedRunner.cwd, '.');
  assert.equal(packedRunner.env.FLUO_BACKGROUND_EVIDENCE, '/evidence/react-product/runner-regressions');
  assert.equal(plan.mode, 'scoped');
  assert.deepEqual(
    plan.tasks.map(({ id }) => id),
    ['build', 'static', 'tooling-1', 'react-product', 'starters'],
  );
});

test('full PR compatibility expands each secondary runtime into four shards and one smoke task', () => {
  // Given
  const plan = buildVerificationPlan({ changedFiles: ['tooling/ci/verify-local.mjs'], identity });
  const manifest = readVerificationManifest();

  // Then: exact runtime/ID/shard/smoke inventory with per-task JSON evidence identity.
  for (const [base, runtime] of [
    ['compatibility-floor', 'compat24'],
    ['compatibility-next', 'compat26'],
  ]) {
    const original = manifest.tasks.find((task) => task.id === base);
    for (let shard = 1; shard <= 4; shard += 1) {
      const id = `${base}-${shard}`;
      const task = plan.tasks.find((candidate) => candidate.id === id);
      assert.ok(task, id);
      assert.equal(task.runtime, runtime);
      assert.deepEqual(task.dependencies, []);
      assert.deepEqual(task.inputs, []);
      assert.deepEqual(task.outputs, []);
      assert.equal(task.commands.length, 3);
      assert.deepEqual(task.commands.slice(0, 2), original.commands.slice(0, 2));
      assert.ok(task.commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')));
      assert.deepEqual(task.commands[2].argv, [
        'vitest',
        'run',
        '--project',
        'packages',
        '--maxWorkers=1',
        `--shard=${shard}/4`,
        '--reporter=json',
        '--reporter=default',
        `--outputFile=/evidence/${id}-vitest.json`,
      ]);
    }
    const smoke = plan.tasks.find((candidate) => candidate.id === `${base}-smoke`);
    assert.ok(smoke, `${base}-smoke`);
    assert.equal(smoke.runtime, runtime);
    assert.deepEqual(smoke.dependencies, []);
    assert.deepEqual(smoke.inputs, []);
    assert.deepEqual(smoke.outputs, []);
    assert.equal(smoke.commands.length, base === 'compatibility-floor' ? 4 : 3);
    assert.ok(smoke.commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')));
    assert.deepEqual(smoke.commands[2], original.commands.at(-1));
    assert.equal(smoke.commands[2].env.FLUO_CLI_SANDBOX_PROFILE, 'smoke');
    assert.equal(smoke.commands[2].env.FLUO_CLI_SANDBOX_DEPENDENCIES, 'locked');
    assert.ok(!plan.tasks.some((candidate) => candidate.id === base));
    assert.deepEqual(
      plan.capabilityTasks[base],
      [1, 2, 3, 4].map((shard) => `${base}-${shard}`).concat([`${base}-smoke`]),
    );
  }
  assert.equal(plan.tasks.filter(({ id }) => id.startsWith('compatibility-')).length, 10);
});

test('small scoped and extended profiles keep composite secondary coverage without shards', () => {
  // Given
  const scoped = buildVerificationPlan({ changedFiles: ['packages/email/src/index.ts'], identity });
  const extended = buildVerificationPlan({
    changedFiles: ['packages/email/src/index.ts'],
    identity,
    profile: 'extended',
  });

  // Then: the original composite coverage is preserved exactly once per runtime.
  for (const [plan, isExtended] of [
    [scoped, false],
    [extended, true],
  ]) {
    assert.ok(
      !plan.tasks.some(
        ({ id }) => id !== 'compatibility-floor' && id !== 'compatibility-next' && id.startsWith('compatibility-'),
      ),
    );
    for (const id of ['compatibility-floor', 'compatibility-next']) {
      const task = plan.tasks.find((candidate) => candidate.id === id);
      assert.ok(task, id);
      const packagesCommands = task.commands.filter(({ argv }) => argv.includes('vitest') && argv.includes('packages'));
      assert.equal(task.commands.filter(({ argv }) => argv.some((arg) => arg.startsWith('--shard='))).length, 0);
      assert.ok(task.commands.every(({ argv }) => !argv.includes('--outputFile=')));
      if (isExtended) {
        // The packages command is replaced by complete secondary verification, never sharded.
        assert.equal(packagesCommands.length, 0);
        for (const argv of ['typecheck', 'exec oxlint', 'verify:public-export-tsdoc', 'test:verify']) {
          assert.equal(task.commands.filter(({ argv: candidate }) => candidate.join(' ') === argv).length, 1);
        }
        assert.equal(task.commands.filter(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'full').length, 1);
      } else {
        assert.equal(packagesCommands.length, 1);
        assert.ok(packagesCommands[0].argv.includes('packages/email/'));
      }
    }
  }
});

test('scoped package split counts selected files only and starts at 500', (t) => {
  const { root, put, manifest } = catalogFixture(t);
  put('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  for (const name of ['chosen', 'other']) {
    put(`packages/${name}/package.json`, JSON.stringify({ name: `@fluojs/${name}`, scripts: { build: 'build' } }));
  }
  put('packages/other/unselected.test.ts', '');
  for (let i = 0; i < 499; i++) put(`packages/chosen/${i}.test.ts`, '');
  const select = () => buildVerificationPlan({ changedFiles: ['packages/chosen/0.test.ts'], identity, root, manifest });

  const small = select();
  put('packages/chosen/last.test.ts', '');
  const wide = select();

  for (const plan of [small, wide]) {
    assert.equal(plan.mode, 'scoped');
    const suites = plan.tasks.flatMap((task) => task.commands).filter(({ argv }) => argv[3] === 'packages');
    assert.equal(suites.length, plan === small ? 3 : 6);
    for (const { argv } of suites) {
      assert.ok(argv.includes('packages/chosen/'));
      assert.ok(!argv.includes('packages/other/'));
    }
  }
});

test('wide scoped PR: HTTP change -> both halves cover the selected paths on each runtime without repeating companions', () => {
  const changedFiles = ['packages/http/src/dispatch/dispatcher.ts'];

  const plan = buildVerificationPlan({ changedFiles, identity });

  assert.equal(plan.mode, 'scoped');
  const paths = plan.selection.packageDirectories
    .filter((path) => path.startsWith('packages/'))
    .map((path) => `${path}/`);
  for (const runtime of ['primary', 'compat24', 'compat26']) {
    const tasks = plan.tasks.filter(
      (task) =>
        task.runtime === runtime && task.commands.some(({ argv }) => argv[0] === 'vitest' && argv[3] === 'packages'),
    );
    assert.equal(tasks.length, 2, runtime);
    for (const [index, task] of tasks.entries()) {
      const tests = task.commands.filter(({ argv }) => argv[0] === 'vitest' && argv[3] === 'packages');
      assert.deepEqual(
        tests.map((command) => command.argv),
        [['vitest', 'run', '--project', 'packages', ...paths, '--maxWorkers=1', `--shard=${index + 1}/2`]],
      );
      assert.deepEqual(task.commands[0].argv, ['install', '--frozen-lockfile']);
      assert.deepEqual(task.inputs, runtime === 'primary' ? ['build.tar'] : []);
      if (runtime !== 'primary') {
        assert.deepEqual(task.commands[1].argv, ['-r', ...plan.selection.buildFilters, '--if-present', 'run', 'build']);
      }
    }
    const commands = tasks.flatMap((task) => task.commands);
    assert.equal(commands.filter(({ argv }) => argv.includes('sandbox:matrix')).length, runtime === 'primary' ? 0 : 1);
    assert.equal(
      commands.filter(({ argv }) => argv.includes('packages/cli/scripts/*.test.mjs')).length,
      runtime === 'compat24' ? 1 : 0,
    );
    for (const companion of [
      'test:e2e',
      'packages/email/tests/queue-binary-attachments.node.test.mjs',
      'packages/discord/src/webhook-cancellation.test.ts',
    ]) {
      assert.equal(commands.filter(({ argv }) => argv.includes(companion)).length, runtime === 'primary' ? 1 : 0);
    }
    assert.equal(tasks[1].commands.length, runtime === 'primary' ? 2 : 3);
  }
});

test('scoped secondary smoke accompanies only starter-affecting package selections', () => {
  // Given
  const without = buildVerificationPlan({ changedFiles: ['packages/email/src/index.ts'], identity });
  const withStarters = buildVerificationPlan({ changedFiles: ['packages/cli/src/new/page.ts'], identity });

  // When / Then
  for (const id of ['compatibility-floor', 'compatibility-next']) {
    assert.ok(
      !without.tasks
        .find((candidate) => candidate.id === id)
        .commands.some(({ argv }) => argv.includes('sandbox:matrix')),
    );
    assert.ok(
      withStarters.tasks
        .find((candidate) => candidate.id === id)
        .commands.some(({ argv }) => argv.includes('sandbox:matrix')),
    );
  }
});

for (const project of ['apps', 'tooling']) {
  test(`typegen preparation: reduced full ${project} and benchmark fixture -> preserves non-consuming commands without extra build`, (t) => {
    const { root, put, manifest } = catalogFixture(t);
    put('apps/docs/index.test.ts', 'export const fixture = true;');
    const task = manifest.tasks.find(({ id }) => id === 'tooling-1');
    task.dependencies = [];
    task.inputs = [];
    task.commands = [
      { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
      ...manifest.tasks.find(({ id }) => id === 'tooling-2').commands.filter(({ executable }) => executable === 'node'),
      {
        executable: 'pnpm',
        argv: ['vitest', 'run', '--project', project, project === 'apps' ? 'apps/docs/' : 'tooling/', '--maxWorkers=1'],
        cwd: '.',
      },
    ];

    const plan = buildVerificationPlan({ changedFiles: [], identity, root, manifest });

    assert.equal(plan.mode, 'full');
    assert.deepEqual(plan.tasks.find(({ id }) => id === task.id).commands, task.commands);
  });
}

test('typegen preparation: reduced full compatibility runtime probes -> no preparation or extra build in any shard', (t) => {
  const { root, manifest } = catalogFixture(t);
  for (const id of ['compatibility-floor', 'compatibility-next']) {
    manifest.tasks.find((task) => task.id === id).commands = [
      { executable: 'pnpm', argv: ['vitest', 'run', '--project', 'packages', '--maxWorkers=1'], cwd: '.' },
      { executable: 'pnpm', argv: ['run', 'probe-runtime'], cwd: '.' },
    ];
  }

  const plan = buildVerificationPlan({ changedFiles: [], identity, root, manifest });

  assert.equal(plan.mode, 'full');
  const tasks = plan.tasks.filter(({ id }) => id.startsWith('compatibility-'));
  assert.equal(tasks.length, 10);
  for (const task of tasks) {
    assert.equal(task.commands.length, 1, task.id);
    assert.deepEqual(
      task.commands[0],
      task.id.endsWith('-smoke')
        ? { executable: 'pnpm', argv: ['run', 'probe-runtime'], cwd: '.' }
        : {
            executable: 'pnpm',
            argv: [
              'vitest',
              'run',
              '--project',
              'packages',
              '--maxWorkers=1',
              `--shard=${task.id.split('-').at(-1)}/4`,
              '--reporter=json',
              '--reporter=default',
              `--outputFile=/evidence/${task.id}-vitest.json`,
            ],
            cwd: '.',
          },
    );
  }
});

test('typegen preparation: synthetic commands with a stale preparation entry -> removes it without treating it as consumption', () => {
  const manifest = readVerificationManifest();
  const task = manifest.tasks.find(({ id }) => id === 'tooling-2');
  task.commands.unshift({ executable: 'node', argv: ['tooling/ci/prepare-react-typegen.mjs'], cwd: '.' });
  const expected = task.commands.slice(1);

  const plan = buildVerificationPlan({ changedFiles: [], identity, manifest });

  assert.deepEqual(plan.tasks.find(({ id }) => id === task.id).commands, expected);
});

test('typegen preparation: example selected elsewhere -> preserves non-consuming scoped package commands', () => {
  const plan = buildVerificationPlan({
    changedFiles: ['integration-apps/react-vite-ssr/src/app.ts', 'packages/email/src/index.ts'],
    identity,
  });

  for (const task of plan.tasks.filter(({ id }) => id.startsWith('packages-') || id.startsWith('compatibility-'))) {
    assert.ok(
      task.commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')),
      task.id,
    );
    assert.ok(
      task.commands.every(({ argv }) => !argv.includes('--filter=@fluojs/cli...')),
      task.id,
    );
  }
});

test('typegen preparation: final example project in secondary package commands -> prepares every consuming shard', () => {
  const manifest = readVerificationManifest();
  for (const id of ['compatibility-floor', 'compatibility-next']) {
    manifest.tasks
      .find((task) => task.id === id)
      .commands.find(({ argv }) => argv.includes('vitest'))
      .argv.push('--project', 'examples');
  }

  const plan = buildVerificationPlan({ changedFiles: [], identity, manifest });

  for (const base of ['compatibility-floor', 'compatibility-next']) {
    for (const shard of [1, 2, 3, 4]) {
      const task = plan.tasks.find(({ id }) => id === `${base}-${shard}`);
      assert.equal(task.commands.length, 4);
      assert.deepEqual(task.commands.slice(0, 2), manifest.tasks.find(({ id }) => id === base).commands.slice(0, 2));
      assert.deepEqual(task.commands[2], {
        executable: 'node',
        argv: ['tooling/ci/prepare-react-typegen.mjs'],
        cwd: '.',
      });
      assert.ok(task.commands[3].argv.includes(`--shard=${shard}/4`));
      assert.ok(task.commands[3].argv.includes('examples'));
    }
  }
});

for (const [name, command] of [
  [
    'example build',
    { executable: 'pnpm', argv: ['--filter', '@fluojs/example-react-vite-ssr', 'run', 'build'], cwd: '.' },
  ],
  [
    'example Node test',
    {
      executable: 'node',
      argv: ['--test', 'integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs'],
      cwd: '.',
    },
  ],
  [
    'example compiler',
    { executable: 'pnpm', argv: ['exec', 'tsc', '-p', 'integration-apps/tsconfig.json', '--noEmit'], cwd: '.' },
  ],
]) {
  test(`typegen preparation: ${name} in an unrelated task id -> prepares before the first consumer`, () => {
    const manifest = readVerificationManifest();
    const install = { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' };
    manifest.tasks.find(({ id }) => id === 'native-web').commands = [install, command];

    const plan = buildVerificationPlan({ changedFiles: [], identity, manifest });

    assert.deepEqual(plan.tasks.find(({ id }) => id === 'native-web').commands, [
      install,
      { executable: 'node', argv: ['tooling/ci/prepare-react-typegen.mjs'], cwd: '.' },
      command,
    ]);
  });
}

for (const [name, changedFiles, options, consumerIds] of [
  [
    'direct example',
    ['integration-apps/react-vite-ssr/src/app.ts'],
    {},
    ['static', 'tooling-1', 'react-product', 'starters'],
  ],
  ['transitive HTTP', ['packages/http/src/index.ts'], {}, ['static', 'tooling-1', 'react-product', 'starters']],
  ['CLI', ['packages/cli/src/commands/typegen.ts'], {}, ['static', 'tooling-1', 'react-product', 'starters']],
  ['full PR', ['package.json'], {}, ['static', 'tooling-1', 'react-product', 'starters']],
  [
    'extended',
    ['packages/email/src/index.ts'],
    { profile: 'extended' },
    ['static', 'tooling-1', 'react-product', 'starters', 'compatibility-floor', 'compatibility-next'],
  ],
  ['other example compiler', ['integration-apps/minimal/src/app.ts'], {}, ['static']],
  ['SSR example compiler', ['integration-apps/react-stable-ssr/src/app.ts'], {}, ['static']],
]) {
  test(`typegen preparation: ${name} -> visible once after bootstrap and before every consumer`, () => {
    const manifest = structuredClone(readVerificationManifest());
    // Exercise filtering as well as scoped reconstruction and shard expansion.
    for (const task of manifest.tasks)
      for (const command of task.commands) {
        if (command.argv.includes('tooling/ci/prepare-react-typegen.mjs')) command.when = 'isolated-benchmark';
      }
    const input = { changedFiles, identity, manifest, ...options };
    const plan = buildVerificationPlan(input);
    const consumers = plan.tasks.filter(({ id }) => consumerIds.includes(id));
    assert.deepEqual(
      plan.tasks
        .filter(({ commands }) => commands.some(({ argv }) => argv.includes('tooling/ci/prepare-react-typegen.mjs')))
        .map(({ id }) => id),
      consumerIds,
    );

    for (const task of consumers) {
      const prepare = task.commands.flatMap((command, index) =>
        command.argv.includes('tooling/ci/prepare-react-typegen.mjs') ? [index] : [],
      );
      assert.equal(prepare.length, 1, task.id);
      const bootstrap = task.commands.findLastIndex(
        ({ executable, argv }) =>
          executable === 'pnpm' &&
          (argv.join(' ') === 'install --frozen-lockfile' ||
            argv[0] === 'build' ||
            (argv.includes('run') && argv.includes('build'))),
      );
      assert.equal(prepare[0], bootstrap + 1, task.id);
      assert.ok(prepare[0] < task.commands.length - 1, task.id);
      if (name === 'other example compiler' || name === 'SSR example compiler') {
        assert.ok(
          task.commands
            .slice(0, prepare[0])
            .some(
              ({ argv }) =>
                argv.includes('--filter=@fluojs/cli...') &&
                argv.includes('--filter=@fluojs/example-react-vite-ssr^...'),
            ),
        );
      }
      if (task.id.startsWith('compatibility-')) {
        assert.ok(
          task.commands.slice(0, prepare[0]).some(({ argv }) => argv.includes('build')),
          task.id,
        );
      } else {
        assert.ok(task.dependencies.includes('build'), task.id);
        assert.ok(task.inputs.includes('build.tar'), task.id);
      }
    }
    assert.deepEqual(buildVerificationPlan(input), plan);
    assert.ok(
      plan.tasks
        .find(({ id }) => id === 'build')
        .commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')),
    );
  });
}

for (const path of ['packages/email/src/index.ts', 'docs/reference/node-support.md']) {
  test(`typegen preparation: unrelated ${path} -> retains original execution and build selection`, () => {
    const plan = buildVerificationPlan({ changedFiles: [path], identity });
    assert.ok(
      plan.tasks.every(({ commands }) =>
        commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')),
      ),
    );
    if (path.startsWith('docs/')) {
      assert.deepEqual(plan.selection.buildDirectories, []);
      assert.deepEqual(
        plan.tasks.map(({ id, dependencies, inputs, outputs }) => ({ id, dependencies, inputs, outputs })),
        [{ id: 'static', dependencies: [], inputs: [], outputs: [] }],
      );
      assert.deepEqual(
        plan.tasks[0].commands.map(({ executable, argv }) => [executable, ...argv]),
        [
          ['pnpm', 'install', '--frozen-lockfile'],
          ['pnpm', 'format:check'],
          ['pnpm', 'verify:platform-consistency-governance'],
          [
            'node',
            'tooling/release/verify-changeset-release-lane.mjs',
            '--lane=stable',
            `--base-ref=${identity.baseSha}`,
          ],
          ['pnpm', 'verify:docs'],
        ],
      );
    } else {
      assert.deepEqual(plan.selection.packageDirectories, ['packages/email']);
      assert.ok(!plan.selection.buildDirectories.includes('packages/cli'));
      assert.ok(!plan.selection.buildDirectories.includes('packages/react'));
      assert.deepEqual(
        plan.tasks.map(({ id }) => id),
        ['build', 'static', 'packages-1', 'compatibility-floor', 'compatibility-next'],
      );
      for (const task of plan.tasks) {
        assert.deepEqual(task.dependencies, ['static', 'packages-1'].includes(task.id) ? ['build'] : []);
        assert.deepEqual(task.inputs, ['static', 'packages-1'].includes(task.id) ? ['build.tar'] : []);
        assert.deepEqual(task.outputs, task.id === 'build' ? ['build.tar', 'build.json'] : []);
      }
    }
  });
}

test('scoped product selection owns browser capture exactly once with retained regressions', () => {
  for (const [file, selectsProduct, toolingCommands, toolingCapabilities] of [
    [
      'packages/react/src/index.ts',
      true,
      [
        'install --frozen-lockfile',
        'tooling/ci/prepare-react-typegen.mjs',
        'vitest run --project examples integration-apps/react-stable-ssr/ integration-apps/react-vite-ssr/ --maxWorkers=1',
        'vitest run --project tooling tooling/docs/fixtures/ tooling/governance/ tooling/scripts/ --maxWorkers=1',
        '--test packages/cli/scripts/*.test.mjs tooling/ci/react-product-acceptance.test.mjs',
        '--test integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs',
        '--test integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs',
      ],
      ['examples', 'tooling-1'],
    ],
    [
      'integration-apps/react-vite-ssr/tests/long-session.spec.ts',
      true,
      [
        'install --frozen-lockfile',
        'tooling/ci/prepare-react-typegen.mjs',
        'vitest run --project examples integration-apps/react-vite-ssr/ --maxWorkers=1',
        '--test integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs',
        '--test integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs',
      ],
      ['examples'],
    ],
    ['packages/email/src/index.ts', false, [], []],
    ['docs/reference/node-support.md', false, [], []],
  ]) {
    // Given / When
    const plan = buildVerificationPlan({ changedFiles: [file], identity });
    const productTasks = plan.tasks.filter(({ id }) => id === 'react-product');
    const capture = plan.tasks
      .flatMap(({ commands }) => commands)
      .filter(
        ({ executable, argv }) =>
          executable === 'node' && argv.includes('tooling/ci/react-product-acceptance.mjs') && argv[2] === 'tooling',
      );
    const browsers = plan.tasks
      .flatMap(({ commands }) => commands)
      .filter(({ argv }) => argv.includes('playwright') && argv.includes('install'));

    // Then
    assert.equal(productTasks.length, selectsProduct ? 1 : 0, file);
    assert.equal(capture.length, selectsProduct ? 1 : 0, file);
    assert.equal(browsers.length, selectsProduct ? 1 : 0, file);
    const tooling = plan.tasks.find(({ id }) => id === 'tooling-1');
    assert.deepEqual(tooling?.commands.map(({ argv }) => argv.join(' ')) ?? [], toolingCommands, file);
    assert.deepEqual(tooling?.capabilities ?? [], toolingCapabilities, file);
    assert.deepEqual(
      productTasks.flatMap(({ capabilities }) => capabilities),
      selectsProduct ? ['react-product'] : [],
      file,
    );
    assert.deepEqual(
      productTasks.flatMap(({ commands }) => commands).map(({ argv }) => argv.join(' ')),
      selectsProduct
        ? [
            'install --frozen-lockfile',
            'tooling/ci/prepare-react-typegen.mjs',
            '--filter @fluojs/example-react-vite-ssr exec playwright install chromium firefox webkit',
            'tooling/ci/react-product-acceptance.mjs capture tooling /evidence/react-product/tooling',
          ]
        : [],
      file,
    );
    if (file.startsWith('docs/')) {
      assert.deepEqual(
        plan.tasks.map(({ id }) => id),
        ['static'],
      );
      assert.deepEqual(plan.tasks[0].capabilities, [
        'format',
        'changeset',
        'platform-governance',
        'docs',
        'documentation-governance',
      ]);
      assert.deepEqual(
        plan.tasks[0].commands.map(({ argv }) => argv.join(' ')),
        [
          'install --frozen-lockfile',
          'format:check',
          'verify:platform-consistency-governance',
          `tooling/release/verify-changeset-release-lane.mjs --lane=stable --base-ref=${identity.baseSha}`,
          'verify:docs',
        ],
      );
    }
    if (selectsProduct) {
      assert.equal(capture[0], productTasks[0].commands.at(-1));
      assert.ok(
        plan.tasks.some(({ id }) => id === 'build'),
        `${file} needs the build closure`,
      );
      assert.ok(
        tooling.commands.some(({ argv }) =>
          argv.includes('integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs'),
        ),
      );
      assert.ok(
        tooling.commands.some(({ argv }) =>
          argv.includes('integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs'),
        ),
      );
      assert.ok(!tooling.commands.some(({ argv }) => argv.includes('playwright') || argv.includes('capture')));
    }
  }
});

test('transitive React package change -> complete scoped tooling and product command sets', () => {
  // Given / When
  const plan = buildVerificationPlan({ changedFiles: ['packages/react/src/index.ts'], identity });
  const tooling = plan.tasks.find(({ id }) => id === 'tooling-1');
  const product = plan.tasks.find(({ id }) => id === 'react-product');

  // Then: complete command and capability sets, not just presence of a single task.
  assert.equal(plan.mode, 'scoped');
  assert.deepEqual(tooling.commands[0], { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' });
  assert.deepEqual(
    tooling.commands.map(({ argv }) => argv.join(' ')),
    [
      'install --frozen-lockfile',
      'tooling/ci/prepare-react-typegen.mjs',
      'vitest run --project examples integration-apps/react-stable-ssr/ integration-apps/react-vite-ssr/ --maxWorkers=1',
      'vitest run --project tooling tooling/docs/fixtures/ tooling/governance/ tooling/scripts/ --maxWorkers=1',
      '--test packages/cli/scripts/*.test.mjs tooling/ci/react-product-acceptance.test.mjs',
      '--test integration-apps/react-vite-ssr/tests/reliability-handoff.test.mjs',
      '--test integration-apps/react-vite-ssr/tests/verify-background-starter.test.mjs',
    ],
  );
  assert.deepEqual(tooling.capabilities, ['examples', 'tooling-1']);
  assert.deepEqual(
    product.commands.map(({ argv }) => argv.join(' ')),
    [
      'install --frozen-lockfile',
      'tooling/ci/prepare-react-typegen.mjs',
      '--filter @fluojs/example-react-vite-ssr exec playwright install chromium firefox webkit',
      'tooling/ci/react-product-acceptance.mjs capture tooling /evidence/react-product/tooling',
    ],
  );
  assert.deepEqual(product.capabilities, ['react-product']);
  assert.deepEqual(plan.capabilityTasks['react-product'], ['react-product']);
});

test('secondary compatibility retains package tests and target-local builds without full browser checks', () => {
  // Given
  const planInput = { changedFiles: ['package.json'], identity };

  // When
  const plan = buildVerificationPlan(planInput);

  // Then: each expanded secondary family keeps per-task bootstrap, package tests and the locked smoke profile.
  for (const base of ['compatibility-floor', 'compatibility-next']) {
    for (const suffix of ['1', '2', '3', '4', 'smoke']) {
      const task = plan.tasks.find((candidate) => candidate.id === `${base}-${suffix}`);
      assert.ok(task, `${base}-${suffix}`);
      assert.ok(
        task.commands.some(({ argv }) => argv.join(' ') === 'install --frozen-lockfile'),
        `${base}-${suffix}`,
      );
      assert.ok(
        task.commands.some(({ argv }) => argv.join(' ') === 'build'),
        `${base}-${suffix}`,
      );
      if (suffix !== 'smoke') {
        assert.ok(
          task.commands.some(({ argv }) => argv.includes('--project') && argv.includes('packages')),
          `${base}-${suffix}`,
        );
      }
    }
    assert.ok(
      plan.tasks
        .find(({ id }) => id === `${base}-smoke`)
        .commands.some(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'smoke'),
      base,
    );
    assert.ok(
      plan.tasks
        .filter(({ id }) => id.startsWith(`${base}-`))
        .every(({ commands }) => commands.every(({ argv }) => !argv.includes('playwright'))),
      base,
    );
  }
});

test('the extended profile restores complete secondary verification', () => {
  // Given
  const input = { changedFiles: ['package.json'], identity, profile: 'extended' };

  // When
  const plan = buildVerificationPlan(input);

  // Then
  assert.equal(plan.profile, 'extended');
  for (const id of ['compatibility-floor', 'compatibility-next']) {
    const task = plan.tasks.find((candidate) => candidate.id === id);
    assert.ok(
      task.commands.some(({ argv }) => argv.join(' ') === 'typecheck'),
      id,
    );
    for (const command of ['exec oxlint', 'verify:public-export-tsdoc']) {
      assert.ok(
        task.commands.some(({ argv }) => argv.join(' ') === command),
        id,
      );
    }
    assert.ok(
      task.commands.some(({ argv }) => argv.includes('test:verify')),
      id,
    );
    assert.ok(
      task.commands.some(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'full'),
      id,
    );
    assert.ok(
      task.commands.every(({ argv }) => argv.join(' ') !== 'test:node'),
      id,
    );
  }
});

test('the runtime floor consumes a bundle without installing or compiling the workspace', () => {
  // Given
  const input = { changedFiles: ['packages/runtime/src/index.ts'], identity };

  // When
  const task = buildVerificationPlan(input).tasks.find(({ id }) => id === 'runtime-floor');

  // Then
  assert.ok(task);
  assert.equal(task.runtime, 'runtimeFloor');
  assert.ok(task.commands.every(({ executable }) => executable !== 'pnpm'));
  assert.ok(task.commands.some(({ argv }) => argv.includes('tooling/testing/node-runtime-floor.mjs')));
});

test('a missing required capability cannot create an apparently complete plan', () => {
  // Given
  const manifest = structuredClone(readVerificationManifest());
  assert.ok(Array.isArray(manifest.tasks));
  manifest.tasks = manifest.tasks.filter(({ id }) => id !== 'native-web');

  // When / Then
  assert.throws(
    () => buildVerificationPlan({ changedFiles: ['package.json'], identity, manifest }),
    /missing|capability|native-web/u,
  );
});

test('unknown verification profiles fail closed', () => {
  // Given / When / Then
  assert.throws(
    () => buildVerificationPlan({ changedFiles: ['package.json'], identity, profile: 'native-fast' }),
    /profile/u,
  );
});

test('binds embedded base arguments to the exact reviewed commit', () => {
  // Given / When
  const plan = buildVerificationPlan({ changedFiles: ['package.json'], identity });

  // Then
  const release = plan.tasks
    .find(({ id }) => id === 'static')
    .commands.find(({ argv }) => argv.includes('tooling/release/verify-changeset-release-lane.mjs'));
  assert.ok(release.argv.includes(`--base-ref=${identity.baseSha}`));
  assert.ok(
    plan.tasks.every(({ commands }) =>
      commands.every(({ argv }) => argv.every((value) => !value.includes('{baseSha}'))),
    ),
  );
});

test('PR starters use frozen snapshots while extended checks also exercise fresh resolution', () => {
  // Given / When
  const pr = buildVerificationPlan({ changedFiles: ['package.json'], identity });
  const extended = buildVerificationPlan({ changedFiles: ['package.json'], identity, profile: 'extended' });

  // Then
  const starterCommands = (plan) =>
    plan.tasks.flatMap(({ commands }) => commands).filter(({ argv }) => argv.includes('sandbox:matrix'));
  assert.ok(starterCommands(pr).every(({ env }) => env.FLUO_CLI_SANDBOX_DEPENDENCIES === 'locked'));
  assert.equal(starterCommands(extended).filter(({ env }) => env.FLUO_CLI_SANDBOX_DEPENDENCIES === 'fresh').length, 1);
});

test('reports an inapplicable benchmark explicitly instead of claiming its capability passed', () => {
  // Given / When
  const unrelated = buildVerificationPlan({ changedFiles: ['packages/http/src/index.ts'], identity });
  const applicable = buildVerificationPlan({ changedFiles: ['tooling/benchmarks/http-comparison/run.ts'], identity });

  // Then
  assert.equal(unrelated.capabilityTasks['isolated-benchmark'], undefined);
  assert.equal(unrelated.notApplicableCapabilities['isolated-benchmark'], 'no isolated benchmark changes');
  assert.deepEqual(applicable.capabilityTasks['isolated-benchmark'], ['static']);
  assert.equal(applicable.notApplicableCapabilities['isolated-benchmark'], undefined);
});

test('host checkout paths and symbolic base refs do not change semantic plan identity', () => {
  // Given: The same reviewed tree can be checked out on local and CI hosts.
  const input = { changedFiles: ['tooling/ci/verify-local.mjs'], identity };
  const local = buildVerificationPlan(input);
  const remote = buildVerificationPlan({
    ...input,
    identity: { ...identity, root: '/home/runner/work/fluo/fluo', baseRef: identity.baseSha },
  });
  // When / Then: Physical paths differ, while all executable DAG semantics agree.
  assert.notEqual(local.identity.root, remote.identity.root);
  assert.equal(local.semanticDigest, remote.semanticDigest);
  assert.notEqual(JSON.stringify(local), JSON.stringify(remote));
});
