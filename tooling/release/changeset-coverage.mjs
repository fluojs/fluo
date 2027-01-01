import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import {
  assertProductionInputsPreserved, consumerVisibleFromInputs, productionManifestDigest, productionOwners, readPackageProductionInputs,
} from '../governance/package-production-inputs.mjs';
import { isChangesetPath, parseChangesetReleaseIntents } from './changeset-intents.mjs';
import { dependencyInputImpacts } from './changeset-lockfile.mjs';
import { generatedMetadata } from './generated-version-metadata.mjs';

const internalFiles = new Set([
  'biome.json', '.oxlintrc.json', '.oxfmtrc.json', '.github/PULL_REQUEST_TEMPLATE.md',
  '.omo/omo.jsonc',
  'tooling/release/changeset-coverage.mjs', 'tooling/release/changeset-intents.mjs',
  'tooling/release/changeset-lockfile.mjs', 'tooling/release/generated-version-metadata.mjs',
  'tooling/release/verify-changeset-release-lane.mjs', 'tooling/release/verify-changeset-release-lane.test.ts',
]);

export function releaseGit(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  return (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: root, stdio: 'pipe', encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env,
  });
}

export function releaseRevision(git, ref) {
  const files = new Map();
  const changesetPaths = [];
  for (const row of git('ls-tree', '-rtz', ref).split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t');
    const path = row.slice(tab + 1);
    const entry = row.slice(0, tab);
    if (isChangesetPath(path)) {
      if (!entry.startsWith('100644 blob ')) throw new Error(`Expected regular Changeset: ${path}`);
      changesetPaths.push(path);
    }
    if (!entry.startsWith('040000 tree ')) files.set(path, entry);
  }
  const read = path => {
    const entry = files.get(path);
    if (!/^100(?:644|755) blob /u.test(entry ?? '')) throw new Error(`Expected regular file: ${path}`);
    return git('cat-file', 'blob', entry.split(' ')[2]);
  };
  return { files, read, changesetPaths };
}

function notesAt(revision, paths) {
  return new Map(paths.filter(path => revision.files.has(path))
    .map(path => [path, parseChangesetReleaseIntents(revision.read(path), path)]));
}

// Preserve the bump and body of the same new note: a fresh patch cannot
// make another, copied major eligible as evidence of a breaking change.
function originalChangesetIntents(before, added) {
  if (!added.length) return [];
  const normalized = body => body.replace(/\s+/gu, ' ');
  const previous = [...notesAt(before, before.changesetPaths).values()].flat();
  return added.filter(({ packageName, body }) => {
    const summary = normalized(body);
    return !previous.some(prior => {
      if (prior.packageName !== packageName) return false;
      const original = RegExp.escape(normalized(prior.body));
      const boundary = '[\\s*_~`]';
      return new RegExp(`(?:^|${boundary})${original}(?=$|${boundary})`, 'u').test(summary);
    });
  });
}

// Both coverage and coordinated migrations must take the path, package, bump
// and guidance from the same committed blob, never from a pending-note directory.
export function changesetIntentDelta(before, after) {
  const changed = after.changesetPaths.filter(path => before.files.get(path) !== after.files.get(path));
  const next = [...notesAt(after, changed)];
  const added = next.filter(([path]) => !before.files.has(path)).flatMap(([, intents]) => intents);
  return {
    changedIntents: next.flatMap(([, intents]) => intents),
    freshIntents: originalChangesetIntents(before, added),
  };
}

function releaseNotes(paths, before, after) {
  const notes = paths.filter(isChangesetPath);
  const removed = notesAt(before, notes.filter(path => !after.files.has(path)));
  const consumed = [...removed].map(([path, intents]) => ({
    id: path.slice('.changeset/'.length, -'.md'.length),
    releases: intents.map(({ packageName, bump }) => ({ name: packageName, type: bump })),
    summary: intents[0]?.body ?? '',
  }));
  const { exempt: generated, versions, cliRangeUpdates } = generatedMetadata(before, after, consumed);
  const unconsumed = new Set(consumed.flatMap(note => note.releases.map(item => item.name))
    .filter(name => !versions.has(name)));
  const { changedIntents, freshIntents } = changesetIntentDelta(before, after);
  const covered = new Set();
  for (const { packageName } of freshIntents) {
    if (!unconsumed.has(packageName)) covered.add(packageName);
  }
  return { covered, changedIntents, generated, cliRangeUpdates };
}

function publicOwners(path, snapshots, { before, after, cliRangeUpdates }) {
  const owners = new Set();
  const manifest = /^packages\/[^/]+\/package\.json$/u.test(path);
  const packageConfig = /^packages\/[^/]+\/tsconfig(?:\.build)?\.json$/u.test(path);
  const projection = revision => {
    if (!revision.files.has(path)) return null;
    const { name, version } = JSON.parse(revision.read(path));
    return [name, version];
  };
  // The CLI version-table producer reads only these fields from package manifests.
  const oldCliInput = manifest ? projection(before) : null;
  const newCliInput = manifest ? projection(after) : null;
  const sameCliInput = manifest && (isDeepStrictEqual(oldCliInput, newCliInput) ||
    (oldCliInput && newCliInput && oldCliInput[0] === newCliInput[0] && cliRangeUpdates.has(newCliInput[0])));
  for (const snapshot of snapshots) {
    if (!snapshot.files.includes(path)) continue;
    const pkg = snapshot.manifests.find(entry => path.startsWith(entry.packageJsonPath.slice(0, -'package.json'.length)));
    const workspaceDefinition = producer => producer.id === 'workspace-build' && !producer.inputs.length &&
      packageConfig && pkg && Object.hasOwn(producer.definitions, path);
    for (const name of productionOwners(path, snapshot, producer =>
      !workspaceDefinition(producer) && (!sameCliInput || producer.id !== 'cli-published-dependencies'))) {
      owners.add(name);
    }
    if (pkg && (snapshot.declaration.producers.some(workspaceDefinition) ||
        consumerVisibleFromInputs(path, { ...snapshot, declaration: { ...snapshot.declaration, producers: [] } }))) {
      owners.add(pkg.manifest.name);
    }
  }
  return owners;
}

function registeredPrivateManifest(path, revision, { declaration }) {
  const { manifests, nonProduction } = declaration;
  if (!Object.hasOwn(manifests, path)) return null;
  if (path !== 'package.json' && !nonProduction.some(rule => rule.testsOnly === false &&
      (rule.path === path || (rule.path.endsWith('/') && path.startsWith(rule.path))))) return null;
  const manifest = JSON.parse(revision.read(path));
  if (manifest.private !== true || productionManifestDigest(manifest) !== manifests[path]) return null;
  return manifest;
}

function isNonshippingPrivateDescription(path, revisions, snapshots) {
  if (path === 'package.json' || !revisions.every(revision => revision.files.get(path)?.startsWith('100644 blob '))) return false;
  const [previous, current] = revisions.map((revision, index) => registeredPrivateManifest(path, revision, snapshots[index]));
  if (!previous || !current) return false;
  const { description: oldDescription, ...before } = previous;
  const { description: newDescription, ...after } = current;
  return oldDescription !== newDescription && [oldDescription, newDescription].every(value =>
    value === undefined || typeof value === 'string') && isDeepStrictEqual(before, after);
}

function isNonshippingNodeTransition(path, revisions, snapshots) {
  const root = path === 'package.json';
  if (!root && !/^integration-apps\/[^/]+\/package\.json$/u.test(path)) return false;
  const mode = revisions[0].files.get(path)?.split(' ')[0];
  if ((mode !== '100644' && mode !== '100755') || !revisions[1].files.get(path)?.startsWith(`${mode} blob `)) return false;
  const [previous, current] = revisions.map((revision, index) => registeredPrivateManifest(path, revision, snapshots[index]));
  if (!previous || !current || (root && previous.name !== 'fluo')) return false;
  const node = previous.engines?.node;
  if ((node !== '>=24.0.0 <27' && node !== '>=24.11.0 <27') || current.engines?.node !== '^24.11.0 || ^26.0.0') return false;
  return isDeepStrictEqual(current, { ...previous, engines: { ...previous.engines, node: current.engines.node } });
}

/** Compare committed blobs only. Existing pending notes do not approve a new change. */
export function verifyChangesetCoverage(root, { base, head }) {
  const git = releaseGit(root);
  const before = releaseRevision(git, base);
  const after = releaseRevision(git, head);
  const paths = git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
  if (!paths.length) return;
  const snapshots = [readPackageProductionInputs(root, base, 'historical'), readPackageProductionInputs(root, head)];
  const [previous, current] = snapshots;
  assertProductionInputsPreserved(previous, current);

  const { covered, changedIntents, generated, cliRangeUpdates } = releaseNotes(paths, before, after);
  const names = new Set(current.declaration.packages.map(pkg => pkg.name));
  for (const { packageName } of changedIntents) {
    if (!names.has(packageName)) throw new Error(`Unknown public Changeset package: ${packageName}`);
  }
  const required = new Set();
  const unknown = new Set();
  const dependencyPaths = new Set();
  for (const path of paths) {
    if (generated.has(path)) continue;
    const owners = publicOwners(path, snapshots, { before, after, cliRangeUpdates });
    if (owners.size) {
      for (const owner of owners) required.add(owner);
      continue;
    }
    if (isChangesetPath(path)) continue;
    if (snapshots.every(snapshot => !snapshot.files.includes(path) || !consumerVisibleFromInputs(path, snapshot))) continue;
    if (isNonshippingPrivateDescription(path, [before, after], snapshots)) continue;
    if (isNonshippingNodeTransition(path, [before, after], snapshots)) continue;
    if (internalFiles.has(path)) continue;
    if ((path === 'package.json' || path === 'pnpm-lock.yaml') && before.files.has(path) && after.files.has(path)) {
      dependencyPaths.add(path);
    } else {
      unknown.add(path);
    }
  }
  for (const [path, { owners, unclassified }] of dependencyInputImpacts([before, after], snapshots, dependencyPaths)) {
    for (const owner of owners) required.add(owner);
    if (unclassified) unknown.add(path);
  }
  const missing = [...required].filter(name => !covered.has(name));
  if (missing.length || unknown.size) {
    throw new Error(`missing changeset: ${[...missing, ...unknown].join(', ')}${unknown.size ? ' (declare owners or nonshipping evidence for unclassified paths)' : ''}`);
  }
}
