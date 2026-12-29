// Preloaded only by the isolated runner CLI test. Replace the external
// command boundary, not the plan, result validation or producer.
import child from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

const plan = JSON.parse(readFileSync('plan.json'));
const mode = process.env.FAULT;
const image = {
  Architecture: 'arm64',
  Os: 'linux',
  Id: `sha256:${'1'.repeat(64)}`,
  Config: { Labels: { 'org.fluo.verification.image-key': plan.environment.imageKey } },
};
const exec = child.execFileSync;
child.execFileSync = (name, args, options) => {
  if (name === 'git') return exec(name, args, options);
  if (name === 'docker' && args[0] === 'image') return args[1] === 'ls' ? image.Id : JSON.stringify([image]);
  throw new Error(`unexpected executable: ${name}`);
};
const ok = (stdout) => ({ status: 0, stdout, stderr: '' });
const fail = (stderr) => ({ status: 1, stderr });
child.spawnSync = (name, args) => {
  if (name === 'git') {
    if (args[0] === 'rev-parse') return ok(args[1] === 'HEAD' ? plan.source.headSha : plan.source.treeSha);
    if (args[0] === 'ls-tree') return { status: 1 };
    if (['status', 'bundle'].includes(args[0])) return ok('');
  }
  if (name !== 'docker') throw new Error(`unexpected command: ${name} ${args}`);
  if (args[0] === 'volume') {
    if (args[1] === 'create' && mode.includes('create')) return fail('no space left');
    if (args[1] === 'rm' && mode.includes('cleanup')) return fail('daemon unavailable');
    return ok('');
  }
  if (args[0] === 'context') return ok(`unix://${import.meta.filename}`);
  if (!args.includes('--inside')) return ok('');
  const mount = (path) => args.find((arg) => arg.endsWith(`:${path}`)).slice(0, -path.length - 1);
  const output = mount('/evidence');
  if (mode.includes('launch')) {
    const path = mode.includes('partial') ? 'build.partial.json' : 'build.json';
    const progress = mode.includes('stale')
      ? { attempt: '842:1', status: 'failed', reason: 'earlier' }
      : { logs: [{ path: 'build-1.log' }] };
    writeFileSync(join(output, path), mode.includes('broken') ? '{' : JSON.stringify(progress));
    if (mode.includes('signal')) return { status: null, signal: 'SIGTERM' };
    return fail('worker exited');
  }
  const seed = '.omo/verification/ci-parity/runner';
  const result = JSON.parse(readFileSync(join(seed, 'results/build.json')));
  for (const { path } of [{ path: 'build.json' }, ...result.logs, ...result.reports]) {
    copyFileSync(join(seed, 'results', path), join(output, path));
  }
  for (const { path } of result.artifacts) copyFileSync(join(seed, 'artifacts', path), join(mount('/artifacts'), path));
  return ok('');
};
syncBuiltinESMExports();
