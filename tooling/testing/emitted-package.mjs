import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { consumerRoot } from '../ci/prepared-build.mjs';
import { withWorkspaceArtifactSnapshot } from '../scripts/run-workspace-build-closure.mjs';

// Managed readers use the entire frozen installation. Standalone tests still
// observe local edits and share only the existing per-artifact reader leases.
export function emittedPackage(testUrl, name) {
  const workspace = resolve(fileURLToPath(new URL('../../', import.meta.url)));
  const root = consumerRoot(workspace);
  const directory = join(root, relative(workspace, fileURLToPath(new URL('../', testUrl))));
  return {
    directory,
    root,
    consume(read) {
      return root === workspace ? withWorkspaceArtifactSnapshot([name], workspace, read) : read();
    },
  };
}
