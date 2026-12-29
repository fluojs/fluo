import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'vitest';
import { checkInstalledOutputs, consumerRoot, preparedRoot } from '../ci/prepared-build.mjs';
import { resolveWorkspaceBuildOrder, withWorkspaceArtifactSnapshot } from '../scripts/run-workspace-build-closure.mjs';

// Managed readers use the entire frozen installation. Standalone tests still
// observe local edits and share only the existing per-artifact reader leases.
export function emittedPackage(testUrl, name, snapshotPackages = []) {
  const workspace = resolve(fileURLToPath(new URL('../../', import.meta.url)));
  const root = consumerRoot(workspace);
  const directory = join(root, relative(workspace, fileURLToPath(new URL('../', testUrl))));
  return {
    directory,
    root,
    consume(read) {
      return root === workspace ? withWorkspaceArtifactSnapshot([name, ...snapshotPackages], workspace, read) : read();
    },
  };
}

// Only the project setup owns local builds. Never fall back to writing from a
// worker, even if another consumer removed or changed an output after setup.
export function builtPackage(testUrl, name, snapshotPackages = []) {
  const source = emittedPackage(testUrl, name, snapshotPackages);
  const closure = new Set(
    [name, ...snapshotPackages].flatMap((target) => resolveWorkspaceBuildOrder(target, source.root)),
  );
  const directories = [...closure].map((target) => target.replace(/^@fluojs\//u, 'packages/'));
  if (source.root === preparedRoot) {
    // consumerRoot already authenticated the mounted inventory and its scope.
    const selected = JSON.parse(process.env.FLUO_VERIFIED_BUILD_DIRECTORIES);
    if (selected && directories.some((directory) => !selected.includes(directory))) {
      throw new Error(`Package outside prepared build: ${name}`);
    }
  } else {
    const inventory = inject('fluoPackageOutputs');
    if (!inventory) throw new Error(`Missing package setup for ${name}`);
    const files = inventory.filter((file) => directories.includes(file.path.split('/dist/')[0]));
    source.consume(() => checkInstalledOutputs(source.root, directories, files));
  }
  return source;
}
