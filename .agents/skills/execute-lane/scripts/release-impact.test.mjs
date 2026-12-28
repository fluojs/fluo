import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import {
  enforcePackageProductionInputs,
  productionInputClassifier,
  productionInputsPath,
  productionManifestDigest,
} from '../../../../tooling/governance/package-production-inputs.mjs';
import { git } from './guard.fixture.mjs';

const cli = 'packages/cli/';
const manifestPath = `${cli}package.json`;
const ordinaryTest = `${cli}scripts/local-test-env.test.mjs`;
const notes = `${cli}CHANGELOG.md`;
const owner = 'fixture-maintainer';

function repository(t, builder = 'tooling/build.mjs') {
  const root = mkdtempSync(join(tmpdir(), 'fluo-release-impact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = message => {
    git(root, 'add', '-A');
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  };
  const manifest = {
    name: '@fluojs/cli', publishConfig: { access: 'public' }, files: ['dist', 'bin'],
    scripts: { 'sandbox:check': 'node scripts/check.mjs' },
  };
  const workspace = {
    name: 'builder', private: true, scripts: { build: `node ${builder}` },
  };
  write('package.json', JSON.stringify(workspace));
  write(manifestPath, JSON.stringify(manifest));
  write(builder, 'export {};\n');
  write(ordinaryTest, '// test\n');
  write(`${cli}scripts/check.mjs`, 'export default "base";\n');
  write(notes, 'base\n');
  write(`${cli}src/runtime.ts`, 'export const version = 1;\n');
  write(`${cli}fixtures/data.json`, '{}');
  write(`${cli}test/helper.ts`, 'export {};\n');
  const producer = { id: 'build', owner, consumers: [manifest.name], inputs: [], definitions: {} };
  const declaration = {
    version: 1, owner, producers: [producer], nonProduction: [],
    manifests: { 'package.json': productionManifestDigest(workspace), [manifestPath]: productionManifestDigest(manifest) },
    packages: [{
      owner, name: manifest.name, inputs: [{ path: `${cli}src/`, excludeTests: true }],
      nonProduction: [
        { path: cli, testsOnly: true },
        ...['scripts/check.mjs', 'CHANGELOG.md', 'test/', 'fixtures/'].map(path => ({ path: cli + path, testsOnly: false })),
      ],
    }],
  };
  const declare = () => {
    producer.definitions[builder] = createHash('sha256').update(readFileSync(join(root, builder))).digest('hex');
    write(productionInputsPath, JSON.stringify(declaration));
  };
  declare();
  return { root, write, commit, manifest, declaration, producer, declare };
}

test('workspace release impact: ignore the CLI test but retain generators and shared build inputs', () => {
  const root = resolve(import.meta.dirname, '../../../..');
  const head = git(root, 'rev-parse', 'HEAD');
  const generator = `${cli}scripts/generate-published-internal-dependencies.mjs`;
  const shared = 'tooling/scripts/clean-dist.mjs';
  for (const path of [ordinaryTest, generator, shared]) {
    git(root, 'cat-file', '-e', `${head}:${path}`);
  }

  const visible = productionInputClassifier(root, head);

  assert.equal(visible(ordinaryTest), false);
  assert.deepEqual([ordinaryTest, generator, shared].filter(visible), [generator, shared]);
});

test('release impact: packed and unknown inputs stay visible alongside excluded tests and notes', t => {
  const { root, write, commit, declaration, declare } = repository(t);
  declaration.packages[0].nonProduction.push({ path: `${cli}dist/guide.md`, testsOnly: false });
  write(`${cli}dist/guide.md`, 'base\n');
  declare();
  const base = commit('declare nonshipping paths');
  const excluded = [ordinaryTest, notes, `${cli}scripts/check.mjs`, `${cli}test/helper.ts`, `${cli}fixtures/data.json`];
  const shipped = ['bin/check.test.cjs', 'dist/guide.md', 'src/new/templates/app.test.js',
    'src/runtime.ts', 'scripts/unknown.mjs', 'input.md'].map(path => cli + path);
  for (const path of [...excluded, ...shipped]) {
    write(path, '42\n');
  }
  const head = commit('mix release inputs and nonshipping files');
  write(manifestPath, '{');
  const paths = git(root, 'diff', '--name-only', base, head).split('\n');

  const affected = paths.filter(productionInputClassifier(root, head, base));

  assert.deepEqual(paths, [...excluded, ...shipped].sort());
  assert.deepEqual(affected, shipped.sort());
});

for (const builder of ['tooling/build.mjs', 'packages/builder/scripts/build.mjs']) {
  test(`release impact: ${builder} copies tests and notes and imports a development script -> all affect output`, t => {
    const { root, write, commit, producer, declaration, declare } = repository(t, builder);
    if (builder.startsWith('packages/')) {
      const sibling = { name: 'builder', private: true, scripts: { build: 'node scripts/build.mjs' } };
      write('packages/builder/package.json', JSON.stringify(sibling));
      declaration.manifests['packages/builder/package.json'] = productionManifestDigest(sibling);
    }
    const copied = [notes, ...['js', 'mjs', 'cjs'].map(ext => `${cli}scripts/check.test.${ext}`)];
    const script = `${cli}scripts/check.mjs`;
    const inputs = [...copied, script];
    for (const path of copied) {
      write(path, 'base\n');
    }
    write(builder, `
      import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
      import { pathToFileURL } from 'node:url';
      const folder = 'packages/' + ['c', 'li'].join('') + '/';
      const script = await import(pathToFileURL(folder + 'scripts/' + ['ch', 'eck'].join('') + '.mjs'));
      const payload = ['CHANGELOG.md', ...['js', 'mjs', 'cjs'].map(ext => 'scripts/check.test.' + ext)];
      mkdirSync(folder + 'dist', { recursive: true });
      writeFileSync(folder + 'dist/result.txt', payload.map(path => readFileSync(folder + path, 'utf8')).join('') + script.default);
    `);
    producer.inputs = inputs.map(path => ({ path, excludeTests: false }));
    declare();
    const build = () => {
      execFileSync(process.execPath, [builder], { cwd: root });
      return readFileSync(join(root, cli, 'dist/result.txt'), 'utf8');
    };
    write('.gitignore', 'dist/\n');
    const base = commit('declare shared producer inputs');
    assert.equal(build(), 'base\n'.repeat(copied.length) + 'base');
    for (const path of copied) {
      write(path, 'changed\n');
    }
    write(script, 'export default "changed";\n');
    const head = commit('change only consumed inputs');
    const paths = git(root, 'diff', '--name-only', base, head).split('\n');

    const visible = productionInputClassifier(root, head, base);

    assert.equal(build(), 'changed\n'.repeat(copied.length) + 'changed');
    assert.deepEqual(paths, inputs.sort());
    assert.deepEqual(paths.filter(visible), paths);
    assert.equal(visible(ordinaryTest), false);
  });
}

test('release impact: digest-only repair of a stale producer restores exclusions but cannot narrow inputs', t => {
  const builder = '.agents/opaque/build.mjs';
  const { root, write, commit, producer, declare } = repository(t, builder);
  producer.inputs = [{ path: notes, excludeTests: false }];
  declare();
  const base = commit('declare external producer');
  write(builder, 'export const changed = true;\n');
  const stale = commit('modify producer without refreshing digest');
  assert.throws(() => enforcePackageProductionInputs(root, stale), /stale producer definition/u);
  assert.equal(productionInputClassifier(root, stale, base)(ordinaryTest), true);
  declare();
  const repaired = commit('refresh only the digest');
  producer.inputs = [];
  declare();
  const narrowed = commit('drop consumed input');

  const visible = productionInputClassifier(root, repaired, stale);

  assert.equal(git(root, 'diff', '--name-only', stale, repaired), productionInputsPath);
  enforcePackageProductionInputs(root, repaired);
  assert.equal(visible(ordinaryTest), false);
  assert.equal(visible(notes), true);
  assert.throws(() => enforcePackageProductionInputs(root, narrowed), /removed or narrowed production input/u);
  const conservative = productionInputClassifier(root, narrowed, repaired);
  assert.equal(conservative(ordinaryTest), true);
  assert.equal(conservative(notes), true);
});

test('release impact: restored declaration after malformed history cannot prove exclusions', t => {
  const { root, write, commit, declare } = repository(t);
  write(productionInputsPath, '{}');
  const base = commit('unusable declaration');
  declare();
  const head = commit('restore declaration');

  const visible = productionInputClassifier(root, head, base);

  assert.throws(() => enforcePackageProductionInputs(root, head), /invalid declaration fields/u);
  assert.equal(productionInputClassifier(root, head)(ordinaryTest), false);
  assert.equal(visible(ordinaryTest), true);
});

for (const [change, diagnosis] of [
  ['deleted', /workspace manifest inventory/u],
  ['invalid', /invalid manifest/u],
  ['glob', /unsupported files evidence/u],
  ['exports', /stale command\/runtime definition/u],
]) {
  test(`release impact: ${change} manifest invalidates otherwise nonshipping paths`, t => {
    const { root, write, commit, manifest, declaration, declare } = repository(t);
    const base = commit('literal packaging');
    if (change === 'deleted') {
      rmSync(join(root, manifestPath));
    } else if (change === 'invalid') {
      write(manifestPath, '{');
    } else if (change === 'glob') {
      manifest.files = ['test/**', 'fixtures/**'];
      write(manifestPath, JSON.stringify(manifest));
      declaration.manifests[manifestPath] = productionManifestDigest(manifest);
      declare();
    } else {
      write(manifestPath, JSON.stringify({ ...manifest, exports: './dist/index.js' }));
    }
    const head = commit(change);

    const previous = productionInputClassifier(root, base);
    const visible = productionInputClassifier(root, head, base);

    assert.throws(() => enforcePackageProductionInputs(root, head), diagnosis);
    for (const path of [notes, `${cli}test/helper.ts`, `${cli}fixtures/data.json`]) {
      assert.equal(previous(path), false);
      assert.equal(visible(path), true);
    }
  });
}
