import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  buildVerificationPlan,
  digest,
  readVerificationManifest,
  receiptMatchesPlan,
  validateReceiptEvidence,
} from './local-verification.mjs';
import { materializeReceipt, verificationInputs } from './fixtures/receipt.mjs';
import { collectIdentity } from './verify-local.mjs';
import { produceWorkflowResult } from './verification-workflow.mjs';

const script = new URL('./verify-local.mjs', import.meta.url);

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-verification-plan-cli-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [
    'tooling/ci/verify-local.mjs',
    'tooling/ci/verification-scheduler.mjs',
    'tooling/ci/verification-workflow.mjs',
    'tooling/ci/verification-files.mjs',
    'tooling/ci/verification-next.mjs',
    'tooling/ci/verification-executions.mjs',
    'tooling/ci/verification-playwright.mjs',
    'tooling/ci/verification-observer.mjs',
    'tooling/ci/verification-timing.mjs',
    'tooling/ci/verification-outputs.mjs',
    'tooling/ci/prepared-build.mjs',
    'tooling/ci/local-verification.mjs',
    'tooling/ci/verification-node.mjs',
    'tooling/ci/verification-origin.mjs',
    'tooling/ci/detect-pr-verification-scope.mjs',
    'tooling/ci/test-catalog.mjs',
    'tooling/ci/verification-runner.mjs',
    'tooling/ci/verification-loopback.mjs',
    'tooling/ci/verification-environment.mjs',
    'tooling/ci/verification-failure.mjs',
    'tooling/ci/local-verification-manifest.json',
    'tooling/ci/local-verification-receipt.schema.json',
    'tooling/ci/environment.lock.json',
    'tooling/ci/Dockerfile',
    'tooling/testing/node-runtime-floor.mjs',
    '.agents/workflow-contracts/schema-validator.mjs',
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(new URL(`../../${file}`, import.meta.url), join(root, file));
  }
  const { packageManager } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, packageManager }));
  writeFileSync(join(root, '.gitignore'), '.omo/\n');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  return {
    root,
    commit() {
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture');
      return git('rev-parse', 'HEAD').trim();
    },
  };
}

test('prints a machine-readable clean exact-head plan without creating a receipt', (t) => {
  const { root, commit } = fixture(t);
  commit();
  const result = spawnSync(
    process.execPath,
    [join(root, 'tooling/ci/verify-local.mjs'), '--plan', '--profile', 'extended', '--base-ref', 'HEAD'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.trim().length > 0, 'plan command must emit JSON');
  const plan = JSON.parse(result.stdout);
  assert.equal(typeof plan.identity.headSha, 'string');
  assert.equal(plan.tasks[0].id, 'build');
  assert.equal(plan.profile, 'extended');
  assert.equal(plan.identity.clean, true);
  assert.equal(plan.launchDigest, undefined);
  assert.equal(existsSync(join(root, '.omo/verification')), false);
});

test('local launches: a repeated CI hint cannot authorize previous host or Linux output', (t) => {
  const { root, commit } = fixture(t);
  verificationInputs(root);
  const base = commit();
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/guide.md'), 'fixture\n');
  commit();
  const env = { ...process.env, GITHUB_ACTIONS: undefined, FLUO_CI_ATTEMPT: '443:2' };
  const launch = () =>
    JSON.parse(
      execFileSync(process.execPath, ['tooling/ci/verify-local.mjs', '--plan', '--base-ref', base], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 10_000,
      }),
    );
  const first = launch();
  const current = launch();
  assert.equal(first.semanticDigest, current.semanticDigest);
  const runner = join(root, '.omo/verification/ci-parity/runner');
  const output = join(runner, 'results');
  const planFile = join(root, '.git/current.json');
  writeFileSync(planFile, JSON.stringify(current));
  const backup = join(root, '.git/previous');
  const check = (receipt, accepted) => {
    const receiptPath = '.omo/verification/receipt.json';
    const bytes = JSON.stringify(receipt);
    writeFileSync(join(root, receiptPath), bytes);
    const local = validateReceiptEvidence(receipt, { worktree: root, receiptPath, receiptSha256: digest(bytes) });
    const native = spawnSync(
      process.execPath,
      [
        'tooling/ci/verification-runner.mjs',
        '--aggregate',
        '--plan',
        planFile,
        '--output',
        output,
        '--artifacts',
        join(runner, 'artifacts'),
      ],
      { cwd: root, env, encoding: 'utf8', timeout: 10_000 },
    );
    assert.equal(local.valid, accepted, local.reason);
    assert.equal(receiptMatchesPlan(receipt, current.identity, current), accepted);
    assert.equal(native.status, accepted ? 0 : 1, native.stderr);
    if (!accepted) assert.match(native.stderr, /attempt/u);
  };

  // Distinct attempts and independently reissued hosts on the same attempt.
  for (const prior of [first, { ...current, launchTime: '2026-09-13T23:59:59.999Z' }]) {
    const previous = materializeReceipt(prior);
    if (prior.attempt === current.attempt) check(previous, true);
    cpSync(output, backup, { recursive: true });
    for (const result of [previous.hostChecks, previous.taskResults[0]]) {
      const receipt = materializeReceipt(current);
      if (result === previous.hostChecks) {
        receipt.hostChecks = result;
        receipt.startedAt = result.startedAt;
      } else receipt.taskResults[0] = result;
      for (const { path } of [...result.logs, ...result.reports, { path: `${result.taskId ?? 'host-checks'}.json` }]) {
        cpSync(join(backup, path), join(output, path));
        receipt.logs.find((item) => item.path.endsWith(`/results/${path}`)).digest = digest(
          readFileSync(join(output, path)),
        );
      }
      check(receipt, false);
    }
    check(materializeReceipt(current), true);
  }
});

test('local CLI: preparation and finalization failures retain this attempt and its first cause', (t) => {
  const { root, commit } = fixture(t);
  verificationInputs(root);
  writeFileSync(
    join(root, 'tooling/ci/verification-runner.mjs'),
    `export * from ${JSON.stringify(new URL('./verification-runner.mjs', import.meta.url).href)};`,
  );
  writeFileSync(
    join(root, 'tooling/ci/verification-runner.docker-test.mjs'),
    `import test from 'node:test'; test('host', () => {});`,
  );
  const base = commit();
  const hook = join(root, '.git/fault.mjs');
  writeFileSync(
    hook,
    `
    import fs from 'node:fs';
    import child from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { basename, dirname, join } from 'node:path';
    const { FAULT } = process.env;
    const { writeFileSync } = fs;
    const { execFileSync, spawnSync } = child;
    let output;
    let failed = false;
    fs.writeFileSync = (path, bytes, options) => {
      if (basename(path) === 'host-launch.json') {
        output = dirname(path);
        writeFileSync('.git/issued', bytes);
      }
      if (FAULT === basename(path)) fs.mkdirSync(path);
      if (FAULT === 'denied' && dirname(path).endsWith('/.omo/verification')) throw new Error('write denied');
      return writeFileSync(path, bytes, options);
    };
    child.spawnSync = (name, args, options) => {
      if (args[0] === '--test') writeFileSync('.git/ran', FAULT);
      if (failed && FAULT === 'compound' && name === 'git') return { status: 7, stderr: 'identity unavailable' };
      return spawnSync(name, args, options);
    };
    child.execFileSync = (name, ...args) => {
      if (name !== 'docker') return execFileSync(name, ...args);
      failed = true;
      if (FAULT !== 'control') fs.unlinkSync(join(output, 'host-launch.json'));
      throw new Error('image lookup failed');
    };
    syncBuiltinESMExports();
  `,
  );
  const invoke = (fault) =>
    spawnSync(process.execPath, ['--import', hook, 'tooling/ci/verify-local.mjs', '--base-ref', base], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, FAULT: fault, GITHUB_ACTIONS: undefined },
    });
  const attempts = new Set();
  for (const fault of ['host-launch.json', 'plan.json', 'control', 'missing', 'compound', 'denied']) {
    const run = invoke(fault);

    assert.equal(run.status, 1, run.stderr);
    assert.ok(existsSync(join(root, '.git/issued')), run.stderr);
    const issued = JSON.parse(readFileSync(join(root, '.git/issued')));
    assert.equal(attempts.has(issued.attempt), false);
    attempts.add(issued.attempt);
    if (fault === 'denied') {
      assert.equal(run.stdout, '');
      assert.match(run.stderr, /image lookup failed.*host-launch\.json.*write denied/su);
      continue;
    }
    assert.ok(run.stdout, run.stderr);
    const receipt = JSON.parse(readFileSync(JSON.parse(run.stdout).path));
    assert.equal(receipt.status, 'failed');
    assert.equal(receipt.attempt, issued.attempt);
    assert.equal(receipt.startedAt, issued.startedAt);
    if (fault.endsWith('.json')) {
      assert.equal(receipt.stages[0].status, 'failed');
      assert.ok(receipt.reason.includes(fault));
      assert.equal(receipt.hostChecks, null);
      assert.equal(existsSync(join(root, '.git/ran')), false);
      continue;
    }
    assert.equal(receipt.stages.find((stage) => stage.id === 'environment').status, 'failed');
    assert.match(receipt.reason, /^image lookup failed/u);
    assert.ok(receipt.logs.some((file) => file.path.endsWith('/host-0-command.json')));
    if (fault !== 'control') assert.match(receipt.reason, /host-launch\.json/u);
    if (fault === 'compound') assert.match(receipt.reason, /identity unavailable/u);
  }
});

test('verification CLI: only the root pnpm declaration changes -> fails before plan output or Docker from a nested cwd', (t) => {
  const { root, commit } = fixture(t);
  writeFileSync(join(root, 'package.json'), '{"private":true,"packageManager":"pnpm@12.31.2"}');
  const base = commit();
  const cwd = join(root, 'tooling/ci');
  const executable = join(cwd, 'verify-local.mjs');

  for (const argv of [['--plan'], []]) {
    const result = spawnSync(process.execPath, [executable, ...argv, '--base-ref', base], { cwd, encoding: 'utf8' });

    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /packageManager.*does not match.*environment lock/u);
    const directory = join(root, '.omo/verification');
    if (argv.length) {
      assert.equal(existsSync(directory), false);
    } else {
      const files = readdirSync(directory, { recursive: true }).filter((file) => file.endsWith('.json'));
      assert.equal(files.length, 1);
      const failure = JSON.parse(readFileSync(join(directory, files[0])));
      assert.equal(failure.status, 'failed');
      assert.equal(failure.identity.headSha, base);
      assert.equal(failure.reason, result.stderr.trim());
    }
  }
});

test('verification CLI: alternate matching Node and pnpm patches -> the clean plan freezes both with the same compatibility floors', (t) => {
  const { root, commit } = fixture(t);
  const base = commit();
  const cwd = join(root, 'tooling/ci');
  const executable = join(cwd, 'verify-local.mjs');
  const plan = () => {
    const result = spawnSync(process.execPath, [executable, '--plan', '--base-ref', base], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const original = plan().environment;
  const alternate = structuredClone(original.lock);
  alternate.node.primary.version = '24.31.2';
  alternate.pnpm.version = '12.31.2';
  alternate.pnpm.url = 'https://registry.npmjs.org/@pnpm/exe.linux-arm64/-/exe.linux-arm64-12.31.2.tgz';
  writeFileSync(join(cwd, 'environment.lock.json'), JSON.stringify(alternate));
  writeFileSync(join(root, 'package.json'), '{"private":true,"packageManager":"pnpm@12.31.2"}');
  commit();

  const changed = plan().environment;

  assert.deepEqual(changed.lock, alternate);
  assert.notEqual(changed.imageKey, original.imageKey);
});

test('hashes the complete binary diff when it exceeds the default child-process buffer', (t) => {
  // Given: deterministic high-entropy bytes remain larger than 1 MiB after Git encoding.
  const { root, commit } = fixture(t);
  const base = commit();
  const binary = Buffer.alloc(2 * 1024 * 1024);
  let state = 0x12345678;
  for (let index = 0; index < binary.length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    binary[index] = state >>> 24;
  }
  writeFileSync(join(root, 'large.bin'), binary);
  commit();
  const completeDiff = execFileSync('git', ['diff', '--binary', `${base}...HEAD`], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.ok(Buffer.byteLength(completeDiff) > 1024 * 1024);
  // When / Then: neither ENOBUFS nor a truncated/text-only digest is admissible.
  let identity;
  assert.doesNotThrow(() => {
    identity = collectIdentity(root, base);
  });
  assert.equal(identity.diffDigest, digest(completeDiff));
  assert.deepEqual(identity.changedFiles, ['large.bin']);
  assert.equal(identity.clean, true);
});

for (const scenario of ['full', 'scoped', 'docs'])
  test(`local CLI: ${scenario} -> authentic selected receipt through executor boundary`, (t) => {
    // Given: only task execution is replaced; planning, source checks, aggregation,
    // receipt production and receipt authentication remain the production code.
    const { root, commit } = fixture(t);
    const actualRunner = new URL('./verification-runner.mjs', import.meta.url).href;
    // The reduced checkout has no React example. Verify its captures with the
    // same product owner as the real aggregate instead of omitting that check.
    writeFileSync(
      join(root, 'tooling/ci/verification-observer.mjs'),
      `export * from ${JSON.stringify(new URL('./verification-observer.mjs', import.meta.url).href)};`,
    );
    const actualEnvironment = new URL('./verification-environment.mjs', import.meta.url).href;
    verificationInputs(root);
    writeFileSync(
      join(root, 'tooling/ci/verification-environment.mjs'),
      `
export * from ${JSON.stringify(actualEnvironment)};
export function prepareVerificationEnvironment() {
  const lock = JSON.parse(readFileSync(new URL('./environment.lock.json', import.meta.url), 'utf8'));
  return { imageKey: imageKeyFor(lock, readFileSync(new URL('./Dockerfile', import.meta.url))), imageId: 'sha256:'+'1'.repeat(64) };
}
import { imageKeyFor } from ${JSON.stringify(actualEnvironment)};
import { readFileSync } from 'node:fs';
`,
    );
    writeFileSync(
      join(root, 'tooling/ci/verification-runner.mjs'),
      `
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digest } from './local-verification.mjs';
import { bindFixtureLogs, executionFixture, fixtureBuild, fixtureInterval, fixtureLog, fixtureTap } from ${JSON.stringify(new URL('./fixtures/execution.mjs', import.meta.url).href)};
import { aggregateResults as aggregate } from ${JSON.stringify(actualRunner)};
export { recordHostLaunch, validateTaskResult } from ${JSON.stringify(actualRunner)};
export function aggregateResults(plan, output, artifacts, ...args) {
  const results = aggregate(plan, output, artifacts, ...args);
  const late = process.env.FLUO_FIXTURE_LATE;
  if (late) {
    const [file, bytes] = JSON.parse(late);
    writeFileSync(join(dirname(output), file), bytes);
  }
  return results;
}
const put = (path, bytes) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); };
const environment = (lock,runtime) => ({
  selected:runtime==='runtimeFloor'?{node:'v'+lock.node.floor.version}
    :{node:'v'+lock.node[runtime].version,pnpm:lock.pnpm.version,npm:'11.19.0'},
  os:'linux', arch:lock.platform.arch==='arm64'?'arm64':'x64',
  node:Object.fromEntries(Object.entries(lock.node).map(([key,item])=>[key,item.version])),
  bun:Object.fromEntries(Object.entries(lock.bun).map(([key,item])=>[key,item.version])),
  pnpm:lock.pnpm.version,
  browser:{channel:lock.browser.channel,version:lock.browser.version,launched:true},
  docker:{reachable:true,version:'fixture',cliVersion:lock.docker.version},
  redis:{ping:'PONG',image:lock.redis.image},watch:{linuxVolume:true,event:'change'}
});
export function runLaunchedHostChecks(input, launch, { output }) {
  const plan = { ...input, launchTime: launch.startedAt, hostTime: new Date().toISOString() };
  const logs=plan.hostChecks.map((_,index)=>{
    const text=fixtureLog(plan,'host',{index,text:'host execution boundary'});
    const path='host-check-'+index+'.log'; put(join(output,path),text);
    return {path,digest:digest(text)};
  });
  const result={status:'passed',headSha:plan.source.headSha,treeSha:plan.source.treeSha,
    ...executionFixture(plan,'host',undefined,output), ...launch,
    planDigest:plan.semanticDigest,logs,
    commands:plan.hostChecks.map((command,index)=>({command,...fixtureInterval(plan,index),exitCode:0,signal:null,spawnError:null}))};
  const path='host-launch.json';
  result.reports.push({path,digest:digest(readFileSync(join(output,path)))});
  put(join(output,'host-checks.json'),JSON.stringify(bindFixtureLogs(result,output)));
  return result;
}
export function runTask(plan, id, output, artifacts) {
  const task=plan.tasks.find(task=>task.id===id);
  for(const dependency of task.dependencies) {
    if(!existsSync(join(output,dependency+'.json'))) throw new Error('dependency did not execute');
  }
  const build=fixtureBuild(plan,'artifact execution boundary');
  const execution=executionFixture(plan,id,task.inputs.length ? digest(build.bytes) : undefined,output);
  const logs=task.commands.map(({argv},index)=>{
    const text=fixtureLog(plan,id,{index,output,text:argv.includes('--test-reporter=tap')?fixtureTap:'task execution boundary'});
    const path=id+'-'+index+'.log'; put(join(output,path),text);
    return {path,commandIndex:index,digest:digest(text)};
  });
  const files=task.outputs.map(path=>{
    put(join(artifacts,path),path==='build.json'?build.bytes:'artifact execution boundary');
    const bytes=readFileSync(join(artifacts,path));
    return {path,digest:digest(bytes),size:bytes.length};
  });
  const identity={headSha:plan.source.headSha,treeSha:plan.source.treeSha,statusDigest:digest('')};
  const result={version:2,status:'passed',taskId:id,headSha:plan.source.headSha,treeSha:plan.source.treeSha,
    ...(id==='build'?{buildMetadata:build.buildMetadata}:{}),
    ...execution,
    planDigest:plan.semanticDigest,imageKey:plan.environment.imageKey,imageId:'sha256:'+'1'.repeat(64),
    environment:environment(plan.environment.lock,task.runtime),logs,artifacts:files,
    commands:task.commands.map((command,index)=>({command,...fixtureInterval(task,index),exitCode:0,signal:null,spawnError:null,
      identityBefore:identity,identityAfter:identity}))};
  put(join(output,id+'.json'),JSON.stringify(bindFixtureLogs(result,output)));
  return result;
}
if (process.argv[1] && import.meta.url === new URL('file://'+process.argv[1]).href) {
  const get = flag => process.argv[process.argv.indexOf(flag)+1];
  try {
    const plan=JSON.parse(readFileSync(get('--plan'),'utf8'));
    if (process.env.FLUO_FIXTURE_FAIL_TASK===get('--task')) throw new Error('fixture task failure');
    const result=runTask(plan,get('--task'),get('--output'),get('--artifacts'));
    process.stdout.write(JSON.stringify({status:result.status,taskId:result.taskId})+'\\n');
  } catch(error) { process.stderr.write(String(error)+'\\n'); process.exitCode=1; }
}
`,
    );
    if (scenario === 'scoped') {
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      mkdirSync(join(root, 'packages/leaf/src'), { recursive: true });
      writeFileSync(
        join(root, 'packages/leaf/package.json'),
        JSON.stringify({ name: '@fixture/leaf', scripts: { build: 'build-leaf' } }),
      );
      writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 1;\n');
    }
    const base = commit();
    if (scenario === 'scoped') {
      writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 2;\n');
      commit();
    } else if (scenario === 'docs') {
      mkdirSync(join(root, 'docs'), { recursive: true });
      writeFileSync(join(root, 'docs/guide.md'), '# Guide\n');
      commit();
    }

    // When: execute the actual CLI, not a hand-authored passing receipt.
    const execution = spawnSync(
      process.execPath,
      [join(root, 'tooling/ci/verify-local.mjs'), '--base-ref', base, '--concurrency', '2'],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env:
          scenario === 'docs'
            ? {
                ...process.env,
                GITHUB_ACTIONS: 'true',
                GITHUB_RUN_ID: '443',
                GITHUB_RUN_ATTEMPT: '2',
                FLUO_CI_ATTEMPT: '443:2',
              }
            : process.env,
      },
    );

    // Then
    const result = JSON.parse(execution.stdout);
    assert.equal(execution.status, 0, execution.stderr || JSON.parse(readFileSync(result.path)).reason);
    const bytes = readFileSync(result.path);
    const receipt = JSON.parse(bytes);
    const identity = collectIdentity(root, base);
    const plan = buildVerificationPlan({
      changedFiles: identity.changedFiles,
      identity,
      root,
      manifest: readVerificationManifest(join(root, 'tooling/ci/local-verification-manifest.json')),
    });
    assert.equal(receiptMatchesPlan(receipt, identity, plan), true);
    assert.equal(plan.mode, scenario);
    assert.equal(receipt.taskResults.length, plan.tasks.length);
    assert.equal(
      validateReceiptEvidence(receipt, {
        worktree: root,
        receiptPath: result.path.slice(root.length + 1),
        receiptSha256: digest(bytes),
      }).valid,
      true,
    );

    // Exercise the production aggregate CLI and its plan-aware workflow admission.
    const evidenceFile = receipt.logs.find((file) => file.path.endsWith(`/results/${plan.tasks[0].id}.json`));
    const output = dirname(join(root, evidenceFile.path));
    const artifacts = join(dirname(output), 'artifacts');
    const planFile = join(dirname(output), 'plan.json');
    const jobs = {
      plan: { result: 'success' },
      host: { result: 'success' },
      build: { result: scenario === 'docs' ? 'skipped' : 'success' },
      compatibility: { result: scenario === 'docs' ? 'skipped' : 'success' },
      verification: { result: 'success' },
    };
    const aggregate = () =>
      spawnSync(
        process.execPath,
        [
          new URL('./verification-runner.mjs', import.meta.url).pathname,
          '--plan',
          planFile,
          '--aggregate',
          '--output',
          output,
          '--artifacts',
          artifacts,
        ],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, VERIFICATION_RESULTS: JSON.stringify(jobs) },
        },
      );
    const admitted = aggregate();
    assert.equal(admitted.status, 0, admitted.stderr);
    const resultPath = join(root, evidenceFile.path);
    const resultBytes = readFileSync(resultPath);
    for (const status of ['skipped', 'failed', 'cancelled']) {
      writeFileSync(resultPath, JSON.stringify({ ...receipt.taskResults[0], status }));
      assert.notEqual(aggregate().status, 0);
    }
    rmSync(resultPath);
    assert.notEqual(aggregate().status, 0);
    writeFileSync(resultPath, resultBytes);
    const logPath = join(output, receipt.taskResults[0].logs[0].path);
    const logBytes = readFileSync(logPath);
    writeFileSync(logPath, 'tampered log');
    assert.notEqual(aggregate().status, 0);
    writeFileSync(logPath, logBytes);
    if (scenario === 'docs') {
      assert.equal(receipt.attempt, '443:2');
      assert.deepEqual(receipt.artifacts, []);
      const download = join(root, '.omo/download');
      const publish = (result) => {
        const id = result.taskId ?? 'host-checks';
        return produceWorkflowResult(
          download,
          { task: id, attempt: receipt.attempt, planDigest: plan.semanticDigest },
          (directory) => {
            for (const path of [
              `${id}.json`,
              ...result.logs.map((item) => item.path),
              ...result.reports.map((item) => item.path),
            ]) {
              cpSync(join(output, path), join(directory, path));
            }
            return directory;
          },
        );
      };
      const [first, host] = [...receipt.taskResults, receipt.hostChecks].map(publish);
      const outputs = {
        tasks: JSON.stringify(plan.tasks.map((task) => task.id)),
        compatibility: '[]',
        'has-build': 'false',
        'source-sha': identity.headSha,
        'image-cache-key': `fluo-linux-arm64-${plan.environment.imageKey.slice(7)}`,
        'node-version': plan.environment.lock.node.primary.version,
      };
      const event = join(root, '.omo/event.json');
      const pull = { head: { sha: identity.headSha }, base: { sha: base } };
      writeFileSync(event, JSON.stringify({ pull_request: pull }));
      const verify = (attempt, planOutputs = outputs) =>
        spawnSync(
          process.execPath,
          [
            new URL('./verification-runner.mjs', import.meta.url).pathname,
            '--plan',
            planFile,
            '--aggregate',
            '--output',
            download,
            '--artifacts',
            artifacts,
          ],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 30_000,
            env: {
              ...process.env,
              VERIFICATION_RESULTS: JSON.stringify({ ...jobs, plan: { result: 'success', outputs: planOutputs } }),
              GITHUB_EVENT_PATH: event,
              GITHUB_EVENT_NAME: 'pull_request',
              GITHUB_ACTIONS: 'true',
              GITHUB_RUN_ID: '443',
              GITHUB_RUN_ATTEMPT: attempt,
            },
          },
        );
      const complete = verify('2');
      assert.equal(complete.status, 0, complete.stderr);
      for (const [directory, file] of [
        [first, 'static.json'],
        [host, 'host-checks.json'],
      ]) {
        const path = join(directory, file);
        const stamp = join(directory, 'producer.json');
        const original = readFileSync(path);
        const seal = readFileSync(stamp);
        const updated = JSON.parse(seal);
        const bytes = JSON.stringify({ ...JSON.parse(original), reason: 'retained worker failure' });
        updated.files.find(([name]) => name === file)[1] = digest(bytes);
        writeFileSync(path, bytes);
        writeFileSync(stamp, JSON.stringify(updated));
        assert.match(verify('2').stderr, /workflow task ownership/u);
        writeFileSync(path, original);
        writeFileSync(stamp, JSON.stringify({ ...JSON.parse(seal), status: 'failed', reason: 'publication failed' }));
        assert.match(verify('2').stderr, /workflow task ownership/u);
        writeFileSync(stamp, seal);
      }
      assert.equal(verify('2').status, 0);
      assert.match(verify('3').stderr, /attempt mismatch/u);
      assert.match(verify('4').stderr, /attempt mismatch/u);
      assert.match(verify('2', null).stderr, /plan outputs mismatch/u);
      for (const key of Object.keys(outputs))
        assert.match(verify('2', { ...outputs, [key]: 'changed' }).stderr, /plan outputs mismatch/u);
      writeFileSync(event, JSON.stringify({ pull_request: { ...pull, labels: [{ name: 'ci:full-verify' }] } }));
      assert.match(verify('2').stderr, /selection changed/u);
      writeFileSync(event, JSON.stringify({ pull_request: pull }));
      const duplicate = publish(receipt.taskResults[0]);
      assert.match(verify('2').stderr, /unexpected workflow task artifacts/u);
      rmSync(duplicate, { recursive: true });
      const producer = JSON.parse(readFileSync(join(first, 'producer.json')));
      const other = JSON.parse(readFileSync(join(host, 'producer.json')));
      const collision = host.replace(other.id, producer.id);
      renameSync(host, collision);
      writeFileSync(join(collision, 'producer.json'), JSON.stringify({ ...other, id: producer.id }));
      assert.match(verify('2').stderr, /unexpected workflow task artifacts/u);
      rmSync(collision, { recursive: true });
      assert.match(verify('2').stderr, /unexpected workflow task artifacts/u);
      publish(receipt.hostChecks);
      writeFileSync(join(first, 'extra.json'), '{}');
      assert.match(verify('2').stderr, /unexpected workflow task artifacts/u);
      rmSync(join(first, 'extra.json'));
      assert.equal(verify('2').status, 0);
      mkdirSync(join(download, 'ci-result-stale'));
      assert.match(verify('2').stderr, /unexpected workflow task artifacts/u);
      rmSync(logPath);
      assert.notEqual(aggregate().status, 0);
      writeFileSync(logPath, logBytes);

      // A worker can change its files after aggregation but before publication.
      for (const [file, contents] of [
        ['results/host-checks.json', JSON.stringify(receipt.hostChecks)],
        ['results/static.json', resultBytes.toString()],
        ['results/host-checks.json', '{'],
        ['results/failure-late.json', JSON.stringify({ status: 'failed' })],
        ['artifacts/build.tar', 'unowned'],
      ]) {
        const late = spawnSync(
          process.execPath,
          ['tooling/ci/verify-local.mjs', '--base-ref', base, '--concurrency', '2'],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 30_000,
            env: { ...process.env, FLUO_FIXTURE_LATE: JSON.stringify([file, contents]) },
          },
        );

        assert.equal(late.status, 1, `${file}: ${late.stderr || late.stdout}`);
        const publication = JSON.parse(late.stdout);
        assert.equal(publication.status, 'failed');
        const failed = JSON.parse(readFileSync(publication.path));
        assert.equal(failed.status, 'failed');
        assert.equal(failed.stages.find((stage) => stage.id === 'aggregate').status, 'passed');
        assert.equal(failed.stages.find((stage) => stage.id === 'finalization').status, 'failed');
      }

      const nested = spawnSync(process.execPath, ['verify-local.mjs', '--base-ref', base, '--concurrency', '2'], {
        cwd: join(root, 'tooling/ci'),
        encoding: 'utf8',
        timeout: 30_000,
      });
      const nestedReceipt = JSON.parse(readFileSync(JSON.parse(nested.stdout).path, 'utf8'));
      assert.equal(nested.status, 0, nestedReceipt.reason ?? nested.stderr);
      assert.equal(receiptMatchesPlan(nestedReceipt, identity, plan), true);
      assert.equal(nestedReceipt.laneReview, undefined);

      const acceptance = join(root, '.omo/accepted.json');
      const laneReview = {
        headSha: identity.headSha,
        baseSha: base,
        work_sha256: digest('work'),
        reviews_sha256: digest('reviews'),
        reviewAcceptedAt: '2026-01-01T00:00:00.000Z',
      };
      const launch = (review, env = process.env, ...options) => {
        writeFileSync(acceptance, JSON.stringify(review));
        return spawnSync(
          process.execPath,
          [
            'tooling/ci/verify-local.mjs',
            '--base-ref',
            base,
            '--concurrency',
            '2',
            '--lane-review',
            acceptance,
            ...options,
          ],
          { cwd: root, env, encoding: 'utf8', timeout: 30_000 },
        );
      };
      for (const patch of [
        { reviews_sha256: undefined },
        { work_sha256: '' },
        { headSha: base },
        { baseSha: identity.headSha },
        { reviewAcceptedAt: '9999-01-01T00:00:00.000Z' },
      ]) {
        const rejected = launch({ ...laneReview, ...patch });
        assert.equal(rejected.status, 1);
        assert.match(rejected.stderr, /invalid lane review/);
      }
      const runs = join(root, '.omo/verification/ci-parity/runner');
      const beforePlan = readdirSync(runs);
      assert.equal(launch(laneReview, process.env, '--plan').status, 0);
      assert.deepEqual(readdirSync(runs), beforePlan);
      const issued = launch(laneReview);
      assert.equal(issued.status, 0, issued.stdout + issued.stderr);
      const firstPath = JSON.parse(issued.stdout).path;
      const firstBytes = readFileSync(firstPath);
      const bound = JSON.parse(firstBytes);
      const original = bound.logs.find((file) => file.path.endsWith('/results/host-launch.json'));
      assert.deepEqual(JSON.parse(readFileSync(join(root, original.path))).laneReview, laneReview);
      assert.deepEqual(bound.laneReview, laneReview);
      assert.equal(receiptMatchesPlan(bound, identity, plan), true);
      const duplicateLaunch = launch(laneReview);
      assert.equal(duplicateLaunch.status, 1);
      assert.match(duplicateLaunch.stderr, /EEXIST/);
      const beforeDirty = readdirSync(dirname(firstPath));
      const dirty = join(root, 'untracked.txt');
      writeFileSync(dirty, 'uncommitted');
      const duplicateDirty = launch(laneReview);
      assert.equal(duplicateDirty.status, 1);
      assert.deepEqual(readdirSync(dirname(firstPath)), beforeDirty);
      assert.match(duplicateDirty.stderr, /EEXIST/);
      const fresh = { ...laneReview, work_sha256: digest('preparation failure') };
      const beforeFailure = readdirSync(runs);
      assert.equal(launch(fresh, process.env, '--plan').status, 1);
      assert.deepEqual(readdirSync(runs), beforeFailure);
      assert.match(launch(fresh).stderr, /clean source identity/);
      const added = readdirSync(runs).filter((entry) => !beforeFailure.includes(entry));
      assert.equal(added.length, 1);
      const failures = readdirSync(join(runs, added[0]));
      assert.equal(failures.length, 1);
      assert.equal(JSON.parse(readFileSync(join(runs, added[0], failures[0]))).stage, 'preparation');
      rmSync(dirty);
      assert.match(launch(fresh).stderr, /EEXIST/);
      assert.deepEqual(readdirSync(join(runs, added[0])), failures);
      const refused = launch(
        { ...laneReview, work_sha256: digest('second') },
        { ...process.env, FLUO_FIXTURE_FAIL_TASK: 'static' },
      );
      assert.equal(refused.status, 1);
      const failedPath = JSON.parse(refused.stdout).path;
      const failedBytes = readFileSync(failedPath);
      assert.equal(JSON.parse(failedBytes).status, 'failed');
      assert.notEqual(failedPath, firstPath);
      const next = launch({ ...laneReview, work_sha256: digest('third') });
      assert.equal(next.status, 0, next.stderr);
      assert.notEqual(JSON.parse(next.stdout).path, firstPath);
      assert.deepEqual(readFileSync(firstPath), firstBytes);
      assert.deepEqual(readFileSync(failedPath), failedBytes);
      assert.deepEqual(JSON.parse(readFileSync(JSON.parse(nested.stdout).path)), nestedReceipt);
      bound.hostChecks.laneReview.work_sha256 = bound.laneReview.work_sha256 = digest('new attempt');
      assert.equal(receiptMatchesPlan(bound, identity, plan), false);
    } else {
      const artifactPath = join(root, receipt.artifacts[0].path);
      const artifactBytes = readFileSync(artifactPath);
      rmSync(artifactPath);
      assert.notEqual(aggregate().status, 0);
      writeFileSync(artifactPath, artifactBytes);
    }

    if (scenario === 'scoped') {
      const eventPath = join(root, '.omo/full-event.json');
      writeFileSync(eventPath, JSON.stringify({ pull_request: { labels: [{ name: 'ci:full-verify' }] } }));
      for (const request of [
        { argv: ['--full'], env: {} },
        { argv: [], env: { CI_FORCE_FULL_VERIFY: '1' } },
        { argv: [], env: { GITHUB_EVENT_PATH: eventPath } },
      ]) {
        const forced = spawnSync(
          process.execPath,
          [join(root, 'tooling/ci/verify-local.mjs'), '--plan', '--base-ref', base, ...request.argv],
          { cwd: root, encoding: 'utf8', env: { ...process.env, ...request.env } },
        );
        assert.equal(forced.status, 0, forced.stderr);
        const fullPlan = JSON.parse(forced.stdout);
        assert.equal(fullPlan.mode, 'full');
        assert.equal(fullPlan.forceFull, true);
        assert.equal(fullPlan.tasks.length, 25);
        const executed = spawnSync(
          process.execPath,
          [join(root, 'tooling/ci/verify-local.mjs'), '--base-ref', base, '--concurrency', '2', ...request.argv],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 30_000,
            env: { ...process.env, ...request.env },
          },
        );
        assert.equal(executed.status, 0, executed.stdout + executed.stderr);
        const fullReceipt = JSON.parse(readFileSync(JSON.parse(executed.stdout).path, 'utf8'));
        assert.equal(fullReceipt.forceFull, true);
        assert.equal(fullReceipt.planDigest, fullPlan.semanticDigest);
        assert.equal(fullReceipt.taskResults.length, 25);
      }
    }

    const failed = spawnSync(
      process.execPath,
      [join(root, 'tooling/ci/verify-local.mjs'), '--base-ref', base, '--concurrency', '2'],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, FLUO_FIXTURE_FAIL_TASK: scenario === 'docs' ? 'static' : 'build' },
      },
    );
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    const failure = JSON.parse(readFileSync(JSON.parse(failed.stdout).path, 'utf8'));
    assert.equal(failure.status, 'failed');
    assert.equal(failure.taskResults.length, 0);
    assert.match(failure.reason, /(?:build|static): runner exited 1: Error: fixture task failure/u);
  });

test('the local CLI rejects invalid concurrency before writing any receipt', (t) => {
  const { root, commit } = fixture(t);
  const base = commit();
  const execution = spawnSync(
    process.execPath,
    [join(root, 'tooling/ci/verify-local.mjs'), '--base-ref', base, '--concurrency', '0'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.notEqual(execution.status, 0);
  assert.match(execution.stderr, /verification concurrency must be a positive integer/u);
});

test('rejects unknown verifier options', () => {
  const result = spawnSync(process.execPath, [script.pathname, '--unknown'], {
    cwd: new URL('../..', import.meta.url),
    encoding: 'utf8',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown option/u);
});
