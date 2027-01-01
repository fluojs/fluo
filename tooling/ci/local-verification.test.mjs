import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { materializeReceipt, receiptFor } from './fixtures/receipt.mjs';

import {
  buildVerificationPlan,
  digest,
  readVerificationManifest,
  receiptIsCurrent,
  receiptMatchesPlan,
  validateReceipt,
  validateReceiptEvidence,
  verificationModeForChanges,
} from './local-verification.mjs';

const identity = {
  baseRef: 'b'.repeat(40),
  baseSha: 'b'.repeat(40),
  changedFilesDigest: 'c'.repeat(64),
  clean: true,
  diffDigest: 'd'.repeat(64),
  headSha: 'a'.repeat(40),
  mergeBase: 'b'.repeat(40),
  root: '/repo',
  treeSha: 'f'.repeat(40),
  worktreeStatusDigest: '0'.repeat(64),
};

test('full, scoped and documentation plans require one read-only format check', () => {
  for (const [path, profile, mode] of [
    ['.oxfmtrc.json', 'pr', 'full'],
    ['docs/reference/node-support.md', 'extended', 'full'],
    ['packages/email/src/index.ts', 'pr', 'scoped'],
    ['docs/reference/node-support.md', 'pr', 'docs'],
  ]) {
    const plan = buildVerificationPlan({ changedFiles: [path], identity, profile });
    assert.equal(plan.mode, mode);
    const checks = plan.tasks.flatMap(({ id, commands }) =>
      commands.flatMap((command, index) =>
        command.executable === 'pnpm' && ['lint', 'format', 'format:check'].includes(command.argv[0])
          ? [{ id, command, prior: commands.slice(0, index) }]
          : [],
      ),
    );
    assert.equal(checks.length, 1, `${mode}/${profile}`);
    assert.equal(checks[0].id, 'static');
    assert.deepEqual(checks[0].command, {
      executable: 'pnpm',
      argv: [mode === 'full' ? 'lint' : 'format:check'],
      cwd: '.',
    });
    assert.deepEqual(checks[0].prior[0], { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' });
    assert.deepEqual(plan.capabilityTasks.format, ['static']);
  }
});

test('the full primary profile maps every triggered companion onto existing tasks', () => {
  const plan = buildVerificationPlan({
    changedFiles: [
      'packages/core/package.json',
      'packages/core/src/index.mjs',
      'packages/core/test/global-setup.ts',
      'docs/reference/node-support.md',
    ],
    identity,
  });
  assert.deepEqual(plan.companionChecks, [
    'declaration-importers',
    'documentation-governance',
    'global-setup-contract',
    'manifest-lockfile',
    'package-dependency-closure',
    'source-copy-inventory',
  ]);
  for (const id of plan.companionChecks) assert.deepEqual(plan.capabilityTasks[id], ['static'], id);
  const commands = plan.tasks.flatMap((task) => task.commands.map((command) => command.argv.join(' ')));
  assert.ok(commands.includes('verify:docs'));
  assert.ok(commands.includes('lint'));
  assert.equal(
    plan.tasks.some((task) => task.commands.some((command) => command.argv.join(' ') === 'test:verify')),
    false,
  );
  const nativeWeb = plan.tasks.find((task) => task.id === 'native-web');
  assert.ok(
    nativeWeb?.commands.some((command) =>
      command.argv.includes('packages/testing/src/portability/web-runtime-adapter-portability.test.ts'),
    ),
  );
  assert.equal(
    plan.tasks.some((task) => task.commands.some((command) => command.executable === 'deno')),
    false,
  );
});

test('React comparison uses a distinct conditional capability in the existing catalog', () => {
  const react = buildVerificationPlan({
    changedFiles: ['tooling/benchmarks/react-app-comparison/src/evaluate.ts'],
    identity,
  });
  assert.equal(react.tasks.length, 25);
  assert.deepEqual(react.capabilityTasks['react-app-benchmark'], ['static']);
  assert.ok(
    react.tasks.find((task) => task.id === 'static')?.commands.some((command) => command.argv.includes('test:smoke')),
  );
  const browserInstall = react.tasks
    .find((task) => task.id === 'static')
    ?.commands.find((command) => command.argv.includes('playwright'));
  assert.deepEqual(browserInstall?.argv, [
    '--package=pnpm@10.4.1',
    'dlx',
    'pnpm',
    '--dir',
    'tooling/benchmarks/react-app-comparison',
    '--ignore-workspace',
    'exec',
    'playwright',
    'install',
    'chromium',
  ]);
  assert.deepEqual(browserInstall.env, { PLAYWRIGHT_BROWSERS_PATH: '/tmp/fluo-react-app-browsers' });
  const browserSmoke = react.tasks
    .find((task) => task.id === 'static')
    ?.commands.find((command) => command.argv.includes('test:smoke'));
  assert.deepEqual(browserSmoke.env, browserInstall.env);
  assert.equal(react.capabilityTasks['isolated-benchmark'], undefined);
  const http = buildVerificationPlan({
    changedFiles: ['tooling/benchmarks/http-comparison/src/run.mjs'],
    identity,
  });
  assert.deepEqual(http.capabilityTasks['isolated-benchmark'], ['static']);
  assert.equal(http.capabilityTasks['react-app-benchmark'], undefined);
});

test('unknown changes remain full and companion trigger changes cannot silently remove coverage', () => {
  const manifest = readVerificationManifest();
  assert.equal(verificationModeForChanges(['unknown.txt'], manifest), 'full');
  assert.equal(verificationModeForChanges(['packages/core/package.json'], manifest), 'full');
  assert.equal(buildVerificationPlan({ changedFiles: ['package.json'], identity, manifest }).mode, 'full');
  assert.equal(buildVerificationPlan({ changedFiles: ['unknown.txt'], identity }).mode, 'full');
  const malformed = structuredClone(readVerificationManifest());
  malformed.companions[0].when = 'unknown';
  assert.throws(
    () => buildVerificationPlan({ changedFiles: ['package.json'], identity, manifest: malformed }),
    /unknown/u,
  );
  const duplicate = structuredClone(readVerificationManifest());
  duplicate.companions[1].id = duplicate.companions[0].id;
  assert.throws(
    () => buildVerificationPlan({ changedFiles: ['package.json'], identity, manifest: duplicate }),
    /duplicate/u,
  );
});

test('v1 native receipt and wrong platform, profile, image or source fail admission', () => {
  const plan = buildVerificationPlan({ changedFiles: [], identity });
  const receipt = receiptFor(plan);
  assert.deepEqual(validateReceipt(receipt), { valid: true });
  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
  assert.equal(receiptIsCurrent(receipt, { ...identity, treeSha: '9'.repeat(40) }), false);
  assert.equal(validateReceipt({ ...receipt, version: 1 }).valid, false);
  assert.equal(validateReceipt({ ...receipt, hostChecks: null }).valid, false);
  assert.equal(validateReceipt({ ...receipt, imageIdentity: { ...receipt.imageIdentity, id: null } }).valid, false);
  const missingHostCommand = structuredClone(receipt);
  missingHostCommand.hostChecks.commands = [];
  assert.equal(receiptMatchesPlan(missingHostCommand, identity, plan), false);
  assert.equal(receiptMatchesPlan({ ...receipt, profile: 'extended' }, identity, plan), false);
  assert.equal(
    validateReceipt({ ...receipt, imageIdentity: { ...receipt.imageIdentity, key: `sha256:${'9'.repeat(64)}` } }).valid,
    false,
  );
  assert.equal(validateReceipt({ ...receipt, identity: { ...identity, clean: false } }).valid, false);
  const wrongPlatform = structuredClone(receipt);
  wrongPlatform.taskResults[0].environment.arch = 'x64';
  assert.equal(validateReceipt(wrongPlatform).valid, false);
  const wrongRuntime = structuredClone(receipt);
  wrongRuntime.taskResults[0].environment.node.floor = '24.21.0';
  assert.equal(validateReceipt(wrongRuntime).valid, false);
  const incomplete = structuredClone(receipt);
  incomplete.taskResults.pop();
  assert.equal(receiptMatchesPlan(incomplete, identity, plan), false);
  const failed = structuredClone(receipt);
  failed.taskResults[0].commands[0].exitCode = 1;
  assert.equal(validateReceipt(failed).valid, false);
});

test('receiptMatchesPlan: correct inventory but missing or conflicting task selection -> rejects success', () => {
  const plan = buildVerificationPlan({ changedFiles: [], identity });
  const receipt = receiptFor(plan);

  for (const result of receipt.taskResults) {
    const { selected, node } = result.environment;
    const other = selected.node === `v${node.primary}` ? node.compat24 : node.primary;
    for (const observed of [undefined, { ...selected, node: `v${other}` }, { ...selected, pnpm: '12.31.1' }]) {
      result.environment.selected = observed;
      assert.equal(receiptMatchesPlan(receipt, identity, plan), false, result.taskId);
    }
    result.environment.selected = selected;
  }
  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
});

test('receiptMatchesPlan: npm required by the selected command, not by build inputs or task name', () => {
  for (const [file, id, required] of [
    ['packages/email/src/index.ts', 'build', false],
    ['packages/email/src/index.ts', 'packages-1', true],
    ['packages/email/src/index.ts', 'compatibility-next', true],
    ['packages/cli/src/index.ts', 'packages-1', true],
    ['packages/discord/src/index.ts', 'packages-1', false],
    ['packages/i18n/src/index.ts', 'compatibility-floor', false],
    ['package.json', 'native-bun', false],
    ['package.json', 'packed', false],
    ['package.json', 'studio', true],
    ['package.json', 'starters', true],
    ['package.json', 'compatibility-floor-smoke', true],
  ]) {
    const plan = buildVerificationPlan({ changedFiles: [file], identity });
    const receipt = receiptFor(plan);
    const { selected } = receipt.taskResults.find(({ taskId }) => taskId === id).environment;
    assert.equal(receiptMatchesPlan(receipt, identity, plan), true);

    delete selected.npm;

    assert.equal(receiptMatchesPlan(receipt, identity, plan), !required, `${file}: ${id}`);
    if (required) {
      for (const malformed of [null, ['11.19.0'], '11.19', '11.19.0-beta']) {
        selected.npm = malformed;
        assert.equal(receiptMatchesPlan(receipt, identity, plan), false, id);
      }
    }
  }
});

test('floor Node receipt: omitted command or failed suite -> rejects success evidence', () => {
  const plan = buildVerificationPlan({
    changedFiles: ['.agents/skills/execute-lane/scripts/guard.test.mjs'],
    identity,
  });
  const receipt = receiptFor(plan);
  const floor = receipt.taskResults.find(({ taskId }) => taskId === 'compatibility-floor-smoke');
  const index = floor.commands.findIndex(({ command }) => command.argv.join(' ') === 'test:node');

  assert.notEqual(index, -1);
  assert.deepEqual(validateReceipt(receipt), { valid: true });
  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
  const missing = structuredClone(receipt);
  missing.taskResults.find(({ taskId }) => taskId === floor.taskId).commands.splice(index, 1);
  assert.equal(receiptMatchesPlan(missing, identity, plan), false);
  const failed = structuredClone(receipt);
  failed.taskResults.find(({ taskId }) => taskId === floor.taskId).commands[index].exitCode = 1;
  assert.equal(validateReceipt(failed).valid, false);
  const wrongRuntime = structuredClone(receipt);
  wrongRuntime.taskResults.find(({ taskId }) => taskId === floor.taskId).environment.node.compat24 = '24.21.0';
  assert.equal(validateReceipt(wrongRuntime).valid, false);
});

test('host, injected Workers and emitted receipts: missing, failed or stale commands cannot pass', () => {
  const plan = buildVerificationPlan({ changedFiles: ['package.json'], identity });
  const receipt = receiptFor(plan);
  for (const argv of [
    '--filter @fluojs/platform-nextjs test:e2e',
    '--test packages/email/tests/queue-binary-attachments.node.test.mjs',
    '--test packages/discord/src/webhook-cancellation.test.ts',
    '--test tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.test.mjs',
    '--test tooling/native-runtime/cloudflare-workers-response-cookie-conformance.test.mjs',
  ]) {
    const task = receipt.taskResults.find(({ commands }) =>
      commands.some(({ command }) => command.argv.join(' ') === argv),
    );
    assert.ok(task, argv);
    const index = task.commands.findIndex(({ command }) => command.argv.join(' ') === argv);
    const missing = structuredClone(receipt);
    missing.taskResults.find(({ taskId }) => taskId === task.taskId).commands.splice(index, 1);
    assert.equal(receiptMatchesPlan(missing, identity, plan), false, argv);
    for (const field of [
      { exitCode: 1 },
      { signal: 'SIGTERM' },
      { spawnError: 'spawn failed' },
      { identityAfter: { ...task.commands[index].identityAfter, treeSha: '9'.repeat(40) } },
    ]) {
      const failed = structuredClone(receipt);
      Object.assign(failed.taskResults.find(({ taskId }) => taskId === task.taskId).commands[index], field);
      assert.equal(validateReceipt(failed).valid, false, argv);
    }
  }
});

test('v2 receipt authenticates log, archive and receipt bytes inside the real evidence root', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-receipt-v2-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const receiptIdentity = { ...identity, root };
  const plan = buildVerificationPlan({ changedFiles: [], identity: receiptIdentity });
  const receipt = materializeReceipt(plan);
  const receiptPath = join(root, '.omo/verification/receipt.json');
  writeFileSync(receiptPath, JSON.stringify(receipt));
  const reference = {
    worktree: root,
    receiptPath: relative(root, receiptPath),
    receiptSha256: digest(readFileSync(receiptPath)),
  };
  const evidence = validateReceiptEvidence(receipt, reference);
  assert.equal(evidence.valid, true, evidence.reason);
  const original = readFileSync(join(root, receipt.artifacts[0].path));
  writeFileSync(join(root, receipt.artifacts[0].path), 'changed');
  assert.equal(validateReceiptEvidence(receipt, reference).valid, false);
  writeFileSync(join(root, receipt.artifacts[0].path), original);
  writeFileSync(receiptPath, 'tampered');
  assert.equal(validateReceiptEvidence(receipt, reference).valid, false);
});

test('symlink escape cannot redirect receipt evidence outside the worktree', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-v2-symlink-'));
  const outside = mkdtempSync(join(tmpdir(), 'fluo-v2-outside-'));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const receipt = receiptFor(buildVerificationPlan({ changedFiles: [], identity: { ...identity, root } }));
  mkdirSync(join(root, '.omo'));
  symlinkSync(outside, join(root, '.omo/verification'));
  const receiptPath = join(root, '.omo/verification/receipt.json');
  writeFileSync(receiptPath, JSON.stringify(receipt));
  assert.equal(
    validateReceiptEvidence(receipt, {
      worktree: root,
      receiptPath: relative(root, receiptPath),
      receiptSha256: digest(readFileSync(receiptPath)),
    }).valid,
    false,
  );
});

test('v2 schema keeps typed clean source and task artifact evidence', () => {
  const schema = JSON.parse(readFileSync(new URL('./local-verification-receipt.schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.properties.version.const, 2);
  assert.equal(schema.$defs.identity.properties.clean.const, true);
  for (const field of [
    'taskResults',
    'capabilityTasks',
    'environmentLockDigest',
    'imageIdentity',
    'artifacts',
    'logs',
  ]) {
    assert.ok(schema.required.includes(field), field);
  }
});

test('full PR receipts require every shard result and reject stale, wrong-runtime or duplicated evidence', () => {
  // Given: a complete successful fixture for the expanded 25-task plan.
  const plan = buildVerificationPlan({ changedFiles: [], identity });
  assert.equal(plan.tasks.length, 25);
  const receipt = receiptFor(plan);
  assert.equal(validateReceipt(receipt).valid, true);
  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);

  // When / Then: one mutated machine-consumed field each.
  const stageMissing = structuredClone(receipt);
  stageMissing.stages.pop();
  assert.equal(receiptMatchesPlan(stageMissing, identity, plan), false);
  const replaced = structuredClone(receipt);
  const direct = replaced.taskResults.find((item) => item.taskId === 'tooling-2').observations[0];
  direct.cases[0].id = 'different';
  direct.declared[0] = JSON.stringify([direct.cases[0].file, 'different']);
  assert.equal(receiptMatchesPlan(replaced, identity, plan), false);
  const foreign = structuredClone(receipt);
  foreign.hostChecks.observations[0].root = '/other/checkout';
  assert.equal(receiptMatchesPlan(foreign, identity, plan), false);
  const missing = structuredClone(receipt);
  missing.taskResults.splice(
    missing.taskResults.findIndex((result) => result.taskId === 'compatibility-floor-3'),
    1,
  );
  assert.equal(receiptMatchesPlan(missing, identity, plan), false);

  const duplicated = structuredClone(receipt);
  duplicated.taskResults.find((result) => result.taskId === 'compatibility-floor-4').taskId = 'compatibility-floor-3';
  assert.equal(validateReceipt(duplicated).valid, false);

  const wrongRuntime = structuredClone(receipt);
  wrongRuntime.taskResults.find((result) => result.taskId === 'compatibility-next-2').environment.node.compat26 =
    '24.21.0';
  assert.equal(validateReceipt(wrongRuntime).valid, false);

  const stale = structuredClone(receipt);
  stale.taskResults.find((result) => result.taskId === 'compatibility-floor-smoke').headSha = '9'.repeat(40);
  assert.equal(receiptMatchesPlan(stale, identity, plan), false);
});

test('wide scoped receipt: missing second shard or repeated first shard -> rejected', () => {
  const plan = buildVerificationPlan({ changedFiles: ['packages/http/src/index.ts'], identity });
  const receipt = receiptFor(plan);

  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
  const second = receipt.taskResults.filter((task) =>
    task.commands.some(({ command }) => command.argv.includes('--shard=2/2')),
  );
  assert.equal(second.length, 3);
  for (const task of second) {
    const taskResults = receipt.taskResults.filter((result) => result !== task);
    assert.equal(receiptMatchesPlan({ ...receipt, taskResults }, identity, plan), false);
    const changed = structuredClone(receipt);
    const duplicate = changed.taskResults.find((result) => result.taskId === task.taskId);
    const { argv } = duplicate.commands.find(({ command }) => command.argv.includes('--shard=2/2')).command;
    argv[argv.indexOf('--shard=2/2')] = '--shard=1/2';
    assert.equal(receiptMatchesPlan(changed, identity, plan), false);
  }
});

test('the extended profile executes full secondary verification exactly once per runtime', () => {
  // Given / When
  const plan = buildVerificationPlan({ changedFiles: [], identity, profile: 'extended' });

  // Then
  assert.equal(plan.tasks.length, 17);
  assert.deepEqual(
    plan.tasks.map(({ id }) => id).filter((id) => id.startsWith('compatibility-')),
    ['compatibility-floor', 'compatibility-next'],
  );
  for (const id of ['compatibility-floor', 'compatibility-next']) {
    const task = plan.tasks.find((candidate) => candidate.id === id);
    const count = (argv) => task.commands.filter(({ argv: candidate }) => candidate.join(' ') === argv).length;
    assert.equal(count('typecheck'), 1, id);
    const lint = task.commands.findIndex(({ argv }) => argv.join(' ') === 'exec oxlint');
    assert.ok(lint > 0, id);
    assert.deepEqual(
      task.commands.slice(lint - 1, lint + 3).map(({ argv }) => argv.join(' ')),
      ['typecheck', 'exec oxlint', 'verify:public-export-tsdoc', 'test:verify'],
      id,
    );
    assert.equal(count('exec oxlint'), 1, id);
    assert.equal(count('verify:public-export-tsdoc'), 1, id);
    assert.equal(count('test:verify'), 1, id);
    assert.equal(task.commands.filter(({ env }) => env?.FLUO_CLI_SANDBOX_PROFILE === 'full').length, 1, id);
    assert.equal(task.commands.filter(({ argv }) => argv.some((arg) => arg.startsWith('--shard='))).length, 0, id);
  }
});

test('lint policy changes select the full root lint gate', () => {
  const plan = buildVerificationPlan({ changedFiles: ['.oxlintrc.json'], identity });
  assert.equal(plan.mode, 'full');
  assert.equal(plan.selection.reason, 'changed graph or global verification input .oxlintrc.json');
  assert.ok(
    plan.tasks
      .find(({ id }) => id === 'static')
      .commands.some(({ executable, argv }) => executable === 'pnpm' && argv.length === 1 && argv[0] === 'lint'),
  );
});

test('scoped static lint tolerates changed directories outside the lint policy and retains TSDoc', () => {
  const plan = buildVerificationPlan({ changedFiles: ['integration-apps/minimal/src/main.ts'], identity });
  const commands = plan.tasks.find(({ id }) => id === 'static').commands;
  const index = commands.findIndex(({ argv }) => argv.includes('integration-apps/minimal'));
  assert.ok(index !== -1, 'static task lints the scoped directory');
  assert.deepEqual(commands.slice(index, index + 2), [
    {
      executable: 'pnpm',
      argv: ['exec', 'oxlint', '--no-error-on-unmatched-pattern', 'integration-apps/minimal'],
      cwd: '.',
    },
    { executable: 'pnpm', argv: ['verify:public-export-tsdoc'], cwd: '.' },
  ]);
});

test('full and scoped Oxlint share file exclusions, tolerate an empty scope and fail on included errors', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-lint-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  for (const name of ['.oxlintrc.json', '.gitignore']) {
    copyFileSync(new URL(`../../${name}`, import.meta.url), join(root, name));
  }
  writeFileSync(join(root, 'package.json'), '{}');
  const writeSource = (name, source) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  };
  const cron = 'packages/cron/src/lint-probe.ts';
  const hooks = 'packages/react/src/lint-hooks-probe.ts';
  const nonReact = 'packages/graphql/src/lint-probe.ts';
  const scopeWithoutTargets = 'integration-apps/minimal/src/lint-probe.ts';
  const included = [
    cron,
    hooks,
    nonReact,
    'integration-apps/react-vite-ssr/tests/lint-probe.ts',
    'tooling/lint-probe.mjs',
    'tooling/lint-probe.ts',
  ];
  const excluded = [
    scopeWithoutTargets,
    'packages/cron/src/lint-probe.mts',
    'packages/cron/lint-probe.ts',
    'integration-apps/react-vite-ssr/tests/typegen-fixture/generated/react-pages.ts',
    'tooling/benchmarks/http-comparison/src/nestjs/lint-probe.ts',
    'tooling/benchmarks/http-comparison/src/nestjs-express/lint-probe.ts',
    'tooling/benchmarks/http-comparison/results/issue3941/collector.ts',
  ];
  for (const path of included) writeSource(path, 'export const ready = true;\n');
  for (const path of excluded) writeSource(path, 'debugger;\n');
  mkdirSync(join(root, 'packages/react'), { recursive: true });
  copyFileSync(
    new URL('../../packages/react/package.json', import.meta.url),
    join(root, 'packages/react/package.json'),
  );
  writeSource(
    nonReact,
    "import { useServer } from 'graphql-ws/use/ws';\nexport function start() { return useServer({}); }\n",
  );

  const bin = fileURLToPath(new URL('../../node_modules/.bin/', import.meta.url));
  const run = (executable, ...argv) =>
    spawnSync(executable, argv, {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
    });
  const selectedCommand = (path) =>
    buildVerificationPlan({ changedFiles: [path], identity })
      .tasks.find(({ id }) => id === 'static')
      .commands.find(({ argv }) => argv[0] === 'exec' && argv[1] === 'oxlint');
  const full = run('pnpm', 'exec', 'oxlint', '--debug=files');
  assert.equal(full.status, 0, full.stderr || full.stdout);
  assert.deepEqual(full.stdout.trim().split(/\r?\n/u).sort(), [...included].sort());

  const scoped = selectedCommand(cron);
  const scopedHooks = selectedCommand(hooks);
  const empty = selectedCommand(scopeWithoutTargets);
  assert.ok(scoped && scopedHooks && empty);

  writeSource(
    hooks,
    [
      "import { useEffect, useState } from 'react';",
      'export function useExample(enabled: boolean) {',
      '  if (enabled) { useState(1); }',
      '  useEffect(() => { console.warn(enabled); }, []);',
      '}',
    ].join('\n'),
  );
  const fullLint = ['pnpm', 'exec', 'oxlint'];
  for (const command of [fullLint, [scopedHooks.executable, ...scopedHooks.argv]]) {
    const failure = run(...command, '--format=json');
    assert.equal(failure.status, 1, failure.stderr || failure.stdout);
    assert.deepEqual(
      JSON.parse(failure.stdout)
        .diagnostics.map(({ code, severity, filename }) => [code, severity, filename])
        .sort(),
      [
        ['react-hooks(exhaustive-deps)', 'error', hooks],
        ['react-hooks(rules-of-hooks)', 'error', hooks],
      ],
    );
  }
  writeSource(hooks, 'export const ready = true;\n');

  writeSource(cron, "import { Stats, readFileSync } from 'node:fs';\nexport type FileInfo = Stats;\n");
  const cronLint = [scoped.executable, ...scoped.argv];
  const warning = run(...cronLint, '--format=json');
  assert.equal(warning.status, 0, warning.stderr || warning.stdout);
  assert.deepEqual(
    JSON.parse(warning.stdout)
      .diagnostics.map(({ code, severity, filename }) => [code, severity, filename])
      .sort(),
    [
      ['eslint(no-unused-vars)', 'warning', cron],
      ['typescript(consistent-type-imports)', 'warning', cron],
    ],
  );

  writeSource(cron, 'debugger;\n');
  for (const command of [fullLint, cronLint]) {
    const failure = run(...command, '--format=json');
    assert.equal(failure.status, 1, failure.stderr || failure.stdout);
    assert.deepEqual(
      JSON.parse(failure.stdout).diagnostics.map(({ code, severity, filename }) => [code, severity, filename]),
      [['eslint(no-debugger)', 'error', cron]],
    );
  }

  const emptyResult = run(empty.executable, ...empty.argv);
  assert.equal(emptyResult.status, 0, emptyResult.stderr || emptyResult.stdout);
  const explicitlyExcluded = run(
    ...fullLint,
    '--no-error-on-unmatched-pattern',
    ...excluded,
    'packages/cron/src/removed.ts',
  );
  assert.equal(explicitlyExcluded.status, 0, explicitlyExcluded.stderr || explicitlyExcluded.stdout);
});

test('receipt: required typegen preparation omitted or failed -> cannot certify the canonical plan', () => {
  const plan = buildVerificationPlan({ changedFiles: ['integration-apps/react-vite-ssr/src/app.ts'], identity });
  const receipt = receiptFor(plan);
  assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
  const task = receipt.taskResults.find(({ taskId }) => taskId === 'tooling-1');
  const index = task.commands.findIndex(({ command }) => command.argv.includes('tooling/ci/prepare-react-typegen.mjs'));
  assert.ok(index >= 0);
  task.commands[index].exitCode = 3;
  assert.equal(validateReceipt(receipt).valid, false);
  task.commands.splice(index, 1);
  assert.equal(receiptMatchesPlan(receipt, identity, plan), false);
});
