import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { verifyChangesetReleaseLane } from '../../../../tooling/release/verify-changeset-release-lane.mjs';
import { productionManifestDigest, productionInputsPath } from '../../../../tooling/governance/package-production-inputs.mjs';
import { verifyChangesetCoverage } from '../../../../tooling/release/changeset-coverage.mjs';
import { fixture, git } from './guard.fixture.mjs';

const empty = '---\n\n---\n';

function verifyFiles(t, files) {
  const changesetDirectory = mkdtempSync(join(tmpdir(), 'fluo-empty-'));
  t.after(() => rmSync(changesetDirectory, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(changesetDirectory, name), text);
  }
  return verifyChangesetReleaseLane({ changesetDirectory }).checkedIntents;
}

test('release lane: empty marker beside a patch contributes no release', t => {
  const intents = verifyFiles(t, { 'empty.md': empty, 'fix.md': '---\n"@fluojs/core": patch\n---\n\nFix metadata.\n' });

  assert.deepEqual(intents.map(({ packageName, bump }) => [packageName, bump]), [['@fluojs/core', 'patch']]);
});

test('release lane: pending enumeration ignores hidden files and mixed-case README', t => {
  const patch = '---\n"@fluojs/core": patch\n---\n\nFix metadata.\n';

  const intents = verifyFiles(t, { '.hidden.md': patch, 'ReadMe.md': patch, 'fix.md': patch });

  assert.deepEqual(intents.map(({ filePath }) => basename(filePath)), ['fix.md']);
});

for (const [label, contents] of [
  ['missing frontmatter', ''],
  ['unassigned release note', `${empty}Fix an API.`],
  ['package-looking text after the first closing delimiter', '---\n---\n"@fluojs/core": patch\n---\nNote'],
  ['missing release summary', '---\n"@fluojs/core": patch\n---\n'],
  ['invalid bump', '---\n"@fluojs/core": none\n---\n'],
  ['duplicate bump', '---\n"@fluojs/core": patch\n"@fluojs/core": minor\n---\n\nNote\n'],
  ['mismatched quotes', '---\n"@fluojs/core\': patch\n---\n\nNote\n'],
]) {
  test(`release lane: ${label} is not an empty marker`, t => {
    assert.throws(() => verifyFiles(t, { 'probe.md': contents }), /Changeset release lane check failed/);
  });
}

test('lane push: an empty file cannot cover a declared production change', t => {
  const { cwd, input, allow, deny, collect } = fixture(t);
  writeFileSync(join(cwd, '.changeset/fixture.md'), empty);
  git(cwd, 'commit', '-am', 'replace release with empty marker');
  input.proof = collect(allow('inspect').binding);

  deny('push', /missing changeset/, input);
});

function releaseCli(cwd, base, ...args) {
  const release = new URL('../../../../tooling/release/', import.meta.url);
  symlinkSync(release, join(cwd, 'tooling/release'), 'dir');
  symlinkSync(new URL('../governance/package-documentation.mjs', release), join(cwd, 'tooling/governance/package-documentation.mjs'));
  return spawnSync(process.execPath, [
    '--preserve-symlinks-main', 'tooling/release/verify-changeset-release-lane.mjs',
    '--lane=stable', `--base-ref=${base}`, ...args,
  ], { cwd, encoding: 'utf8' });
}

test('lane push and base-ref CLI reject Markdown-named Changeset directories', t => {
  const { cwd, input, allow, deny, collect } = fixture(t);
  mkdirSync(join(cwd, '.changeset/broken.md'));
  writeFileSync(join(cwd, '.changeset/broken.md/content.txt'), 'Not a Changeset.');
  git(cwd, 'add', '.changeset/broken.md');
  git(cwd, 'commit', '-m', 'add invalid Changeset directory');
  input.proof = collect(allow('inspect').binding);
  deny('push', /Expected regular Changeset: \.changeset\/broken\.md/u, input);

  const cli = releaseCli(cwd, input.base);

  assert.match(cli.stderr, /Expected regular Changeset: \.changeset\/broken\.md/u);
  assert.equal(cli.status, 1);
});

function workspace(t, lockfile) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-release-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
  const commit = () => {
    git(root, 'add', '.');
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'fixture');
    return git(root, 'rev-parse', 'HEAD');
  };
  git(root, 'init', '-q');
  for (const dir of ['.changeset', 'tooling/governance', 'packages/core/src', 'packages/cli/src']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const packages = [];
  const manifests = {};
  const manifest = (path, value) => {
    write(path, value);
    manifests[path] = productionManifestDigest(value);
  };
  const note = name => `---\n"@fluojs/${name}": patch\n---\n\nFix ${name}.\n`;
  const pkg = { name: '@fluojs/core', version: '1.0.0', files: ['dist'], publishConfig: { access: 'public' } };
  for (const id of ['core', 'cli']) {
    const name = `@fluojs/${id}`;
    manifest(`packages/${id}/package.json`, { ...pkg, name });
    write(`packages/${id}/src/index.ts`, 'export const version = 1;');
    packages.push({ name, owner: 'test', inputs: [{ path: `packages/${id}/src/`, excludeTests: true }],
      nonProduction: [{ path: `packages/${id}/`, testsOnly: true }] });
  }
  const workspaceManifest = { private: true, name: 'test', scripts: { lint: 'biome lint' } };
  manifest('package.json', workspaceManifest);
  write('shared.mjs', 'export const value = 1;');
  write('.changeset/README.md', '# Changesets\n');
  write('.changeset/pending.md', '---\n"@fluojs/core": patch\n---\n\nPrevious core fix.\n');
  const producers = [];
  const declare = (nonProduction = []) => write(productionInputsPath, {
    version: 1, owner: 'test', packages, manifests,
    nonProduction: [{ path: '.changeset/', testsOnly: false }, { path: 'tooling/governance/', testsOnly: false }, ...nonProduction],
    producers: [{ id: 'shared', owner: 'test', consumers: packages.map(item => item.name),
      inputs: [{ path: 'shared.mjs', excludeTests: false }], definitions: {} }, ...producers],
  });
  declare();
  if (lockfile) write('pnpm-lock.yaml', lockfile);
  let base = commit();
  return { write, note, root, pkg, declare, manifest, workspaceManifest, packages, producers, checkpoint() {
    base = commit();
  }, check() {
    verifyChangesetCoverage(root, { base, head: commit() });
  } };
}

for (const [path, owner] of [
  ['.omo/other.jsonc', '.omo/other.jsonc (declare owners or nonshipping evidence for unclassified paths)'],
  ['packages/core/src/index.ts', '@fluojs/core'],
]) {
  test(`coverage: agent registration is internal without exempting ${path}`, t => {
    const { root, write, check } = workspace(t);
    mkdirSync(join(root, '.omo'));
    write('.omo/omo.jsonc', '{"agents":{}}');
    check();
    write(path, path.endsWith('.jsonc') ? '{}' : 'export const version = 2;');
    assert.throws(check, { message: `missing changeset: ${owner}` });
  });
}

for (const name of ['.hidden.md', 'ReadMe.md']) {
  test(`coverage: ${name} cannot satisfy a public package bump`, t => {
    const { write, note, check } = workspace(t);
    write('packages/core/src/index.ts', 'export const version = 2;');
    write(`.changeset/${name}`, note('core'));

    assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  });
}

for (const markEmpty of [false, true]) {
  test(`coverage: lint-only scripts, settings and tests pass (empty marker: ${markEmpty})`, t => {
    const { manifest, workspaceManifest, write, declare, check } = workspace(t);
    manifest('package.json', { ...workspaceManifest, scripts: { lint: 'oxlint' }, devDependencies: { oxlint: '1.100.0' } });
    declare();
    write('.oxlintrc.json', '{}');
    write('packages/core/src/example.test.ts', 'export {};');
    if (markEmpty) write('.changeset/internal.md', empty);

    check();
  });
}

for (const [label, files] of [
  ['no new note', []],
  ['empty marker', ['empty']],
  ['unrelated patch', ['cli']],
  ['empty and unrelated', ['empty', 'cli']],
]) {
  test(`coverage: ${label} cannot reuse the pending core patch`, t => {
    const { write, note, check } = workspace(t);
    write('packages/core/src/index.ts', 'export const version = 2;');
    for (const name of files) write(`.changeset/${name}.md`, name === 'empty' ? empty : note(name));

    assert.throws(() => check(), /missing changeset: @fluojs\/core/);
  });
}

test('coverage: shared producer requires every declared consumer', t => {
  const { write, note, check } = workspace(t);
  write('shared.mjs', 'export const value = 2;');
  write('.changeset/fix.md', note('core'));

  assert.throws(() => check(), /missing changeset: @fluojs\/cli/);
});

test('coverage: a package-local workspace build configuration needs only its owner bump', t => {
  const { write, note, declare, check, producers } = workspace(t);
  const file = 'packages/core/tsconfig.build.json';
  const text = '{"compilerOptions":{"declaration":true}}';
  write(file, text);
  producers.push({ id: 'workspace-build', owner: 'test', consumers: ['@fluojs/core', '@fluojs/cli'],
    inputs: [], definitions: { [file]: createHash('sha256').update(text).digest('hex') } });
  declare();
  write('.changeset/fix.md', note('core'));

  check();
});

test('coverage: editing an existing note does not cover a fresh public change', t => {
  const { write, note, check } = workspace(t);
  write('packages/core/src/index.ts', 'export const version = 2;');
  write('.changeset/pending.md', `${note('core')}More context.\n`);

  assert.throws(() => check(), /missing changeset: @fluojs\/core/);
});

test('coverage: editing an existing note used as production input needs a fresh note', t => {
  const { write, note, check, producers, declare, checkpoint } = workspace(t);
  producers.push({ id: 'shipped-note', owner: 'test', consumers: ['@fluojs/core'],
    inputs: [{ path: '.changeset/pending.md', excludeTests: false }], definitions: {} });
  declare();
  checkpoint();
  write('.changeset/pending.md', '---\n"@fluojs/core": patch\n---\n\nPrevious core fix. Update the shipped summary.\n');

  assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  write('.changeset/fix.md', note('core'));
  check();
});

for (const operation of ['rename', 'copy']) {
  test(`coverage: ${operation} of a pending note does not cover fresh source`, t => {
    const { root, write, check } = workspace(t);
    const old = join(root, '.changeset/pending.md');
    write('packages/core/src/index.ts', 'export const version = 2;');
    if (operation === 'rename') {
      renameSync(old, join(root, '.changeset/fix.md'));
      write('.changeset/fix.md', '---\n"@fluojs/core": patch\n---\n\nPrevious core fix, revised.\n');
    } else {
      write('.changeset/fix.md', readFileSync(old, 'utf8'));
    }

    assert.throws(check, /missing changeset: @fluojs\/core/);
  });
}

for (const [label, bump, body] of [
  ['appended text', 'patch', 'Previous  core\nfix.\n\nMore context.'],
  ['different bump', 'minor', 'Previous core fix.'],
  ['a Markdown heading', 'patch', '### Summary\n\nPrevious core fix.'],
  ['Markdown emphasis', 'patch', '**Previous core fix.**'],
]) {
  test(`coverage: changing ${label} cannot launder a copied summary`, t => {
    const { write, note, check } = workspace(t);
    write('packages/core/src/index.ts', 'export const version = 2;');
    write('.changeset/fix.md', `---\n"@fluojs/core": ${bump}\n---\n\n${body}\n`);

    assert.throws(check, { message: 'missing changeset: @fluojs/core' });
    write('.changeset/fix.md', note('core').replace(': patch', `: ${bump}`));
    check();
  });
}

test('coverage: an unclassified input is not authorized by an unrelated patch', t => {
  const { write, note, check } = workspace(t);
  write('unknown-input.mjs', 'export const duration = 42;');
  write('.changeset/fix.md', note('core'));

  assert.throws(check, /missing changeset: unknown-input\.mjs/);
});

test('coverage: CLI verification artifacts are nonshipping only at both snapshots', async t => {
  const paths = [
    'tooling/cli/fixtures/generated-request-dto.ts.fixture',
    'tooling/cli/verification-locks/starter-app.json',
    'tooling/cli/verification-locks/starter-microservice.json',
    'tooling/cli/verification-locks/starter-mixed.json',
    'tooling/cli/verification-locks/starter-react-vite-ssr.json',
  ];
  const siblings = ['tooling/cli/fixtures/other-dto.ts.fixture', 'tooling/cli/verification-locks/starter-other.json'];
  const template = 'packages/cli/src/generators/templates/request-dto.ts.ejs';
  const source = resolve(import.meta.dirname, '../../../..');
  const root = mkdtempSync(join(tmpdir(), 'fluo-cli-verification-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'clone', '--quiet', '--shared', '--single-branch', '--no-checkout', source, '.');
  git(root, 'read-tree', 'HEAD');
  git(root, 'checkout', '--', ...paths, template, productionInputsPath);

  const commit = (message, files) => {
    git(root, 'add', '--', ...files);
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  };
  const declaration = readFileSync(join(source, productionInputsPath), 'utf8');
  const oldDeclaration = JSON.parse(declaration);
  oldDeclaration.nonProduction = oldDeclaration.nonProduction.filter(rule => !paths.includes(rule.path));
  writeFileSync(join(root, productionInputsPath), JSON.stringify(oldDeclaration));
  const undeclaredBase = commit('Base without CLI verification declarations', [productionInputsPath]);
  writeFileSync(join(root, productionInputsPath), declaration);
  const declaredBase = commit('Base with repository declarations', [productionInputsPath]);
  for (const path of paths) appendFileSync(join(root, path), '\n');
  const head = commit('Change only the five CLI verification artifacts', paths);

  const missingPaths = files =>
    `missing changeset: ${files.join(', ')} (declare owners or nonshipping evidence for unclassified paths)`;
  await t.test('both snapshots declared: all five changes pass without a new Changeset', () => {
    assert.doesNotThrow(() => verifyChangesetCoverage(root, { base: declaredBase, head }));
  });
  await t.test('HEAD only declared: all five paths still need nonshipping evidence', () => {
    assert.throws(() => verifyChangesetCoverage(root, { base: undeclaredBase, head }), {
      message: missingPaths(paths),
    });
  });
  await t.test('undeclared sibling files in either directory still fail', () => {
    writeFileSync(join(root, siblings[0]), 'export {};\n');
    writeFileSync(join(root, siblings[1]), '{}\n');
    const siblingHead = commit('Add undeclared verification siblings', siblings);
    assert.throws(() => verifyChangesetCoverage(root, { base: head, head: siblingHead }), {
      message: missingPaths(siblings),
    });
  });
  await t.test('a shipped CLI template still requires a new CLI Changeset', () => {
    const base = git(root, 'rev-parse', 'HEAD');
    appendFileSync(join(root, template), '\n');
    const templateHead = commit('Change the shipped request DTO template', [template]);
    assert.throws(() => verifyChangesetCoverage(root, { base, head: templateHead }), {
      message: 'missing changeset: @fluojs/cli',
    });
  });
});

test('coverage: a build change alongside a lint command cannot use an empty marker', t => {
  const { manifest, workspaceManifest, write, declare, check } = workspace(t);
  manifest('package.json', { ...workspaceManifest, scripts: { lint: 'oxlint', build: 'node build.mjs' } });
  declare();
  write('.changeset/internal.md', empty);

  assert.throws(() => check(), /missing changeset: package\.json/);
});

for (const marker of [false, true]) {
  test(`coverage: an explicitly nonshipping private description needs no bump (empty marker: ${marker})`, t => {
    const { root, write, manifest, declare, check, checkpoint, producers } = workspace(t);
    const path = 'integration-apps/graphql/package.json';
    const app = { name: 'internal-graphql', private: true, description: 'Old description.', scripts: { test: 'node test.mjs' } };
    mkdirSync(join(root, 'integration-apps/graphql'), { recursive: true });
    manifest(path, app);
    declare([{ path: 'integration-apps/', testsOnly: false }]);
    checkpoint();

    write(path, { ...app, description: 'New description.' });
    if (marker) write('.changeset/internal.md', empty);
    check();

    manifest(path, { ...app, description: 'New description.', scripts: { test: 'node new-test.mjs' } });
    declare([{ path: 'integration-apps/', testsOnly: false }]);
    assert.throws(check, /missing changeset: integration-apps\/graphql\/package\.json/u);

    manifest(path, { ...app, description: 'New description.', private: false });
    declare([{ path: 'integration-apps/', testsOnly: false }]);
    assert.throws(check, /missing changeset: integration-apps\/graphql\/package\.json/u);

    manifest(path, { ...app, description: 'New description.' });
    declare();
    assert.throws(check, /missing changeset: integration-apps\/graphql\/package\.json/u);

    producers.push({ id: 'private-app-metadata', owner: 'test', consumers: ['@fluojs/core'],
      inputs: [{ path, excludeTests: false }], definitions: {} });
    declare([{ path: 'integration-apps/', testsOnly: false }]);
    assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  });
}

const appPath = 'integration-apps/graphql/package.json';
const appRules = [{ path: 'integration-apps/', testsOnly: false }];
const nodeTarget = '^24.11.0 || ^26.0.0';

function nodeWorkspace(t, path, node, rules = appRules) {
  const fixture = workspace(t);
  const root = path === 'package.json';
  if (!root) mkdirSync(join(fixture.root, path, '..'), { recursive: true });
  const previous = { name: root ? 'fluo' : 'internal-graphql', private: true,
    scripts: { test: 'node test.mjs' }, engines: { node, pnpm: '10.x' } };
  const current = { ...previous, engines: { ...previous.engines, node: nodeTarget } };
  fixture.manifest(path, previous);
  fixture.declare(root ? [] : rules);
  fixture.checkpoint();
  return { ...fixture, previous, current };
}

const guidance = 'Migration: Node.js 25 support is removed. Use Node.js 26.0.0.';
const policyNote = (bump, body) => `---\n"@fluojs/core": ${bump}\n"@fluojs/cli": major\n---\n\n${body}\n`;

const coreNote = (bump, body) => `---\n"@fluojs/core": ${bump}\n---\n\n${body}\n`;
const legacyGuidance = 'Migration: Node.js 25 support is removed. Upgrade to Node.js 24.11.0.';
const currentGuidance = `Supported Node.js: ${nodeTarget}`;
const missingMajor = /without a major changeset:[\s\S]*@fluojs\/core@1\.0\.0/u;
const missingGuidance = /missing consumer migration notes:[\s\S]*@fluojs\/core@1\.0\.0 \(\.changeset\/current\.md\)/u;

function publishedCore(t) {
  const fixture = workspace(t);
  const path = 'packages/core/package.json';
  fixture.write(path, { ...fixture.pkg, engines: { node: '>=24.11.0 <27' } });
  fixture.checkpoint();
  git(fixture.root, 'tag', '@fluojs/core@1.0.0');
  return { ...fixture, path, narrowed: { ...fixture.pkg, engines: { node: nodeTarget } } };
}

for (const [label, pending, oldBody, bump, body, alternate, expected] of [
  ['pending major cannot cover a fresh patch', 'aa', guidance, 'patch', currentGuidance, null, missingMajor],
  ['pending major cannot cover a fresh minor', 'zz', guidance, 'minor', currentGuidance, null, missingMajor],
  ['pending guidance cannot repair a fresh major', 'aa', guidance, 'major', 'No migration.', null, missingGuidance],
  ['earlier pending major cannot hide fresh guidance', 'aa', 'Unrelated major.', 'major', currentGuidance, null, null],
  ['later pending major cannot hide fresh guidance', 'zz', 'Unrelated major.', 'major', currentGuidance, null, null],
  ['alternate major cannot replace a patch', 'aa', 'Unrelated major.', 'patch', currentGuidance, currentGuidance, missingMajor],
  ['alternate guidance cannot repair a fresh major', 'zz', guidance, 'major', 'No migration.', currentGuidance, missingGuidance],
  ['alternate body cannot hide fresh guidance', 'aa', guidance, 'major', currentGuidance, 'No migration.', null],
  ['legacy notes still work', 'aa', guidance, 'major', legacyGuidance, null, null],
  ['a different range cannot describe the candidate', 'aa', guidance, 'major', 'Supported Node.js: >=25 <27', null, missingGuidance],
  ['a bare support range is sufficient', 'aa', guidance, 'major', nodeTarget, null, null],
  ['a prohibition is not a support note', 'aa', guidance, 'major', `Do not use Node.js ${nodeTarget}`, null, missingGuidance],
  ['an exclusion is not a support note', 'aa', guidance, 'major', `Unsupported Node.js: ${nodeTarget}`, null, missingGuidance],
]) {
  test(`published Node narrowing: ${label}`, t => {
    const { root, path, narrowed, write, checkpoint, check } = publishedCore(t);
    write(`.changeset/${pending}.md`, coreNote('major', oldBody));
    checkpoint();
    const base = git(root, 'rev-parse', 'HEAD');
    write(path, narrowed);
    write('.changeset/current.md', coreNote(bump, body));
    check(); // Coverage alone accepts a new intent for the right package.
    const args = [];
    if (alternate) {
      mkdirSync(join(root, 'alternate'));
      write('alternate/current.md', coreNote('major', alternate));
      args.push('--changeset-dir=alternate');
    }
    const result = releaseCli(root, base, ...args);
    assert.equal(result.status, expected ? 1 : 0, result.stderr);
    if (expected) assert.match(result.stderr, expected);
  });
}

test('published Node narrowing: a copied major and an original patch are not a fresh major', t => {
  const { root, path, narrowed, write, checkpoint, check } = publishedCore(t);
  write('.changeset/old.md', coreNote('major', currentGuidance));
  checkpoint();
  const base = git(root, 'rev-parse', 'HEAD');
  write(path, narrowed);
  write('.changeset/copy.md', coreNote('major', currentGuidance));
  write('.changeset/current.md', coreNote('patch', 'Clarify Node support.'));
  check();
  const result = releaseCli(root, base);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, missingMajor);
});

for (const [format, body] of [['legacy', guidance], ['support range', currentGuidance]]) {
  test(`published Node narrowing: a later description edit needs no second major (${format})`, t => {
    const { root, path, narrowed, write, checkpoint, check } = publishedCore(t);
    write(path, narrowed);
    write('.changeset/previous.md', coreNote('major', body));
    checkpoint();
    const base = git(root, 'rev-parse', 'HEAD');
    write(path, { ...narrowed, description: 'Clarify the package purpose.' });
    write('.changeset/current.md', coreNote('patch', 'Update the package description.'));
    check();
    const result = releaseCli(root, base);
    assert.equal(result.status, 0, result.stderr);
  });
}

function generatedCore(t, summary, entry, postMajor) {
  const { root, path, narrowed, write, checkpoint, check } = publishedCore(t);
  const major = { ...narrowed, version: '2.0.0' };
  const changelog = `# @fluojs/core\n\n## [Unreleased]\n\n## 2.0.0\n\n### Major Changes\n\n${entry}\n`;
  if (postMajor) {
    write(path, major);
    write('packages/core/CHANGELOG.md', changelog);
  } else {
    write(path, narrowed);
    write('.changeset/previous.md', coreNote('major', summary));
  }
  checkpoint();
  const base = git(root, 'rev-parse', 'HEAD');
  if (postMajor) {
    rmSync(join(root, '.changeset/pending.md'));
    write(path, { ...major, version: '2.0.1' });
  } else {
    rmSync(join(root, '.changeset/previous.md'));
    write(path, major);
    write('packages/core/CHANGELOG.md', changelog);
  }
  check();
  return releaseCli(root, base);
}

const attribution = '[#42](https://github.com/example/fluo/pull/42) [`abcdef0`](https://github.com/example/fluo/commit/abcdef0) Thanks [@maintainer](https://github.com/maintainer)! - ';
test('coordinated Node policy: a generated major retains the root range for an engine-free package', t => {
  const { root, workspaceManifest, pkg, write, manifest, declare, checkpoint, check } = workspace(t);
  manifest('package.json', { ...workspaceManifest, name: 'fluo', engines: { node: nodeTarget } });
  declare();
  write('.changeset/previous.md', coreNote('major', currentGuidance));
  checkpoint();
  const base = git(root, 'rev-parse', 'HEAD');
  rmSync(join(root, '.changeset/previous.md'));
  write('packages/core/package.json', { ...pkg, version: '2.0.0' });
  write('packages/core/CHANGELOG.md', `# @fluojs/core\n\n## [Unreleased]\n\n## 2.0.0\n\n### Major Changes\n\n- ${attribution}${currentGuidance}\n`);
  check();
  const result = releaseCli(root, base);
  assert.equal(result.status, 0, result.stderr);
});

test('published Node narrowing: a generated major cannot use a different support range', t => {
  const invalid = currentGuidance.replace(nodeTarget, '>=25 <27');
  const result = generatedCore(t, invalid, `- ${attribution}${invalid}`, false);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /missing generated consumer migration guidance/u);
});

test('published Node narrowing: attribution does not turn unrelated text into a support note', t => {
  const invalid = `Unrelated - ${currentGuidance}`;
  const result = generatedCore(t, invalid, `- ${attribution}${invalid}`, false);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /missing generated consumer migration guidance/u);
});

for (const [format, summary, entry] of [
  ['legacy', `Narrow Node support.\n\n${legacyGuidance}`, `- Narrow Node support.\n\n  ${legacyGuidance}`],
  ['plain', currentGuidance, `- ${currentGuidance}`],
  ['attributed', currentGuidance, `- ${attribution}${currentGuidance}`],
]) {
  for (const postMajor of [false, true]) {
    test(`published Node narrowing: generated ${postMajor ? 'post-major patch' : 'major'} retains migration evidence (${format})`, t => {
      const result = generatedCore(t, summary, entry, postMajor);
      assert.equal(result.status, 0, result.stderr);
    });
  }
}

test('published Node narrowing: a patch entry is not major evidence', t => {
  const result = generatedCore(t, null, `- Unrelated change.\n\n### Patch Changes\n\n- ${currentGuidance}`, true);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, missingMajor);
});

function coordinatedWorkspace(t, pending, note) {
  const { root, pkg, current, write, checkpoint } = nodeWorkspace(t, 'package.json', '>=24.11.0 <27');
  const cli = { ...pkg, name: '@fluojs/cli', version: '1.0.1', engines: { node: '>=24.11.0 <27' } };
  // The last published version differs from the comparison base.
  write('packages/cli/package.json', { ...cli, version: '1.0.0' });
  checkpoint();
  git(root, 'tag', '@fluojs/cli@1.0.0');
  write('packages/cli/package.json', cli);
  write(`.changeset/${pending}.md`, '---\n"@fluojs/cli": major\n---\n\nMigration: Node.js 25 support is removed. Upgrade to Node.js 26.0.0.\n');
  checkpoint();
  const base = git(root, 'rev-parse', 'HEAD');
  write('package.json', current);
  write('packages/cli/package.json', { ...cli, engines: { node: nodeTarget } });
  write('.changeset/policy.md', note);
  checkpoint();
  return { root, base };
}

for (const pending of ['a-pending', 'z-pending']) {
  test(`coordinated Node policy: tagged narrowing uses the new major regardless of ${pending} order`, t => {
    const { root, base } = coordinatedWorkspace(t, pending, policyNote('major', currentGuidance));
    const result = releaseCli(root, base);
    assert.equal(result.status, 0, result.stderr);
  });
}

for (const [label, committed, expected] of [
  ['patch', policyNote('patch', currentGuidance), /without a major changeset:[\s\S]*@fluojs\/core/u],
  ['invalid range', policyNote('major', 'Supported Node.js: >=25 <27'), /missing consumer migration notes:[\s\S]*@fluojs\/core/u],
]) {
  test(`coordinated Node policy: alternate same-name major cannot replace a committed ${label}`, t => {
    const { root, base } = coordinatedWorkspace(t, 'z-pending', committed);
    const alternate = join(root, 'alternate');
    mkdirSync(alternate);
    writeFileSync(join(alternate, 'policy.md'), policyNote('major', currentGuidance));
    const result = releaseCli(root, base, '--changeset-dir', alternate);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, expected);
    if (label === 'invalid range') {
      assert.deepEqual(result.stderr.match(/@fluojs\/cli@[\d.]+ \([^)]+\)/gu), ['@fluojs/cli@1.0.0 (.changeset/policy.md)']);
    }
  });
}

test('coordinated Node policy: an alternate patch cannot hide valid committed majors', t => {
  const { root, base } = coordinatedWorkspace(t, 'a-pending', policyNote('major', currentGuidance));
  const alternate = join(root, 'alternate');
  mkdirSync(alternate);
  writeFileSync(join(alternate, 'policy.md'), '---\n"@fluojs/core": patch\n---\n\nFix wording.\n');
  const result = releaseCli(root, base, `--changeset-dir=${alternate}`);
  assert.equal(result.status, 0, result.stderr);
});

for (const path of ['package.json', appPath]) {
  for (const node of ['>=24.0.0 <27', '>=24.11.0 <27']) {
    test(`coverage: private Node transition from ${node} in ${path} needs no bump`, t => {
      const { write, current, check } = nodeWorkspace(t, path, node);
      write(path, current);
      assert.doesNotThrow(check);
    });
  }

  test(`coverage: private Node transition requires the exact target and no other edits in ${path}`, t => {
    const { current, manifest, declare, check, root } = nodeWorkspace(t, path, '>=24.0.0 <27');
    const missing = { message: `missing changeset: ${path} (declare owners or nonshipping evidence for unclassified paths)` };
    for (const node of ['>=24.11.0 <27', '^26.0.0', ` ${nodeTarget}`, `${nodeTarget} `, '', 'invalid', null, undefined]) {
      manifest(path, { ...current, engines: { ...current.engines, node } });
      assert.throws(check, missing, `node: ${String(node)}`);
    }
    for (const change of [
      { engines: { ...current.engines, pnpm: '11.x' } },
      { scripts: { test: 'node other.mjs' } },
      { dependencies: { changed: '1.0.0' } },
      { description: 'New description.' },
    ]) {
      manifest(path, { ...current, ...change });
      declare(path === appPath ? appRules : []);
      assert.throws(check, missing, JSON.stringify(change));
    }
    manifest(path, current);
    chmodSync(join(root, path), 0o755);
    assert.throws(check, missing);
  });

  test(`coverage: private Node transition needs fresh historical evidence in ${path}`, t => {
    const { previous, current, write, manifest, declare, check, checkpoint } = nodeWorkspace(t, path, '>=24.0.0 <27');
    write(path, { ...previous, scripts: {} });
    checkpoint();
    manifest(path, { ...current, scripts: {} });
    declare(path === appPath ? appRules : []);
    assert.throws(check, error => error.message.startsWith(`missing changeset: ${path} `));
  });

  test(`coverage: private Node transition cannot bypass a declared producer of ${path}`, t => {
    const { current, write, declare, check, producers, note } = nodeWorkspace(t, path, '>=24.0.0 <27');
    producers.push({ id: 'node-reader', owner: 'test', consumers: ['@fluojs/core'],
      inputs: [{ path, excludeTests: false }], definitions: {} });
    declare(path === appPath ? appRules : []);
    write(path, current);
    assert.throws(check, { message: 'missing changeset: @fluojs/core' });
    write('.changeset/core.md', note('core'));
    check();
  });
}

for (const node of ['>=24.1.0 <27', '>=24.0.0 <27 ', '', 'invalid', undefined, nodeTarget]) {
  test(`coverage: private Node transition rejects unsupported base ${String(node)}`, t => {
    const { current, write, check } = nodeWorkspace(t, appPath, node);
    write(appPath, node === nodeTarget ? { ...current, engines: { ...current.engines, node: '>=24.0.0 <27' } } : current);
    assert.throws(check, /missing changeset: integration-apps\/graphql\/package\.json/u);
  });
}

test('coverage: private Node transition needs the fluo root or a declared private integration app', t => {
  const { manifest, declare, checkpoint, check, previous, current } = nodeWorkspace(t, 'package.json', '>=24.0.0 <27');
  manifest('package.json', { ...previous, name: 'other' });
  declare();
  checkpoint();
  manifest('package.json', { ...current, name: 'other' });
  assert.throws(check, /missing changeset: package\.json/u);

  const tooling = 'tooling/example/package.json';
  const other = nodeWorkspace(t, tooling, '>=24.0.0 <27', [{ path: tooling, testsOnly: false }]);
  other.write(tooling, other.current);
  assert.throws(other.check, /missing changeset: tooling\/example\/package\.json/u);
});

test('coverage: private Node transition needs nonshipping evidence at both revisions and cannot go public', t => {
  const { manifest, declare, checkpoint, check, previous, current } = nodeWorkspace(t, appPath, '>=24.0.0 <27', []);
  const missing = /missing changeset: integration-apps\/graphql\/package\.json/u;
  manifest(appPath, current);
  declare(appRules);
  assert.throws(check, missing);
  manifest(appPath, previous);
  checkpoint();
  manifest(appPath, current);
  declare([{ path: 'integration-apps/', testsOnly: true }]);
  assert.throws(check, missing);
  manifest(appPath, { ...current, private: false });
  declare(appRules);
  assert.throws(check, missing);
});

test('coverage: private Node transition leaves public engines, unknown inputs and lockfile checks intact', t => {
  const { pkg, current, write, check, checkpoint } = nodeWorkspace(t, 'package.json', '>=24.11.0 <27');
  const lock = { lockfileVersion: '9.0', importers: { '.': {} }, packages: {}, snapshots: {} };
  write('pnpm-lock.yaml', lock);
  write('packages/core/package.json', { ...pkg, engines: { node: '>=24.11.0 <27' } });
  checkpoint();
  write('package.json', current);
  write('packages/core/package.json', { ...pkg, engines: { node: nodeTarget } });
  assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  write('.changeset/core.md', '---\n"@fluojs/core": major\n---\n\nMigration: Replace Node.js 25 with Node.js 26.\n');
  check();
  write('pnpm-lock.yaml', { ...lock, settings: { autoInstallPeers: false } });
  assert.throws(check, /missing changeset: pnpm-lock\.yaml/u);
  write('pnpm-lock.yaml', lock);
  write('unknown.mjs', 'export {};');
  assert.throws(check, /missing changeset: unknown\.mjs/u);
});

test('coverage: pnpm 12 bootstrap and migrated pins require build owners without masking graph drift', t => {
  const overrides = { wrapper: '1.0.0' };
  const graph = { lockfileVersion: '9.0', overrides, importers: { '.': {} }, packages: {}, snapshots: {} };
  const { write, check, producers, declare, checkpoint, manifest, workspaceManifest, note } = workspace(t, graph);
  const settings = { packages: ['packages/*'] };
  const configure = value => {
    write('pnpm-workspace.yaml', value);
    producers[0].definitions['pnpm-workspace.yaml'] = createHash('sha256').update(JSON.stringify(value)).digest('hex');
    declare();
  };
  producers.push({ id: 'workspace-build', owner: 'test', consumers: ['@fluojs/core'], inputs: [], definitions: {} });
  manifest('package.json', { ...workspaceManifest, packageManager: 'pnpm@10.4.1',
    pnpm: { overrides, onlyBuiltDependencies: ['wrapper'] } });
  configure(settings);
  checkpoint();

  const manager = { lockfileVersion: '9.0', importers: { '.': { configDependencies: {},
    packageManagerDependencies: { pnpm: { specifier: '12.31.0', version: '12.31.0' } } } },
    packages: { 'pnpm@12.31.0': {} }, snapshots: { 'pnpm@12.31.0': {} } };
  const lock = dependencies => `---\n${JSON.stringify(manager)}\n---\n${JSON.stringify(dependencies)}\n`;
  manifest('package.json', { ...workspaceManifest, packageManager: 'pnpm@12.31.0' });
  configure({ ...settings, overrides, allowBuilds: { wrapper: true, other: false } });
  write('pnpm-lock.yaml', lock(graph));

  assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  write('.changeset/core.md', note('core'));
  check();
  write('pnpm-lock.yaml', lock({ ...graph, settings: { autoInstallPeers: false } }));
  assert.throws(check, /missing changeset: pnpm-lock\.yaml/u);
  write('pnpm-lock.yaml', lock(graph));
  configure({ ...settings, overrides, allowBuilds: { wrapper: true, other: true } });
  assert.throws(check, /missing changeset: package\.json/u);
});

test('coverage: matching manifest and lockfile pins require base and head override consumers', t => {
  const dependency = '@vendor/dependency';
  const lock = (version, owner, settings = {}) => ({
    lockfileVersion: '9.0', overrides: { [dependency]: version }, settings,
    importers: { '.': {}, [`packages/${owner}`]: { dependencies: { wrapper: { version: '1.0.0' } } } },
    packages: { 'wrapper@1.0.0': {}, [`${dependency}@${version}`]: {} },
    snapshots: { 'wrapper@1.0.0': { optionalDependencies: { [dependency]: version } }, [`${dependency}@${version}`]: {} },
  });
  const { write, note, check, checkpoint, manifest, workspaceManifest, declare } = workspace(t, lock('1.0.0', 'core'));
  const root = version => ({ ...workspaceManifest, pnpm: { overrides: { [dependency]: version } } });
  manifest('package.json', root('1.0.0'));
  declare();
  checkpoint();

  manifest('package.json', root('1.0.1'));
  write('pnpm-lock.yaml', lock('1.0.1', 'cli'));
  write('.changeset/cli.md', note('cli'));
  assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  write('.changeset/core.md', note('core'));
  check();

  write('pnpm-lock.yaml', lock('1.0.1', 'cli', { excludeLinksFromLockfile: true }));
  assert.throws(check, /missing changeset: pnpm-lock\.yaml/u);
  write('pnpm-lock.yaml', lock('1.0.1', 'cli'));
  manifest('package.json', { ...root('1.0.1'), pnpm: { ...root('1.0.1').pnpm, onlyBuiltDependencies: ['wrapper'] } });
  assert.throws(check, /missing changeset: package\.json/u);
});

test('coverage: a pin correction requires the matching and reachable lock resolution', t => {
  const lock = (pin, version = pin, importer = 'packages/core') => ({
    lockfileVersion: '9.0', overrides: { direct: pin },
    importers: { '.': {}, [importer]: { dependencies: { direct: { specifier: pin, version } } } },
    packages: { [`direct@${version}`]: {} }, snapshots: { [`direct@${version}`]: {} },
  });
  const { write, note, check, checkpoint, manifest, workspaceManifest, declare } = workspace(t, lock('1.0.0'));
  const root = version => ({ ...workspaceManifest, pnpm: { overrides: { direct: version } } });
  manifest('package.json', root('1.0.0'));
  declare();
  checkpoint();
  write('.changeset/core.md', note('core'));

  manifest('package.json', root('1.0.1'));
  assert.throws(check, /missing changeset: package\.json/u);
  write('pnpm-lock.yaml', lock('1.0.1', '1.0.0'));
  assert.throws(check, /missing changeset: .*pnpm-lock\.yaml/u);
  write('pnpm-lock.yaml', lock('1.0.1', '1.0.1', 'unmapped'));
  assert.throws(check, /missing changeset: .*pnpm-lock\.yaml/u);

  manifest('package.json', root('1.0.0'));
  write('pnpm-lock.yaml', lock('1.0.1'));
  assert.throws(check, /missing changeset: pnpm-lock\.yaml/u);
  manifest('package.json', root('1.0.1'));
  check();
});

for (const [target, importer, expected] of [
  ['direct', 'packages/core', 'missing changeset: @fluojs/core'],
  ['direct', 'unmapped', 'missing changeset: package.json, pnpm-lock.yaml'],
  ['direct@^1', 'packages/core', 'missing changeset: package.json, pnpm-lock.yaml'],
]) {
  test(`coverage: adding an override is checked even when resolutions stay unchanged (${target}, ${importer})`, t => {
    const lock = {
      lockfileVersion: '9.0', importers: { '.': {}, [importer]: { dependencies: { direct: { version: '1.0.0' } } } },
      packages: { 'direct@1.0.0': {} }, snapshots: { 'direct@1.0.0': {} },
    };
    const { write, note, check, manifest, workspaceManifest } = workspace(t, lock);
    const overrides = { [target]: '1.0.0' };
    manifest('package.json', { ...workspaceManifest, pnpm: { overrides } });
    write('pnpm-lock.yaml', { ...lock, overrides });
    assert.throws(check, error => error.message.startsWith(expected));
    write('.changeset/core.md', note('core'));
    if (importer === 'packages/core' && target === 'direct') check();
  });
}

test('coverage: a public importer needs its own release even beside a different package patch', t => {
  const lock = version => ({ lockfileVersion: '9.0', packages: {}, snapshots: {},
    importers: { '.': {}, 'packages/core': { dependencies: { shared: { version } } } } });
  const { write, note, check } = workspace(t, lock('1.0.0'));
  write('pnpm-lock.yaml', lock('1.0.1'));
  write('.changeset/internal.md', empty);
  write('.changeset/other.md', note('cli'));

  assert.throws(() => check(), /missing changeset: @fluojs\/core/);
});

for (const unowned of [false, true]) {
  test(`coverage: changed public resolution does not mask unowned lock entries (mixed: ${unowned})`, t => {
    const lock = (integrity, extra) => ({ lockfileVersion: '9.0',
      importers: { '.': {}, 'packages/core': { dependencies: { direct: { version: '1.0.0' } } } },
      packages: { 'direct@1.0.0': {}, 'indirect@1.0.0': { resolution: { integrity } }, ...(extra ? { 'unrelated@2.0.0': {} } : {}) },
      snapshots: { 'direct@1.0.0': { dependencies: { indirect: '1.0.0' } }, 'indirect@1.0.0': {} },
    });
    const { write, note, check } = workspace(t, lock('before', false));
    write('pnpm-lock.yaml', lock('after', unowned));
    write('.changeset/core.md', note('core'));

    if (unowned) assert.throws(check, /missing changeset: pnpm-lock\.yaml/);
    else check();
  });
}

test('coverage: shared compiler resolution includes build consumers and rejects unmapped importers', t => {
  const lock = (version, extra) => ({
    lockfileVersion: '9.0',
    importers: {
      '.': { devDependencies: { '@babel/core': { version: '8.0.0' } } },
      'packages/cli': { dependencies: { '@babel/core': { version: '8.0.0' } } },
      ...(extra ? { 'tooling/unknown': { dependencies: { '@babel/core': { version: '8.0.0' } } } } : {}),
    },
    packages: { '@babel/core@8.0.0': {}, 'helper@1.0.0': {}, 'helper@1.0.1': {} },
    snapshots: { '@babel/core@8.0.0': { dependencies: { helper: version } }, 'helper@1.0.0': {}, 'helper@1.0.1': {} },
  });
  for (const extra of [false, true]) {
    const { write, note, check, producers, declare, checkpoint } = workspace(t, lock('1.0.0', extra));
    producers.push({ id: 'workspace-build', owner: 'test', consumers: ['@fluojs/core'], inputs: [], definitions: {} });
    declare();
    checkpoint();
    write('pnpm-lock.yaml', lock('1.0.1', extra));
    write('.changeset/cli.md', note('cli'));

    if (!extra) assert.throws(check, { message: 'missing changeset: @fluojs/core' });
    write('.changeset/core.md', note('core'));
    if (extra) assert.throws(check, /missing changeset: pnpm-lock\.yaml/u);
    else check();
  }
});

test('coverage: root Babel manifest and lockfile changes require the same build consumers', t => {
  const lock = (specifier, version) => ({
    lockfileVersion: '9.0',
    importers: { '.': { devDependencies: { '@babel/core': { specifier, version } } } },
    packages: { [`@babel/core@${version}`]: {} },
    snapshots: { [`@babel/core@${version}`]: {} },
  });
  const { write, note, check, producers, declare, checkpoint, manifest, workspaceManifest } = workspace(t, lock('^8.0.0', '8.0.0'));
  const before = { ...workspaceManifest, devDependencies: { '@babel/core': '^8.0.0' } };
  const after = { ...workspaceManifest, devDependencies: { '@babel/core': '^8.1.0' } };
  producers.push({ id: 'workspace-build', owner: 'test', consumers: ['@fluojs/core', '@fluojs/cli'], inputs: [], definitions: {} });
  manifest('package.json', before);
  declare();
  checkpoint();

  manifest('package.json', after);
  declare();
  write('.changeset/core.md', note('core'));
  assert.throws(check, { message: 'missing changeset: @fluojs/cli' });
  write('pnpm-lock.yaml', lock('^8.1.0', '8.1.0'));
  assert.throws(check, { message: 'missing changeset: @fluojs/cli' });
  write('.changeset/cli.md', note('cli'));
  check();

  manifest('package.json', { ...after, scripts: { ...after.scripts, build: 'node build.mjs' } });
  declare();
  assert.throws(check, /missing changeset: package\.json/u);
});

test('coverage: root Babel declarations fail closed without a build consumer mapping', t => {
  const { write, note, check, declare, manifest, workspaceManifest } = workspace(t);
  manifest('package.json', { ...workspaceManifest, devDependencies: { '@babel/core': '^8.0.0' } });
  declare();
  for (const name of ['core', 'cli']) write(`.changeset/${name}.md`, note(name));

  assert.throws(check, /missing changeset: package\.json/u);
});

test('coverage: pinning root TypeScript in manifest and lockfile requires every build consumer', t => {
  const lock = specifier => ({
    lockfileVersion: '9.0',
    importers: { '.': { devDependencies: { typescript: { specifier, version: '6.0.2' } } } },
    packages: { 'typescript@6.0.2': {} },
    snapshots: { 'typescript@6.0.2': {} },
  });
  const { write, note, check, producers, declare, checkpoint, manifest, workspaceManifest } = workspace(t, lock('^6.0.2'));
  producers.push({ id: 'workspace-build', owner: 'test', consumers: ['@fluojs/core', '@fluojs/cli'], inputs: [], definitions: {} });
  manifest('package.json', { ...workspaceManifest, devDependencies: { typescript: '^6.0.2' } });
  declare();
  checkpoint();

  manifest('package.json', { ...workspaceManifest, devDependencies: { typescript: '6.0.2' } });
  declare();
  write('pnpm-lock.yaml', lock('6.0.2'));
  write('.changeset/core.md', note('core'));
  assert.throws(check, { message: 'missing changeset: @fluojs/cli' });
  write('.changeset/cli.md', note('cli'));
  check();
});

for (const covered of [false, true]) {
  test(`coverage: a newly declared public package needs its own note (covered: ${covered})`, t => {
    const { root, pkg, packages, write, note, manifest, declare, check } = workspace(t);
    mkdirSync(join(root, 'packages/new/src'), { recursive: true });
    manifest('packages/new/package.json', { ...pkg, name: '@fluojs/new' });
    write('packages/new/src/index.ts', 'export const version = 1;');
    packages.push({ name: '@fluojs/new', owner: 'test',
      inputs: [{ path: 'packages/new/src/', excludeTests: true }], nonProduction: [] });
    declare();
    write('.changeset/fix.md', note(covered ? 'new' : 'core'));

    if (covered) check();
    else assert.throws(check, /missing changeset: @fluojs\/new/);
  });
}

test('coverage: actual core patch and an empty companion cover a core change', t => {
  const { write, note, check } = workspace(t);
  write('packages/core/src/index.ts', 'export const version = 2;');
  write('.changeset/fix.md', note('core'));
  write('.changeset/internal.md', empty);

  check();
});

for (const mixed of [false, true]) {
  test(`coverage: consuming a release note covers version metadata only (source change: ${mixed})`, t => {
    const { root, pkg, write, check } = workspace(t);
    const filePath = 'packages/core/package.json';
    rmSync(join(root, '.changeset/pending.md'));
    write(filePath, { ...pkg, version: '1.0.1' });
    if (mixed) write('packages/core/src/index.ts', 'export const version = 2;');
    if (mixed) assert.throws(check, /missing changeset: @fluojs\/core/);
    else check();
  });
}

test('coverage: a consumed patch does not authorize an arbitrary version increase', t => {
  const { root, pkg, write, check } = workspace(t);
  rmSync(join(root, '.changeset/pending.md'));
  write('packages/core/package.json', { ...pkg, version: '1.1.0' });

  assert.throws(check, /missing changeset: @fluojs\/core/);
});

test('coverage: a generated CLI range does not exempt accompanying public manifest edits', t => {
  const { root, pkg, write, note, check, producers, declare, checkpoint } = workspace(t);
  const ranges = 'packages/cli/src/new/published-internal-dependencies.ts';
  mkdirSync(join(root, 'packages/cli/src/new'));
  write(ranges, 'export const ranges = { "@fluojs/core": "^1.0.0" };\n');
  producers.push({ id: 'cli-published-dependencies', owner: 'test', consumers: ['@fluojs/cli'],
    inputs: [{ path: 'packages/core/package.json', excludeTests: false }], definitions: {} });
  declare();
  checkpoint();
  rmSync(join(root, '.changeset/pending.md'));
  write('packages/core/package.json', { ...pkg, version: '1.0.1', description: 'New public description.' });
  write(ranges, 'export const ranges = { "@fluojs/core": "^1.0.1" };\n');

  assert.throws(check, { message: 'missing changeset: @fluojs/core' });
  write('.changeset/fix.md', note('core'));
  check();
  write(ranges, 'export const ranges = { "@fluojs/core": "^1.0.2" };\n');
  assert.throws(check, { message: 'missing changeset: @fluojs/cli' });
});

for (const extra of ['', '\n- Unrelated changelog change.\n']) {
  test(`coverage: initial generated public changelog must match the consumed note (extra entry: ${Boolean(extra)})`, t => {
    const { root, pkg, write, check } = workspace(t);
    rmSync(join(root, '.changeset/pending.md'));
    write('packages/core/package.json', { ...pkg, version: '1.0.1' });
    write('packages/core/CHANGELOG.md', '# @fluojs/core\n\n## [Unreleased]\n\n## 1.0.1\n\n### Patch Changes\n\n'
      + '- [#42](https://github.com/example/fluo/pull/42) [`abcdef0`](https://github.com/example/fluo/commit/abcdef0)'
      + ' Thanks [@contributor](https://github.com/contributor)! - Previous core fix.\n' + extra);

    if (extra) assert.throws(check, /missing changeset: @fluojs\/core/);
    else check();
  });
}
