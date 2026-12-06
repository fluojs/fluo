import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./toolchain-preflight.mjs', import.meta.url));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'toolchain-preflight-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'isolated');
  const bin = join(root, 'bin');
  mkdirSync(cwd);
  mkdirSync(bin);
  const script = (tool, body) => writeFileSync(join(bin, tool),
    `#!/bin/sh\n[ "$#" = 1 ] && [ "$1" = --version ] || exit 64\n${body}\n`, { mode: 0o755 });
  const probe = (directory) => spawnSync(process.execPath, [cli, '--node-version', process.versions.node],
    { cwd: directory, env: { ...process.env, PATH: bin }, encoding: 'utf8' });
  return { root, cwd, bin, script, probe };
}

test('probe runs pnpm in the selected cwd even after a successful workspace probe', (t) => {
  const { root, cwd, bin, script, probe } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  script('pnpm', 'case "$PWD" in */isolated) echo 9.0.0;; *) echo 10.4.1;; esac');

  assert.equal(probe(root).status, 0);
  const mismatch = probe(cwd);
  assert.equal(mismatch.status, 1);
  const report = JSON.parse(mismatch.stdout);
  assert.equal(report.kind, 'input-preparation');
  assert.equal(report.fix_back_eligible, false);
  assert.equal(report.cwd, cwd);
  assert.equal(report.PATH, bin);
  assert.equal(report.tools.pnpm.executable, join(bin, 'pnpm'));
  assert.equal(report.tools.pnpm.expected, '10.4.1');
  assert.equal(report.tools.pnpm.observed, '9.0.0');

  script('pnpm', 'echo 10.4.1');
  assert.equal(probe(cwd).status, 0);
});

for (const [scenario, body] of [
  ['missing', null], ['mismatched', 'echo v18.0.0'], ['incomplete', 'exit 0'],
  ['ambiguous', 'echo noise; echo v"$EXPECTED"'], ['failed', `echo v${process.versions.node}; exit 7`],
]) {
  test(`probe rejects ${scenario} child node instead of using the parent runtime`, (t) => {
    const { cwd, script, probe } = fixture(t);
    script('pnpm', 'echo 10.4.1');
    if (body !== null) { script('node', body); }

    const result = probe(cwd);

    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.kind, 'input-preparation');
    assert.equal(report.fix_back_eligible, false);
    assert.equal(report.tools.node.expected, process.versions.node);
  });
}
