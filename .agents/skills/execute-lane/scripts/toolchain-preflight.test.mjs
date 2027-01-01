import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    { cwd: directory, env: { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'false' }, encoding: 'utf8' });
  return { root, cwd, bin, script, probe };
}

test('focused release probe: worker must run npm --version in its own cwd and PATH', t => {
  const { cwd, bin, script } = fixture(t);
  script('node', `echo v${process.versions.node}`);
  script('pnpm', 'echo 12.31.1');
  const probe = () => spawnSync(process.execPath, [cli, '--focused', '--release'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'false' },
  });

  const missing = probe();

  assert.equal(missing.status, 1);
  assert.match(JSON.parse(missing.stdout).reason, /npm: not executable on child PATH/u);
  script('npm', 'case "$PWD" in */isolated) echo 11.0.0;; *) exit 1;; esac');
  const ready = probe();
  assert.equal(ready.status, 0, ready.stdout);
  assert.equal(JSON.parse(ready.stdout).tools.npm.observed, '11.0.0');
});

test('focused checks accept stable pnpm 12 across minors without relaxing exact reproduction', t => {
  const { cwd, bin, script, probe } = fixture(t);
  const focused = version => spawnSync(process.execPath, [cli, '--node-version', version, '--focused'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'false' },
  });
  script('node', `echo v${process.versions.node}`);
  for (const version of ['12.0.0', '12.25.1', '12.31.1']) {
    script('pnpm', `echo ${version}`);
    assert.equal(probe(cwd).status, 1);
    const accepted = focused(process.versions.node);
    assert.equal(accepted.status, 0, accepted.stdout);
    assert.equal(JSON.parse(accepted.stdout).tools.pnpm.observed, version);
  }
  assert.equal(focused('24.99.9').status, 1);
  for (const [version, expected] of [
    ['22.18.0', 1], ['23.0.0', 1], ['24.0.0', 1], ['24.10.99', 1], ['24.11.0', 0], ['24.99.9', 0],
    ['25.0.0', 1], ['25.9.0', 1], ['26.0.0', 0], ['26.9.1', 0], ['26.9.1-rc.1', 1], ['27.0.0', 1],
  ]) {
    script('node', `echo v${version}`);
    assert.equal(focused(version).status, expected, version);
  }
  script('node', `echo v${process.versions.node}`);
  for (const version of ['9.9.9', '10.4.1', '11.0.0', '13.0.0', '12.31.0-rc.1', '12.01.2', '12.2', '12.2.1; echo noise']) {
    script('pnpm', `echo ${version}`);
    assert.equal(focused(process.versions.node).status, 1, version);
  }
});

test('strict-diagnostic: verification worker errors retain managed shim guidance', t => {
  const { cwd, bin, script } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  script('pnpm', 'echo invoked > marker; echo 12.31.0');
  const env = { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'true' };
  delete env.NODE_OPTIONS;
  // verification-run stores only the execFileSync exception message.
  assert.throws(() => execFileSync(process.execPath, [cli, '--node-version', process.versions.node], {
    cwd, env, encoding: 'utf8', stdio: 'pipe',
  }), error => {
    const report = JSON.parse(error.stdout);
    assert.equal(report.kind, 'input-preparation');
    assert.equal(report.tools.pnpm.observed, null);
    assert.equal(existsSync(join(cwd, 'marker')), false);
    assert.match(error.message, /launcher is not a direct Node script.*dev exec/);
    assert.ok(error.message.includes(report.reason));
    return true;
  });
});

test('focused managed shell shim is diagnosed without executing it', t => {
  const { cwd, bin, script } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  script('pnpm', 'echo invoked > marker; echo 12.31.0');
  const run = spawnSync(process.execPath, [cli, '--node-version', process.versions.node, '--focused'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'true' },
  });
  assert.equal(run.status, 1);
  assert.equal(existsSync(join(cwd, 'marker')), false);
  const report = JSON.parse(run.stdout);
  assert.equal(report.tools.pnpm.observed, null);
  assert.match(report.reason, /dev exec/);
});

test('probe runs pnpm in the selected cwd even after a successful workspace probe', (t) => {
  const { root, cwd, bin, script, probe } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  script('pnpm', 'case "$PWD" in */isolated) echo 9.0.0;; *) echo 12.31.0;; esac');

  assert.equal(probe(root).status, 0);
  const mismatch = probe(cwd);
  assert.equal(mismatch.status, 1);
  const report = JSON.parse(mismatch.stdout);
  assert.equal(report.kind, 'input-preparation');
  assert.equal(report.fix_back_eligible, false);
  assert.equal(report.cwd, cwd);
  assert.equal(report.PATH, bin);
  assert.equal(report.tools.pnpm.executable, join(bin, 'pnpm'));
  assert.equal(report.tools.pnpm.expected, '12.31.0');
  assert.equal(report.tools.pnpm.observed, '9.0.0');

  script('pnpm', 'echo 12.31.0');
  assert.equal(probe(cwd).status, 0);
});

test('probe preserves planned child version selection or fails closed', (t) => {
  const { cwd, bin, script } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  script('pnpm', 'if [ "$npm_config_manage_package_manager_versions" = false ]; then echo 12.31.0; else echo 9.0.0; fi');
  for (const setting of ['true', undefined, 'false']) {
    const env = { ...process.env, PATH: bin };
    if (setting === undefined) { delete env.npm_config_manage_package_manager_versions; }
    else { env.npm_config_manage_package_manager_versions = setting; }
    const expected = setting === 'false' ? '12.31.0' : '9.0.0';
    const child = spawnSync(join(bin, 'pnpm'), ['--version'], { cwd, env, encoding: 'utf8' });
    assert.equal(child.status, 0);
    assert.equal(child.stdout.trim(), expected);
    const checked = spawnSync(process.execPath, [cli, '--node-version', process.versions.node],
      { cwd, env, encoding: 'utf8' });
    assert.equal(checked.status, setting === 'false' ? 0 : 1, checked.stdout);
    const report = JSON.parse(checked.stdout);
    assert.equal(report.cwd, cwd);
    assert.equal(report.PATH, bin);
    if (setting === 'false') {
      assert.equal(report.status, 'passed');
      assert.equal(report.tools.pnpm.observed, expected);
    } else {
      assert.equal(report.kind, 'input-preparation');
      assert.equal(report.fix_back_eligible, false);
      assert.notEqual(report.status, 'passed');
    }
  }
});

test('probe preserves filesystem PATH traversal through symlink parents', (t) => {
  const { root, cwd, bin } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  const lexicalBin = join(root, 'tools', 'bin');
  const actualBin = join(root, 'releases', 'v1', 'bin');
  mkdirSync(lexicalBin, { recursive: true });
  mkdirSync(actualBin, { recursive: true });
  mkdirSync(join(root, 'releases', 'v1', 'current'));
  symlinkSync(join(root, 'releases', 'v1', 'current'), join(root, 'tools', 'current'), 'dir');
  const launcher = (directory, version) => writeFileSync(join(directory, 'pnpm'),
    `#!/bin/sh\n[ "$#" = 1 ] && [ "$1" = --version ] || exit 64\necho ${version}\n`, { mode: 0o755 });
  launcher(lexicalBin, '12.31.0');
  const env = { ...process.env, PATH: join(root, 'tools', 'current') + '/../bin:' + bin,
    npm_config_manage_package_manager_versions: 'false' };
  for (const version of ['9.0.0', '12.31.0']) {
    launcher(actualBin, version);
    const child = spawnSync('pnpm', ['--version'], { cwd, env, encoding: 'utf8' });
    assert.equal(child.status, 0);
    assert.equal(child.stdout.trim(), version);
    const checked = spawnSync(process.execPath, [cli, '--node-version', process.versions.node],
      { cwd, env, encoding: 'utf8' });
    assert.equal(checked.status, version === '12.31.0' ? 0 : 1, checked.stdout);
    const report = JSON.parse(checked.stdout);
    assert.equal(report.cwd, cwd);
    assert.equal(report.PATH, env.PATH);
    if (version === '12.31.0') {
      assert.equal(report.status, 'passed');
      assert.equal(report.tools.pnpm.observed, version);
    } else {
      assert.equal(report.kind, 'input-preparation');
      assert.equal(report.fix_back_eligible, false);
    }
  }
});

for (const [scenario, body] of [
  ['missing', null], ['mismatched', 'echo v18.0.0'], ['incomplete', 'exit 0'],
  ['ambiguous', 'echo noise; echo v"$EXPECTED"'], ['failed', `echo v${process.versions.node}; exit 7`],
]) {
  test(`probe rejects ${scenario} child node instead of using the parent runtime`, (t) => {
    const { cwd, script, probe } = fixture(t);
    script('pnpm', 'echo 12.31.0');
    if (body !== null) { script('node', body); }

    const result = probe(cwd);

    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.equal(report.kind, 'input-preparation');
    assert.equal(report.fix_back_eligible, false);
    assert.equal(report.tools.node.expected, process.versions.node);
  });
}

test('focused-runtime: caller NODE_OPTIONS prevents running a managed Node launcher', t => {
  const { cwd, bin } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'pnpm'), `#!/usr/bin/env node
require('node:fs').writeFileSync('marker', '');
console.log('12.31.0');
`, { mode: 0o755 });
  const run = spawnSync(process.execPath, [cli, '--node-version', process.versions.node, '--focused'], {
    cwd, encoding: 'utf8', env: { ...process.env, PATH: bin, NODE_OPTIONS: '--no-warnings',
      npm_config_manage_package_manager_versions: 'true' },
  });
  const report = JSON.parse(run.stdout);
  assert.equal(run.status, 1);
  assert.equal(report.kind, 'input-preparation');
  assert.equal(report.tools.pnpm.observed, null);
  assert.match(report.reason, /NODE_OPTIONS.*dev exec/);
  assert.equal(existsSync(join(cwd, 'marker')), false);
});

test('managed-interpreter: a version match alone cannot authorize a Node wrapper', t => {
  const { cwd, bin } = fixture(t);
  writeFileSync(join(bin, 'node'), `#!/bin/sh
if [ "$1" = --version ]; then echo v${process.versions.node}; exit 0; fi
echo called > marker
exit 1`, { mode: 0o755 });
  writeFileSync(join(bin, 'pnpm'), '#!/usr/bin/env node\nconsole.log("12.31.0");\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'true' };
  delete env.NODE_OPTIONS;
  const run = spawnSync(process.execPath, [cli, '--focused'], { cwd, env, encoding: 'utf8' });
  const report = JSON.parse(run.stdout);
  assert.equal(existsSync(join(cwd, 'marker')), false);
  assert.equal(run.status, 1);
  assert.equal(report.kind, 'input-preparation');
  assert.equal(report.tools.node.observed, process.version);
  assert.equal(report.tools.pnpm.observed, null);
  assert.match(report.reason, /interpreter.*dev exec/);
});

test('managed Node launcher observes the planned selection but cannot write a missing manager', (t) => {
  const { cwd, bin } = fixture(t);
  symlinkSync(process.execPath, join(bin, 'node'));
  const env = { ...process.env, PATH: bin, npm_config_manage_package_manager_versions: 'true' };
  delete env.NODE_OPTIONS;
  const check = (body) => {
    writeFileSync(join(bin, 'pnpm'), `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
    return spawnSync(process.execPath, [cli, '--node-version', process.versions.node], { cwd, env, encoding: 'utf8' });
  };
  const mismatch = check("console.log(process.env.npm_config_manage_package_manager_versions === 'true' ? '9.0.0' : '12.31.0');");
  assert.equal(mismatch.status, 1);
  assert.equal(JSON.parse(mismatch.stdout).tools.pnpm.observed, '9.0.0');

  const install = check("require('node:fs').writeFileSync('missing-manager', ''); console.log('12.31.0');");
  assert.equal(install.status, 1);
  assert.equal(JSON.parse(install.stdout).kind, 'input-preparation');
  assert.equal(existsSync(join(cwd, 'missing-manager')), false);
});
