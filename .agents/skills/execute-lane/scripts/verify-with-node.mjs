import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { nodeSuiteFiles } from './focused-companions.mjs';
import { git } from './git-source.mjs';
import { externalLog, verify, verifyNodeCoverage } from './verify-node-evidence.mjs';

async function run(work, path) {
  const root = realpathSync('.');
  if (!/^[a-f0-9]{64}$/u.test(work)) { throw new TypeError('Expected work_sha256'); }
  const log = externalLog(root, path, true);
  const head = git(root, 'rev-parse', 'HEAD');
  const assertClean = () => {
    if (git(root, 'rev-parse', '--show-toplevel', 'HEAD') !== `${root}\n${head}`
      || git(root, 'status', '--porcelain', '--untracked-files=all')) {
      throw new TypeError('Expected the same clean HEAD');
    }
  };
  assertClean();
  const { observeCommand } = await import('../../../../tooling/ci/verification-observer.mjs');
  const binding = { headSha: head, attempt: work, taskId: 'verify', index: 0, commandStartedAt: new Date().toISOString() };
  const suites = [{ runner: 'node', scope: 'root', files: nodeSuiteFiles(root, head) }];
  const fd = openSync(log, 'wx', 0o600);
  try {
    const { result, observations } = observeCommand({ root, binding, suites }, verify, observer =>
      spawnSync(verify.executable, verify.argv, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024,
        env: { ...process.env, ...observer, NODE_TEST_CONTEXT: undefined } }));
    const nodes = observations.filter(item => item.runner === 'node');
    const bytes = JSON.stringify({ node: nodes.length === 1 ? nodes[0] : null,
      output: `${result.stdout}\n${result.stderr}`, exitCode: result.status, signal: result.signal });
    writeFileSync(fd, bytes);
    if (result.error || result.status !== 0 || result.signal) {
      throw new Error(`pnpm verify failed: ${result.error?.message ?? result.signal ?? result.status}; see ${log}`);
    }
    assertClean();
    if (readFileSync(externalLog(root, log), 'utf8') !== bytes) {
      throw new TypeError('The captured verify log changed during execution');
    }
    if (!verifyNodeCoverage(bytes, root, { head, work, log })) throw new TypeError('Missing pnpm verify Node evidence');
    return { command: 'pnpm verify', exitCode: 0, signal: null, log,
      sha256: createHash('sha256').update(bytes).digest('hex'), work_sha256: work };
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) { throw new TypeError('Expected work_sha256 and log path'); }
    process.stdout.write(`${JSON.stringify(await run(process.argv[2], process.argv[3]))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
