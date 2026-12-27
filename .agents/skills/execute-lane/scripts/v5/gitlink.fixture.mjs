import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureFor } from './attempt-fixture.mjs';

export function moduleLane(t, layout = 'attached', scope) {
  return fixtureFor(t, ['admit', 'publish', 'work'], {
    retryBudget: 1, checks: ['answer'], scope,
    prepareBase({ git, root, checkout }) {
      const seed = join(root, 'seed');
      const commit = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'seed'];
      const add = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q'];
      git('init', '-q', '-b', 'main', seed);
      writeFileSync(join(seed, 'answer'), 'right');
      writeFileSync(join(seed, '.gitignore'), 'cache/\n');
      git('-C', seed, 'add', 'answer', '.gitignore');
      git('-C', seed, ...commit);
      if (layout === 'nested') {
        const leaf = join(root, 'leaf');
        git('clone', '-q', '--local', seed, leaf);
        git('-C', seed, ...add, leaf, 'inner');
        git('-C', seed, ...commit);
      }
      git(...add, seed, 'library');
      if (layout === 'nested') {
        git('-C', 'library', '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init', 'inner');
      }
      if (layout === 'linked') {
        renameSync(join(checkout, 'library'), join(root, 'original'));
        git('-C', seed, 'worktree', 'add', '-q', '--detach', join(checkout, 'library'));
      }
    },
  });
}
