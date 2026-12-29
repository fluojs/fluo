import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { browserFiles } from './browser-reports.mjs';
import { digest, readVerificationManifest } from '../local-verification.mjs';
import { hostLaunchSource } from '../verification-origin.mjs';
import {
  bindFixtureLogs,
  executionFixture,
  fixtureBuild,
  fixtureInterval,
  fixtureLog,
  fixtureTap,
} from './execution.mjs';

export function verificationInputs(root) {
  const manifest = readVerificationManifest();
  const inputs = [
    ...manifest.tasks.flatMap((task) =>
      task.commands.flatMap((command) => command.argv.filter((arg) => arg.includes('.test.'))),
    ),
    ...manifest.testOwners.next,
    'packages/leaf/src/index.test.ts',
    'packages/leaf/src/other.test.ts',
    'packages/studio/tests/viewer.spec.ts',
    'integration-apps/react-vite-ssr/src/app.test.ts',
    ...Object.entries(browserFiles)
      .filter(([id]) => id.endsWith('-browser') && id !== 'soak-browser')
      .flatMap(([, files]) => files.map((file) => `integration-apps/react-vite-ssr/tests/${file}`)),
    'tooling/ci/first.test.ts',
    'tooling/ci/second.test.ts',
    'tooling/ci/prepared-build.test.mjs',
    '.agents/skills/execute-lane/scripts/guard.test.mjs',
    'packages/cli/src/new/templates/react-vite-ssr/src/app.test.ts.ejs',
    ...[...browserFiles['packed-dev'], ...browserFiles['packed-deployment']].map(
      (file) => `packages/cli/src/new/templates/react-vite-ssr/tests/${file}.ejs`,
    ),
  ];
  for (const file of new Set(inputs)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '');
  }
}

function testEnvironment(lock, runtime) {
  return {
    selected:
      runtime === 'runtimeFloor'
        ? { node: `v${lock.node.floor.version}` }
        : { node: `v${lock.node[runtime].version}`, pnpm: lock.pnpm.version, npm: '11.19.0' },
    os: 'linux',
    arch: 'arm64',
    node: Object.fromEntries(Object.entries(lock.node).map(([name, value]) => [name, value.version])),
    bun: Object.fromEntries(Object.entries(lock.bun).map(([name, value]) => [name, value.version])),
    pnpm: lock.pnpm.version,
    browser: { channel: lock.browser.channel, version: lock.browser.version, launched: true },
    docker: { reachable: true, version: '28.3.3', cliVersion: lock.docker.version },
    redis: { ping: 'PONG', image: lock.redis.image },
    watch: { linuxVolume: true, event: 'rename' },
  };
}

export function receiptFor(plan, output, ok = true) {
  const planDigest = plan.semanticDigest;
  const current = { ...plan, attempt: plan.attempt ?? 'receipt-run' };
  const hostChecks = {
    ...executionFixture(current, 'host', undefined, output),
    ...(plan.laneReview && { laneReview: plan.laneReview }),
    status: ok ? 'passed' : 'failed',
    planDigest,
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    commands: plan.hostChecks.map((command, index) => ({
      command,
      ...fixtureInterval(plan, index),
      exitCode: ok ? 0 : 1,
      signal: null,
      spawnError: null,
    })),
    logs: plan.hostChecks.map((_, index) => ({
      path: `host-check-${index}.log`,
      digest: digest(fixtureLog(current, 'host', { index, text: 'log' })),
    })),
  };
  current.launchDigest = hostLaunchSource(hostChecks).reference.digest;
  const build = fixtureBuild(current, 'archive');
  const taskResults = plan.tasks.map((task) => ({
    ...(task.id === 'build' ? { buildMetadata: build.buildMetadata } : {}),
    ...executionFixture(current, task.id, task.inputs.length ? digest(build.bytes) : undefined, output),
    version: 2,
    status: ok ? 'passed' : 'failed',
    taskId: task.id,
    imageKey: plan.environment.imageKey,
    imageId: `sha256:${'1'.repeat(64)}`,
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    planDigest,
    environment: testEnvironment(plan.environment.lock, task.runtime),
    logs: task.commands.map(({ argv }, index) => ({
      commandIndex: index,
      path: `${task.id}-${index}.log`,
      digest: digest(
        fixtureLog(current, task.id, {
          index,
          output,
          text: argv.includes('--test-reporter=tap') ? fixtureTap : 'log',
        }),
      ),
    })),
    artifacts: task.outputs.map((path) => {
      const bytes = path === 'build.json' ? build.bytes : 'archive';
      return { path, digest: digest(bytes), size: Buffer.byteLength(bytes) };
    }),
    commands: task.commands.map((command, index) => ({
      command,
      ...fixtureInterval(task, index),
      exitCode: ok ? 0 : 1,
      signal: null,
      spawnError: null,
      identityBefore: { headSha: plan.source.headSha, treeSha: plan.source.treeSha, statusDigest: digest('') },
      identityAfter: { headSha: plan.source.headSha, treeSha: plan.source.treeSha, statusDigest: digest('') },
    })),
  }));
  for (const result of [...taskResults, hostChecks]) {
    if (output)
      for (const [index, log] of result.logs.entries()) {
        const text = result.commands[index].command.argv.includes('--test-reporter=tap') ? fixtureTap : 'log';
        writeFileSync(join(output, log.path), fixtureLog(current, result.taskId ?? 'host', { index, output, text }));
      }
    bindFixtureLogs(result, output);
  }
  return {
    version: 2,
    status: ok ? 'passed' : 'failed',
    profile: plan.profile,
    identity: plan.identity,
    ...(plan.laneReview && { laneReview: plan.laneReview }),
    attempt: current.attempt,
    forceFull: plan.forceFull,
    stages: ['host', 'environment', ...plan.tasks.map((task) => task.id), 'aggregate'].map((id) => ({
      id,
      status: ok ? 'passed' : 'failed',
    })),
    source: plan.source,
    environment: { imageKey: plan.environment.imageKey, lock: plan.environment.lock },
    imageIdentity: { key: plan.environment.imageKey, id: `sha256:${'1'.repeat(64)}` },
    environmentLockDigest: plan.environment.lockDigest,
    manifestDigest: plan.manifestDigest,
    planDigest,
    hostChecks,
    taskResults,
    capabilityTasks: plan.capabilityTasks,
    logs: taskResults
      .flatMap((result) => [
        ...[...result.logs, ...result.reports].map((log) => ({
          path: `.omo/verification/ci-parity/runner/results/${log.path}`,
          digest: log.digest,
        })),
        {
          path: `.omo/verification/ci-parity/runner/results/${result.taskId}.json`,
          digest: digest(`${JSON.stringify(result)}\n`),
        },
      ])
      .concat([
        ...[...hostChecks.logs, ...hostChecks.reports].map((log) => ({
          path: `.omo/verification/ci-parity/runner/results/${log.path}`,
          digest: log.digest,
        })),
        {
          path: '.omo/verification/ci-parity/runner/results/host-checks.json',
          digest: digest(`${JSON.stringify(hostChecks)}\n`),
        },
      ]),
    artifacts: taskResults.flatMap((result) =>
      result.artifacts.map((file) => ({
        path: `.omo/verification/ci-parity/runner/artifacts/${file.path}`,
        digest: file.digest,
      })),
    ),
    startedAt: hostChecks.startedAt,
    completedAt: plan.hostTime ? new Date(Date.parse(plan.hostTime) + 1000).toISOString() : '2026-09-14T00:00:01.000Z',
  };
}

export function materializeReceipt(plan, ok = true) {
  const { root } = plan.identity;
  const output = join(root, '.omo/verification/ci-parity/runner/results');
  const receipt = receiptFor(plan, output, ok);
  const build = receipt.taskResults.find((result) => result.taskId === 'build');
  for (const file of receipt.logs) {
    const result =
      receipt.taskResults.find((item) => file.path.endsWith(`/results/${item.taskId}.json`)) ??
      (file.path.endsWith('/results/host-checks.json') ? receipt.hostChecks : undefined);
    mkdirSync(join(root, file.path, '..'), { recursive: true });
    if (result) writeFileSync(join(root, file.path), `${JSON.stringify(result)}\n`);
  }
  for (const file of receipt.artifacts) {
    mkdirSync(join(root, file.path, '..'), { recursive: true });
    writeFileSync(
      join(root, file.path),
      file.path.endsWith('/build.json') ? `${JSON.stringify(build.buildMetadata)}\n` : 'archive',
    );
  }
  return receipt;
}
