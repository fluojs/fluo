import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildVerificationPlan, digest, receiptMatchesPlan, validateReceiptEvidence } from '../local-verification.mjs';
import { aggregateResults } from '../verification-runner.mjs';
import { commandSource } from '../verification-origin.mjs';
import { materializeReceipt } from './receipt.mjs';
import { bindFixtureLogs } from './execution.mjs';

// Synthetic transport only. Refresh all references through the receipt so
// negative cases exercise semantic validation rather than a stale outer hash.
export function evidence(t, { profile = 'pr', changedFiles = [], attempt = randomUUID() } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'verification-cross-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const identity = {
    root,
    baseRef: 'a'.repeat(40),
    baseSha: 'a'.repeat(40),
    mergeBase: 'a'.repeat(40),
    clean: true,
    changedFilesDigest: digest(changedFiles.join('\n')),
    diffDigest: digest(''),
    headSha: 'b'.repeat(40),
    treeSha: 'c'.repeat(40),
    worktreeStatusDigest: digest(''),
  };
  const plan = buildVerificationPlan({ changedFiles, identity, profile });
  plan.attempt = attempt;
  const receipt = materializeReceipt(plan);
  const directory = join(root, '.omo/verification/ci-parity/runner');
  const output = join(directory, 'results');
  const read = (path) => JSON.parse(readFileSync(join(output, path)));
  const task = (id) => receipt.taskResults.find((row) => row.taskId === id);
  const rewrite = (result, path, bytes) => {
    writeFileSync(join(output, path), bytes);
    const hash = digest(bytes);
    receipt.logs.find((file) => file.path.endsWith(`/results/${path}`)).digest = hash;
    const file = [...result.reports, ...result.logs].find((item) => item.path === path);
    if (file) file.digest = hash;
    if (result.logs.includes(file)) bindFixtureLogs(result);
    return hash;
  };
  const events = (result, report) => {
    const records = result.observations.filter((item) => item.index === report.index);
    rewrite(result, `${result.taskId ?? 'host'}-${report.index}-events.json`, JSON.stringify(records));
  };
  const inspect = (result) => {
    rewrite(result, `${result.taskId ?? 'host-checks'}.json`, JSON.stringify(result));
    const receiptPath = '.omo/verification/receipt.json';
    const bytes = JSON.stringify(receipt);
    writeFileSync(join(root, receiptPath), bytes);
    const local = validateReceiptEvidence(receipt, { worktree: root, receiptPath, receiptSha256: digest(bytes) });
    const native = () => aggregateResults(plan, output, join(directory, 'artifacts'));
    return { local, native, matches: receiptMatchesPlan(receipt, identity, plan) };
  };
  const domain = (id, edit) => {
    const result = task(id);
    const capture = result.commands.find((item) => item.command.argv[1] === 'capture');
    const name = capture.command.argv[2];
    const prefix = `react-product/${name}`;
    const path = `${prefix}/${name}-receipt.json`;
    const product = read(path);
    const replace = (file, bytes) => {
      const hash = rewrite(result, `${prefix}/${file}`, bytes);
      const reference = product.artifacts.find((item) => item.path === file);
      reference.sha256 = hash;
      return { sha256: hash, bytes: Buffer.byteLength(bytes) };
    };
    edit({ product, replace, payload: (file) => read(`${prefix}/${file}`), result });
    rewrite(result, path, JSON.stringify(product));
    return result;
  };
  // Model a new capture explicitly. rewrite alone must not issue a new original.
  const capture = (result, index, { stdout, stderr }) => {
    const command = result.commands[index];
    command.stdoutBytes = Buffer.byteLength(stdout);
    command.stderrBytes = Buffer.byteLength(stderr);
    rewrite(result, result.logs[index].path, stdout + stderr);
    const { bytes, reference } = commandSource(result, index);
    rewrite(result, reference.path, bytes);
  };
  return { task, events, inspect, domain, rewrite, capture, receipt, output };
}
