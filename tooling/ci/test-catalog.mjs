import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';

const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

// Discover candidates independently of the runners. Never pass this wider
// inventory to a test command: an unknown file needs an explicit owner.
function inventory(root, manifest, catalog) {
  const scripts = existsSync(join(root, 'package.json'))
    ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts : undefined;
  const owners = { ...manifest.testOwners };
  for (const task of manifest.tasks ?? []) {
    for (const { executable, argv } of task.commands) {
      if (executable === 'node' && argv.includes('--test') || executable === 'bun' && argv[0] === 'test') {
        (owners[executable === 'node' ? 'standalone' : 'bun'] ??= []).push(...argv.filter(arg => testFile.test(arg)));
      }
    }
  }
  const candidates = existsSync(join(root, '.git'))
    ? execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).split('\0')
    : globSync(['packages/**', 'apps/**', 'examples/**', 'tooling/**'], { cwd: root, exclude: ['**/node_modules/**'] });
  const files = candidates.filter(path => testFile.test(path) && !path.split('/').includes('node_modules')
    && !/^apps\/.*\/\.next\//u.test(path)
    && existsSync(join(root, path))).sort();
  const claimed = new Set(Object.values(catalog).flat());
  for (const file of claimed) {
    if (/^import\s+.*\sfrom\s+['"](?:node:test|bun:test|@playwright\/test)['"]/mu.test(readFileSync(join(root, file), 'utf8'))) {
      throw new TypeError(`unowned non-Vitest test in Vitest project: ${file}`);
    }
  }
  for (const [name, patterns] of Object.entries(owners)) {
    const selected = files.filter(file => !Object.hasOwn(manifest.separateTests ?? {}, file)
      && patterns.some(pattern => matchesGlob(file, pattern)));
    for (const file of selected) {
      if (claimed.has(file) && !manifest.intentionalOverlap?.[file]) {
        throw new TypeError(`duplicate test ownership: ${file}`);
      }
      claimed.add(file);
    }
    catalog[name] = selected;
  }
  for (const [script, name] of [['test:node', 'node'], ['test:node:v5', 'v5']]) {
    if (!scripts?.[script] && !scripts?.['verify:local']) continue;
    const [executable, mode, ...patterns] = scripts?.[script]?.split(/\s+/u) ?? [];
    if (executable !== 'node' || mode !== '--test' || patterns.some(path => !testFile.test(path))) {
      throw new TypeError(`invalid ${script} file selection`);
    }
    const expanded = patterns.flatMap(pattern => files.filter(file => matchesGlob(file, pattern))).sort();
    if (JSON.stringify(expanded) !== JSON.stringify(catalog[name])) {
      throw new TypeError(`${script} file selection differs from ownership`);
    }
  }
  for (const file of files) {
    if (!claimed.has(file) && !manifest.separateTests?.[file]) {
      throw new TypeError(`unowned test file: ${file}`);
    }
  }
  const template = join(root, 'packages/cli/src/new/templates/react-vite-ssr');
  catalog.generated = globSync(join(template, '**/*.{test,spec}.{ts,tsx}.ejs'))
    .map(path => relative(template, path).slice(0, -4)).sort();
  catalog.starters = globSync('tooling/cli/verification-locks/*.json', { cwd: root })
    .map(path => JSON.parse(readFileSync(join(root, path), 'utf8')).manifest.name).sort();
}

// Release readiness selects only Vitest projects. Verification also requires
// an owner for candidates outside those projects (including unclaimed specs).
export function readTestCatalog(root, changedFiles, identity, manifest = readManifest(root)) {
  const { testProjects } = manifest;
  const matches = (file, project) => project.include.some((pattern) => matchesGlob(file, pattern))
    && !project.exclude.some((pattern) => matchesGlob(file, pattern));
  const catalog = Object.fromEntries(Object.entries(testProjects).map(([name, project]) =>
    [name, globSync(project.include, { cwd: root, exclude: project.exclude }).sort()]));
  const retiredOwners = new Map();
  for (const [name, project] of Object.entries(testProjects)) {
    for (const file of changedFiles.filter((path) => matches(path, project))) {
      const owner = file.split('/').slice(0, 2).join('/');
      if (!retiredOwners.has(owner)) {
        const removedManifest = owner.startsWith('packages/')
          && !existsSync(join(root, owner, 'package.json'))
          && spawnSync('git', ['cat-file', '-e', `${identity.baseSha}:${owner}/package.json`], { cwd: root }).status === 0;
        // Only an authenticated retirement with no remaining active files can
        // retire its tests. Unknown owners and partial removals stay fail-closed.
        retiredOwners.set(owner, removedManifest && globSync(`${owner}/**`, { cwd: root })
          .filter((path) => statSync(join(root, path)).isFile())
          .every((path) => path.endsWith('.md')));
      }
      if (retiredOwners.get(owner)) continue;
      if (!catalog[name].some((path) => path.startsWith(`${owner}/`))) {
        throw new TypeError(`coverage-loss: ${owner} has no matching ${name} tests after changing ${file}`);
      }
    }
  }
  if (!catalog.apps.length) {
    const previous = spawnSync('git', ['ls-tree', '-r', '--name-only', '-z', identity.baseSha, '--', 'apps/'],
      { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (previous.status === 0) {
      const original = spawnSync('git', ['show', `${identity.baseSha}:tooling/ci/local-verification-manifest.json`],
        { cwd: root, encoding: 'utf8' });
      const previousProject = original.status === 0
        ? JSON.parse(original.stdout).testProjects?.apps ?? testProjects.apps : testProjects.apps;
      if (previous.stdout.split('\0').filter(Boolean).some((path) => matches(path, previousProject))) {
        throw new TypeError('coverage-loss: apps suite existed at the base source but is empty in target checkout');
      }
    }
  }
  return catalog;
}

function readManifest(root) {
  return JSON.parse(readFileSync(join(root, 'tooling/ci/local-verification-manifest.json'), 'utf8'));
}

export function readVerificationCatalog(root, changedFiles, identity) {
  const manifest = readManifest(root);
  const catalog = readTestCatalog(root, changedFiles, identity, manifest);
  inventory(root, manifest, catalog);
  return catalog;
}
