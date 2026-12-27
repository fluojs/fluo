import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runBrowserOwnedCommand } from '../../../../../tooling/ci/browser-preparation.mjs';
import { claimEvidenceRoot, createCommandEvidence } from '../../../../../tooling/ci/command-evidence.mjs';
import { superviseManaged } from '../managed-execution.mjs';
import { digest } from './contract.mjs';
import { load } from './evidence.mjs';
import { checkoutIdentity } from './ownership.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const [id, path, mode] = process.argv.slice(2);
const dir = dirname(path);
const bytes = readFileSync(path);
const input = { path, bytes: bytes.length, sha256: hash(bytes) };
const start = load(dir, input);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 5000 }).trim();
const birth = process.platform === 'linux'
  ? readFileSync('/proc/self/stat', 'utf8').split(' ')[21]
  : execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).trim();
const transport = process.platform === 'linux' ? 'managed' : 'native';
const identity = { id, inputDigest: input.sha256, pid: process.pid, birth, agent: start.agent, model: start.model,
  checkout: process.cwd(), cwdIdentity: checkoutIdentity('.'), transport };
const waiting = once(process, 'message');
process.send(identity);
const [release] = await waiting;
if (release.id !== id || release.sha256 !== input.sha256 || start.id !== id) { throw new TypeError('Unexpected release'); }
if (release.sealed) { process.exit(0); }
if (start.checkout !== process.cwd() || start.checkoutIdentity !== checkoutIdentity('.')
  || git('rev-parse', 'HEAD') !== start.head) { throw new TypeError('Unexpected checkout'); }
if (mode === 'hold') { await once(process, 'message'); }
const argv = ['signal', 'cancel'].includes(mode) ? [process.execPath, 'check.mjs']
  : [process.execPath, '--test', '--test-reporter=tap', 'check.mjs'];
async function check(index) {
  const operation = start.operations[index];
  const ids = start.action === 'verify-local' ? [start.action] : ['answer', 'repeat'];
  if (operation.command !== digest(argv) || !ids.includes(operation.id)) {
    throw new TypeError('Unbound fixture check');
  }
  const label = `check-${index}`;
  if (process.platform === 'linux') {
    return superviseManaged(dir, label, argv, process.cwd()).exit_code;
  }
  const command = { executable: argv[0], args: argv.slice(1) };
  if (mode === 'cancel') {
    const controller = new AbortController();
    let group;
    const outcome = await runBrowserOwnedCommand(command, { cwd: process.cwd(), env: process.env }, {
      signal: controller.signal, evidence: { root: native, label, emit: () => {} },
      onChild(child) {
        group = child.pid;
        child.stdout.once('data', () => controller.abort());
      },
    });
    assert.equal(outcome.status, 'cancelled');
    assert.throws(() => process.kill(-group, 0), { code: 'ESRCH' });
    return outcome.exitCode;
  }
  const capture = createCommandEvidence(native, label, command, { cwd: process.cwd() }, () => {});
  const child = spawn(command.executable, command.args, { timeout: 10000 });
  capture.attach(child);
  const [exitCode, signal] = await once(child, 'close');
  capture.finish({ exitCode, signal, closed: true });
  return exitCode;
}

const native = process.platform === 'darwin' ? claimEvidenceRoot(join(dir, 'native')) : undefined;
if (mode === 'dirty') {
  writeFileSync('answer', 'staged');
  git('add', 'answer');
  writeFileSync('answer', 'unstaged');
  writeFileSync('new', 'preserve');
} else if (mode !== 'stop') {
  const implement = start.action === 'implement';
  let passed = true;
  for (let i = 0; i < start.operations.length; i++) {
    const exit = await check(i);
    if (exit === null || mode === 'cancel') { passed = false; break; }
    if (implement && i === 0) {
      if (exit !== 1) { passed = false; break; }
      writeFileSync('answer', '42');
    } else if (exit !== 0) { passed = false; }
  }
  if (implement && passed) {
    git('add', 'answer');
    git('commit', '-qm', 'feat: answer');
  }
}
process.disconnect();
