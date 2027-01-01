import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const versions = ['24.11.0', '26.10.0'];
const binary = `${process.platform}-${process.arch}`;
const pin = '0.165.1';
const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' };
const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
console.log({ root, head, binary, driver: process.execPath, node: process.version });
for (const name of ['@babel/core', '@babel/plugin-proposal-decorators', '@babel/preset-typescript', 'typescript']) {
  const manifest = join(root, 'node_modules', name, 'package.json');
  console.log({ manifest, version: JSON.parse(readFileSync(manifest, 'utf8')).version });
}

mkdirSync(join(root, '.omo'), { recursive: true });
const scratch = mkdtempSync(join(root, '.omo/oxc-'));
const cwd = join(scratch, 'consumer');
const modules = join(cwd, 'node_modules');
const options = { cwd, env, stdio: 'inherit' };

function runtime(version) {
  const dir = `node-v${version}-${binary}`;
  const archive = `${dir}.tar.gz`;
  const url = `https://nodejs.org/dist/v${version}/`;
  const sums = execFileSync('curl', ['-fsSL', `${url}SHASUMS256.txt`], { cwd, encoding: 'utf8' });
  execFileSync('curl', ['-fsSL', `${url}${archive}`, '-o', archive], options);
  const digest = createHash('sha256')
    .update(readFileSync(join(cwd, archive)))
    .digest('hex');
  assert.ok(sums.split('\n').includes(`${digest}  ${archive}`), `Checksum mismatch: ${archive}`);
  execFileSync('tar', ['-xzf', archive, `${dir}/bin/node`], options);
  const node = join(cwd, dir, 'bin/node');
  assert.equal(execFileSync(node, ['-v'], { cwd, env, encoding: 'utf8' }).trim(), `v${version}`);
  console.log({ node, archive, digest });
  return node;
}

try {
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
  execFileSync(
    'npm',
    [
      'install',
      '--prefix',
      cwd,
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-save',
      '--package-lock=false',
      `oxc-transform@${pin}`,
      `@oxc-project/runtime@${pin}`,
    ],
    options,
  );
  for (const name of ['oxc-transform', '@oxc-project/runtime']) {
    const manifest = join(modules, name, 'package.json');
    const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
    assert.equal(version, pin);
    console.log({ manifest, version });
  }
  mkdirSync(join(modules, '@fluojs'));
  for (const name of ['core', 'http', 'testing', 'validation']) {
    symlinkSync(join(root, 'packages', name), join(modules, '@fluojs', name), 'dir');
  }
  copyFileSync(join(import.meta.dirname, 'measure.mjs'), join(cwd, 'measure.mjs'));
  const inputs = ['field.mts', 'members.mts', 'validation.mts', 'http.mts', 'view.tsx'].map((file) => {
    const name = file.replace(/\.mts$/u, '.ts');
    copyFileSync(join(import.meta.dirname, file), join(cwd, name));
    return name;
  });
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/typescript/bin/tsc'),
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'es2022',
      '--types',
      'node',
      '--jsx',
      'react',
      '--jsxFactory',
      'h',
      ...inputs,
    ],
    options,
  );
  console.log('fixtures: tsc exit 0');
  for (const version of versions) {
    const node = runtime(version);
    for (const target of ['es2022', 'node24']) {
      for (const mode of ['preload', 'control']) {
        for (const compiler of ['babel', 'oxc']) {
          const args = ['--enable-source-maps', 'measure.mjs', compiler, target, mode, root];
          const child = spawnSync(node, args, options);
          if (child.error) throw child.error;
          console.log(JSON.stringify({ node, args, exit: child.status, signal: child.signal }));
          if (child.status !== 0) process.exitCode = 1;
        }
      }
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
