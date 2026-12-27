import { dirname, isAbsolute } from 'node:path';
import { git } from '../issue-ownership-git.mjs';
import { requireEvidence } from './evidence.mjs';
import { gitFileVersion, watchInput } from './inputs.mjs';

// Leave '..' for the filesystem to resolve across symlink components.
const relativeTo = (base, path) => isAbsolute(path) ? path : `${base}/${path}`;
const environment = () => JSON.stringify([process.env.HOME, process.env.XDG_CONFIG_HOME]);

// The Git adapter disables system and global configuration, not the default
// per-user ignore file. Git resolves tilde expansion, includes and precedence.
export function watchVisibility(checkout) {
  watchInput(environment, 'Git environment', environment);
  const discover = () => git(checkout, ['config', '--includes', '--null', '--show-origin', '--path',
    '--get-regexp', '^(include(if\\..*)?\\.path|core\\.(excludesfile|attributesfile))$'], { allow: [0, 1] }).stdout;
  const query = discover();
  const entries = query.split('\0');
  requireEvidence(entries.pop() === '' && entries.length % 2 === 0 && !query.includes('\ufffd'), 'invalid Git inputs');
  let excluded;
  let attributes;
  let includes = false;
  for (let i = 0; i < entries.length; i += 2) {
    const origin = entries[i];
    const entry = entries[i + 1];
    const separator = entry.indexOf('\n');
    requireEvidence(origin.startsWith('file:') && separator > 0, 'unknown Git origin');
    const file = relativeTo(checkout, origin.slice(5));
    watchInput(file, 'Git config', gitFileVersion);
    const value = entry.slice(separator + 1);
    switch (entry.slice(0, separator)) {
      case 'core.excludesfile': excluded = value; break;
      case 'core.attributesfile': attributes = value; break;
      default:
        includes = true;
        watchInput(relativeTo(dirname(file), value), 'Git include', gitFileVersion);
    }
  }
  const home = process.env.XDG_CONFIG_HOME || (process.env.HOME && `${process.env.HOME}/.config`);
  const system = git(checkout, ['var', 'GIT_ATTR_SYSTEM'], { allow: [0, 1, 129] });
  const paths = [excluded ?? (home && `${home}/git/ignore`), attributes ?? (home && `${home}/git/attributes`),
    system.status === 129 ? '/etc/gitattributes' : system.stdout.trimEnd()];
  for (const path of paths) {
    if (path) { watchInput(relativeTo(checkout, path), 'Git visibility', gitFileVersion); }
  }
  // A nested include may have changed before its path was first known.
  if (includes) { requireEvidence(discover() === query, 'Git config changed during inspection'); }
}
