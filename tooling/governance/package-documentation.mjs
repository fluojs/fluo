import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { activeLinks } from '../docs/verify-guide-links.mjs';

export function readRepositoryText(path) {
  return readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');
}

// A topic edit triggers the same checks as a README edit, but does not by
// itself count as proof that a required README companion was updated.
export function packageDocumentationOwner(path) {
  const match = /^(packages\/[^/]+)\/docs\/.+\.md$/u.exec(path);
  if (!match) return path;
  return `${match[1]}/README${path.endsWith('.ko.md') ? '.ko' : ''}.md`;
}

// Source, link and snapshot checks need the physical file. Only package
// content checks follow the README -> localized index -> owner page route.
export function readGovernanceText(path) {
  return readPackageDocumentation(path, readRepositoryText);
}

export function readPackageDocumentation(path, readText) {
  const source = readText(path);
  const match = /^(packages\/[^/]+)\/(README(?:\.ko)?\.md)$/u.exec(path);
  if (!match) return source;

  const [, directory, name] = match;
  const indexLink = `./docs/${name}`;
  if (![...activeLinks(source)].includes(indexLink)) return source;

  const docs = `${directory}/docs/`;
  const index = readText(`${docs}${name}`);
  const owners = new Set();
  for (const link of activeLinks(index)) {
    const target = link.split(/[?#]/u)[0];
    if (
      !/^\.\/(?:[\w-]+\/)*[\w-]+(?:\.ko)?\.md$/u.test(target) ||
      target === `./${name}` ||
      target.endsWith('.ko.md') !== name.endsWith('.ko.md')
    ) {
      continue;
    }
    owners.add(`${docs}${target.slice(2)}`);
  }
  return [source, ...Array.from(owners, (owner) => readText(owner))].join('\n\n');
}
