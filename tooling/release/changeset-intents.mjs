import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const changesetPrefix = '.changeset/';

export function isChangesetPath(path) {
  if (!path.startsWith(changesetPrefix)) return false;
  const name = path.slice(changesetPrefix.length);
  return !name.startsWith('.') && !name.includes('/') && name.endsWith('.md') && !/^README\.md$/iu.test(name);
}

// Only the blank document produced by `changeset --empty` has no release intent.
export function parseChangesetReleaseIntents(contents, filePath) {
  const fail = reason => {
    throw new Error(`Changeset release lane check failed: ${filePath} ${reason}`);
  };
  // Leave the opening newline available to match the first closing delimiter of a two-line marker.
  const match = /^---(?=\r?\n)([\s\S]*?)\n\s*---(\s*(?:\n|$)[\s\S]*)$/u.exec(contents.replace(/^\uFEFF/u, ''));
  if (!match) fail('is missing YAML frontmatter.');
  const block = match[1];
  const body = match[2].trim();
  if (!block.trim() && !body) return [];

  let mapping;
  const { load } = require('js-yaml');
  try {
    mapping = load(block);
  } catch {
    fail('has invalid YAML.');
  }
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || !Object.keys(mapping).length) {
    fail('does not declare any package bump intent.');
  }
  if (!body) fail('is missing a release summary.');
  return Object.entries(mapping).map(([packageName, bump]) => {
    if (!/^@fluojs\/[\w.-]+$/u.test(packageName) || !['patch', 'minor', 'major'].includes(bump)) {
      fail('has an unsupported package name or release type.');
    }
    return { body, bump, packageName, filePath };
  });
}

export function collectChangesetReleaseIntents(directory, dependencies = {}) {
  const read = dependencies.readFileSync ?? readFileSync;
  const list = dependencies.readdirSync ?? readdirSync;
  if (!(dependencies.existsSync ?? existsSync)(directory)) return [];
  return list(directory).filter(name => isChangesetPath(`${changesetPrefix}${name}`)).sort().flatMap(name => {
    const path = join(directory, name);
    if (!dependencies.readFileSync && (lstatSync(path).mode & 0o170111) !== 0o100000) {
      throw new Error(`Changeset release lane check failed: invalid Changeset file ${path}`);
    }
    return parseChangesetReleaseIntents(read(path, 'utf8'), path);
  });
}
