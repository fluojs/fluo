import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { git } from '../issue-ownership-git.mjs';
import { requireEvidence } from './evidence.mjs';
import { gitFileVersion, watchInput } from './inputs.mjs';

// Scope, review and frozen patches must all include the same gitlinks,
// regardless of diff.ignoreSubmodules, submodule.*.ignore or diff.submodule.
export const evidenceDiff = Object.freeze(['--ignore-submodules=none', '--submodule=short',
  '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--full-index']);

// Keep the spelling Git followed as well as its destination. Normalizing
// ".." before crossing a symlink can select a different common directory.
function pointer(base, file, prefix) {
  const text = readFileSync(file, 'utf8').replace(/[\r\n]+$/u, '');
  const path = text.slice(prefix.length);
  requireEvidence(text.startsWith(prefix) && path && !path.includes('\ufffd'), 'invalid Git pointer');
  return isAbsolute(path) ? path : `${base}/${path}`;
}

// The marker and local configuration must already be under observation
// when Git first identifies the owner, not just when status runs later.
export function gitLayout(checkout) {
  const marker = join(checkout, '.git');
  watchInput(marker, 'origin marker', gitFileVersion);
  const entry = lstatSync(marker, { throwIfNoEntry: false });
  requireEvidence(entry?.isDirectory() || entry?.isFile(), 'invalid Git entry');
  const dir = entry.isFile() ? pointer(checkout, marker, 'gitdir: ') : marker;
  watchInput(dir, 'origin gitdir', gitFileVersion);
  const link = `${dir}/commondir`;
  watchInput(link, 'origin commondir', gitFileVersion);
  watchInput(`${dir}/gitdir`, 'origin backlink', gitFileVersion);
  const common = lstatSync(link, { throwIfNoEntry: false }) ? pointer(dir, link, '') : dir;
  watchInput(`${common}/config`, 'origin config', gitFileVersion);
  watchInput(`${dir}/config.worktree`, 'origin config', gitFileVersion);
  const paths = git(checkout, ['rev-parse', '--show-toplevel', '--path-format=absolute',
    '--absolute-git-dir', '--git-common-dir']).stdout.split('\n');
  requireEvidence(paths.length === 4 && paths[0] === checkout && paths[1] === realpathSync.native(dir)
    && paths[2] === realpathSync.native(common), 'checkout identity or origin mismatch');
  return { dir: paths[1], common: paths[2] };
}
