import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';

const label = 'io.fluo.package';
const prefix = 'fluo-pkg-';
const binding = ({ planDigest, attempt, taskId, index }) =>
  createHash('sha256')
    .update(JSON.stringify([planDigest, attempt, taskId, index]))
    .digest('hex');

export function taskNetwork(plan, taskId, localConsumerAttempt) {
  const task = plan.tasks.find((item) => item.id === taskId);
  const suite =
    localConsumerAttempt &&
    plan.executions.find((item) => {
      if (item.taskId !== taskId || item.runner !== 'vitest' || item.scope !== 'workspace') return false;
      const { executable, argv } = task.commands[item.index];
      // A single web portability test under packages/ is not the package suite.
      return (
        executable === 'pnpm' &&
        ((argv.length === 1 && argv[0] === 'test:verify') ||
          (argv[0] === 'vitest' &&
            argv[1] === 'run' &&
            argv.some((arg, i) => arg === '--project' && argv[i + 1] === 'packages'))) &&
        item.files.some((file) => file.startsWith('packages/'))
      );
    });
  if (!suite) return ['--network', 'host'];
  const name = prefix + randomUUID();
  const owner = binding({ planDigest: plan.semanticDigest, attempt: localConsumerAttempt, taskId, index: suite.index });
  return ['--network', 'bridge', '--hostname', name, '--name', name, '--label', `${label}=${owner}`];
}

export async function packageNamespace(exec) {
  // The kernel names this runner, never HOSTNAME or a caller-supplied Docker target.
  const name = os.hostname();
  if (!/^fluo-pkg-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(name)) return;
  if (!existsSync('/prepared') && !process.env.FLUO_VERIFIED_BUILD && !process.env.FLUO_TEST_OBSERVER) return;
  const observer = JSON.parse(process.env.FLUO_TEST_OBSERVER ?? 'null');
  if (
    process.env.DOCKER_HOST !== 'unix:///var/run/docker.sock' ||
    process.env.FLUO_VERIFIED_BUILD !== '/prepared' ||
    !observer?.planDigest ||
    observer.planDigest !== process.env.FLUO_VERIFIED_BUILD_PLAN ||
    !observer.vitestFiles?.workspace?.some((file) => file.startsWith('packages/'))
  ) {
    throw new TypeError('Invalid Redis package command');
  }
  const format = `{{.Id}} {{.Name}} {{.Config.Hostname}} {{.State.Running}} {{.HostConfig.NetworkMode}} {{index .Config.Labels "${label}"}}`;
  const { stdout } = await exec('namespace-owner', ['container', 'inspect', '--format', format, name]);
  const id = stdout.split(' ')[0];
  if (!/^[a-f0-9]{64}$/u.test(id) || stdout.trim() !== `${id} /${name} ${name} true bridge ${binding(observer)}`) {
    throw new TypeError('Redis package namespace ownership mismatch');
  }
  return id;
}
