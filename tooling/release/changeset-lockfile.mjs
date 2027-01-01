import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(import.meta.url);
const localTools = new Set([
  '@biomejs/biome', 'oxlint', 'oxfmt',
  '@changesets/assemble-release-plan', '@changesets/config', 'js-yaml',
]);
const rootBuildTools = new Set([
  '@babel/cli', '@babel/core', '@babel/plugin-proposal-decorators', '@babel/preset-typescript', 'typescript',
]);
const local = Symbol('local tools');
const rootBuild = Symbol('workspace build');
const packageManagerLock = Symbol('package manager lock');
const packageName = /^(?:@[\w.-]+\/)?[\w.-]+$/u;
const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/u;

function takeRootBuildTools(devDependencies = {}) {
  const build = {};
  for (const name of rootBuildTools) {
    if (!Object.hasOwn(devDependencies, name)) continue;
    build[name] = devDependencies[name];
    delete devDependencies[name];
  }
  return build;
}

function workspaceBuildConsumers({ declaration }) {
  return declaration.producers.find(producer => producer.id === 'workspace-build')?.consumers ?? [];
}

function takeOverrides(section) {
  const overrides = section?.overrides;
  if (!overrides || Object.getPrototypeOf(overrides) !== Object.prototype) return new Map();
  delete section.overrides;
  return new Map(Object.entries(overrides));
}

function changedKeys(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(key => !isDeepStrictEqual(before.get(key), after.get(key)));
}

function splitRootManifest(revision) {
  const rest = JSON.parse(revision.read('package.json'));
  if (rest.private !== true) throw new Error('Expected a private workspace root');
  for (const key of ['lint', 'lint:fix', 'format', 'format:check']) delete rest.scripts?.[key];
  for (const name of localTools) delete rest.devDependencies?.[name];
  const build = takeRootBuildTools(rest.devDependencies);
  if (!Object.keys(rest.devDependencies ?? {}).length) delete rest.devDependencies;
  if (!Object.keys(rest.scripts ?? {}).length) delete rest.scripts;
  // A pnpm upgrade is a shared build input. Normalize only the settings
  // transferred to pnpm 12; every unrelated manifest field stays in rest.
  const modern = /^pnpm@12\.\d+\.\d+$/u.test(rest.packageManager);
  if (modern || /^pnpm@10\.\d+\.\d+$/u.test(rest.packageManager)) {
    build.packageManager = rest.packageManager;
    delete rest.packageManager;
  }
  if (modern && revision.files.has('pnpm-workspace.yaml') && !Object.hasOwn(rest, 'pnpm')) {
    const workspace = require('js-yaml').load(revision.read('pnpm-workspace.yaml'));
    const { allowBuilds, overrides } = workspace;
    if (allowBuilds && Object.values(allowBuilds).every(value => typeof value === 'boolean')) {
      rest.pnpm = { onlyBuiltDependencies: Object.keys(allowBuilds).filter(name => allowBuilds[name]) };
    }
    return { build, overrides: takeOverrides({ overrides }), rest };
  }
  const overrides = takeOverrides(rest.pnpm);
  if (overrides.size && !Object.keys(rest.pnpm).length) delete rest.pnpm;
  return { build, overrides, rest };
}

function rootManifestImpact(revisions, snapshots) {
  const [before, after] = revisions;
  const owners = new Set();
  let unclassified = !isDeepStrictEqual(before.rest, after.rest);
  if (!isDeepStrictEqual(before.build, after.build)) {
    for (const [index, { build }] of revisions.entries()) {
      if (!Object.keys(build).length) continue;
      const consumers = workspaceBuildConsumers(snapshots[index]);
      if (!consumers.length) unclassified = true;
      for (const consumer of consumers) owners.add(consumer);
    }
  }
  return { owners, unclassified };
}

function dependencies(entry, sections = ['dependencies', 'optionalDependencies', 'devDependencies']) {
  return sections.flatMap(section => Object.entries(entry[section] ?? {}));
}

function resolutionKey(name, reference) {
  if (typeof reference !== 'string') throw new Error('Unsupported dependency reference in pnpm lockfile');
  if (reference.startsWith('link:')) return null;
  if (reference.startsWith('npm:')) return reference.slice(4);
  return /^\d/u.test(reference) ? `${name}@${reference}` : reference;
}

function readLock(revision, snapshot, overrideCandidates) {
  const { loadAll } = require('js-yaml');
  let documents;
  try {
    documents = loadAll(revision.read('pnpm-lock.yaml'));
  } catch {
    throw new Error('Invalid pnpm lockfile YAML');
  }
  const lock = documents.pop();
  const records = new Map();
  if (documents.length) {
    const [manager] = documents;
    const pin = manager?.importers?.['.']?.packageManagerDependencies?.pnpm;
    const { packageManager } = JSON.parse(revision.read('package.json'));
    if (documents.length !== 1 || manager?.lockfileVersion !== '9.0' ||
        !/^pnpm@12\.\d+\.\d+$/u.test(packageManager) || packageManager !== `pnpm@${pin?.version}` ||
        pin.specifier !== pin.version || !manager.packages?.[packageManager] || !manager.snapshots?.[packageManager]) {
      throw new Error('Invalid pnpm package manager lock');
    }
    records.set(packageManagerLock, manager);
  }
  const { lockfileVersion, importers, packages, snapshots, ...settings } = lock ?? {};
  if (lockfileVersion !== '9.0' || !importers || !packages || !snapshots) {
    throw new Error('Unsupported pnpm lockfile format');
  }

  const overrides = takeOverrides(settings);
  const publicImporters = new Map(snapshot.manifests.map(({ packageJsonPath, manifest }) =>
    [packageJsonPath.slice(0, -'/package.json'.length), manifest.name]));
  const resolvedOverrides = new Map();
  const reach = new Map();
  const visit = (attribution, name, ref) => {
    const id = resolutionKey(name, ref);
    const pkg = id?.split('(')[0];
    if (overrideCandidates.has(name)) {
      const resolved = pkg && Object.hasOwn(packages, pkg) && Object.hasOwn(snapshots, id) ? pkg : null;
      if (!resolvedOverrides.has(name)) resolvedOverrides.set(name, new Map());
      const resolutions = resolvedOverrides.get(name);
      if (!resolutions.has(resolved)) resolutions.set(resolved, new Set());
      resolutions.get(resolved).add(attribution);
    }
    if (id === null) return;
    const key = `snapshots:${id}`;
    if (reach.get(key)?.has(attribution)) return;
    for (const record of [key, `packages:${pkg}`]) {
      if (!reach.has(record)) reach.set(record, new Set());
      reach.get(record).add(attribution);
    }
    for (const [dependency, reference] of dependencies(snapshots[id] ?? {})) {
      visit(attribution, dependency, reference);
    }
  };

  for (const [path, importer] of Object.entries(importers)) {
    for (const section of ['dependencies', 'optionalDependencies', 'devDependencies']) {
      for (const [name, { version }] of dependencies(importer, [section])) {
        let attribution = path;
        if (path === '.' && section === 'devDependencies') {
          if (localTools.has(name)) attribution = local;
          if (rootBuildTools.has(name)) attribution = rootBuild;
        }
        visit(attribution, name, version);
      }
    }
    const rest = structuredClone(importer);
    if (path === '.') {
      for (const name of localTools) delete rest.devDependencies?.[name];
      const build = takeRootBuildTools(rest.devDependencies);
      if (Object.keys(build).length) records.set(rootBuild, build);
      if (!Object.keys(rest.devDependencies ?? {}).length) delete rest.devDependencies;
    }
    if (path !== '.' || Object.keys(rest).length) records.set(`importers:${path}`, rest);
  }
  for (const [section, items] of Object.entries({ packages, snapshots, settings })) {
    for (const [id, value] of Object.entries(items)) records.set(`${section}:${id}`, value);
  }
  return { records, reach, overrides, resolvedOverrides, publicImporters, buildConsumers: workspaceBuildConsumers(snapshot) };
}

function importerConsumers(path, { publicImporters, buildConsumers }) {
  if (path === local) return [];
  if (path === rootBuild) return buildConsumers.length ? buildConsumers : null;
  const name = publicImporters.get(path);
  return name ? [name] : null;
}

/** An unrelated resolved graph change stays unowned even when a public importer also changes. */
function lockfileImpact(revisions) {
  const [before, after] = revisions;
  const owners = new Set();
  let unclassified = false;
  for (const key of changedKeys(before.records, after.records)) {
    let attributed = false;
    for (const revision of revisions) {
      const { records, reach } = revision;
      if (!records.has(key)) continue;
      const importers = key === rootBuild || key === packageManagerLock ? [rootBuild]
        : key.startsWith('importers:') ? [key.slice('importers:'.length)] : reach.get(key) ?? [];
      for (const path of importers) {
        attributed = true;
        const affected = importerConsumers(path, revision);
        if (!affected) unclassified = true;
        else for (const owner of affected) owners.add(owner);
      }
    }
    if (!attributed) unclassified = true;
  }
  return { owners, unclassified };
}

function overrideConsumers(name, manifests, locks) {
  if (!packageName.test(name)) return null;
  const owners = new Set();
  for (const [index, lock] of locks.entries()) {
    const pin = manifests[index].overrides.get(name);
    if (pin !== lock.overrides.get(name) ||
        (pin !== undefined && (typeof pin !== 'string' || !exactVersion.test(pin)))) return null;
    const resolutions = lock.resolvedOverrides.get(name);
    if (pin !== undefined && !resolutions?.size) return null;
    for (const [id, importers] of resolutions ?? []) {
      if (!id?.startsWith(`${name}@`) || (pin !== undefined && id !== `${name}@${pin}`)) return null;
      for (const importer of importers) {
        const consumers = importerConsumers(importer, lock);
        if (!consumers) return null;
        for (const owner of consumers) owners.add(owner);
      }
    }
  }
  return owners;
}

export function dependencyInputImpacts(revisions, snapshots, paths) {
  const impacts = new Map();
  const manifestPath = 'package.json';
  const lockPath = 'pnpm-lock.yaml';
  const manifests = paths.has(manifestPath) || paths.has(lockPath) ? revisions.map(splitRootManifest) : [];
  const manifestChanges = manifests.length ? changedKeys(manifests[0].overrides, manifests[1].overrides) : [];
  const candidates = new Set(manifestChanges);
  const locks = paths.has(lockPath) ? revisions.map((revision, index) =>
    readLock(revision, snapshots[index], candidates)) : [];
  const lockChanges = locks.length ? changedKeys(locks[0].overrides, locks[1].overrides) : [];

  if (paths.has(manifestPath)) impacts.set(manifestPath, rootManifestImpact(manifests, snapshots));
  if (locks.length) impacts.set(lockPath, lockfileImpact(locks));
  const proven = new Set();
  for (const name of lockChanges) {
    if (!candidates.has(name)) continue;
    // Only unqualified exact pins can be matched without interpreting pnpm selectors.
    const owners = overrideConsumers(name, manifests, locks);
    if (!owners) continue;
    proven.add(name);
    for (const owner of owners) impacts.get(lockPath).owners.add(owner);
  }
  const overridePath = paths.has(manifestPath) ? manifestPath : lockPath;
  for (const [path, changes] of [[overridePath, manifestChanges], [lockPath, lockChanges]]) {
    if (changes.some(name => !proven.has(name))) impacts.get(path).unclassified = true;
  }
  return impacts;
}
