import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { activeLinks, markdownAnchors, verifyGuideLinks } from './verify-guide-links.mjs';

async function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(target)));
    else files.push(target);
  }
  return files;
}

function resolveLocalLink(root, file, link) {
  let href;
  let fragment;
  try {
    href = decodeURIComponent(link.split(/[?#]/u)[0]);
    fragment = link.includes('#') ? decodeURIComponent(link.slice(link.indexOf('#') + 1)) : '';
  } catch (error) {
    if (error instanceof URIError) return;
    throw error;
  }
  if (!href) return { target: file, fragment };
  if (path.isAbsolute(href) || href.includes('\0')) return;
  const target = path.resolve(root, path.dirname(file), href);
  if (!target.startsWith(`${root}${path.sep}`)) return;
  const entry = lstatSync(target, { throwIfNoEntry: false });
  // GitHub also renders links to package, example and source directories.
  if (entry?.isFile() || (entry?.isDirectory() && !target.endsWith('.md'))) {
    return { target: path.relative(root, target), fragment };
  }
}

async function verifyNavigation(root, name, prefix) {
  const issues = [];
  const warnings = [];
  const anchors = new Map();
  const docs = path.join(root, prefix, 'docs');
  const topics = new Set();
  for (const file of await filesUnder(docs)) {
    if (file.endsWith('.md')) {
      topics.add(path.relative(root, file).replace(/(?:\.ko)?\.md$/u, ''));
    }
  }
  const readme = path.join(prefix, 'README');
  const index = path.join(prefix, 'docs', 'README');
  const hasDocs = existsSync(docs);
  topics.delete(index);
  const pages = hasDocs ? [readme, index, ...topics] : [readme];
  for (const suffix of ['.md', '.ko.md']) {
    for (const page of pages) {
      const file = page + suffix;
      const source = path.join(root, file);
      const location = { package: name, path: file };
      if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) {
        issues.push({ code: 'missing-package-doc', ...location });
        continue;
      }
      const markdown = await readFile(source, 'utf8');
      if (page === readme) {
        const lines = markdown.replace(/\n$/u, '').split('\n').length;
        if (lines > 250) {
          warnings.push({ code: 'long-package-doc', ...location, lines });
        }
      }
      const links = new Set();
      for (const link of activeLinks(markdown)) {
        if (/^[a-z][a-z0-9+.-]*:/iu.test(link)) continue;
        const resolved = resolveLocalLink(root, file, link);
        if (!resolved) {
          issues.push({ code: 'invalid-package-doc-link', ...location, link });
          continue;
        }
        const { target, fragment } = resolved;
        links.add(target);
        if (fragment && /\.md$/iu.test(target)) {
          if (!anchors.has(target)) {
            const content = target === file ? markdown : await readFile(path.join(root, target), 'utf8');
            anchors.set(target, markdownAnchors(content));
          }
          if (!anchors.get(target).has(fragment)) {
            issues.push({ code: 'missing-package-doc-fragment', ...location, link });
          }
        }
      }
      if (!hasDocs) continue;
      const required = page === index ? topics : [index];
      for (const target of required) {
        if (!links.has(target + suffix)) {
          issues.push({ code: 'missing-package-doc-link', ...location, target: target + suffix });
        }
      }
    }
  }
  return { issues, warnings };
}

export async function verifyPackageGuides(repoRoot, { changedFiles = [] } = {}) {
  const root = path.resolve(repoRoot);
  const issues = [];
  const warnings = [];
  const packages = new Map();
  const packageRoot = path.join(root, 'packages');
  for (const entry of await readdir(packageRoot, { withFileTypes: true })) {
    const manifestPath = path.join(packageRoot, entry.name, 'package.json');
    if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.name?.startsWith('@fluojs/') && manifest.private !== true) {
      packages.set(manifest.name, `packages/${entry.name}/`);
    }
  }

  // Page identities are relative to fluo-docs; source and test evidence belongs to this checkout.
  const pages = new Set();
  const evidence = new Map();
  const fixtureRoot = path.join(root, 'tooling/docs/fixtures/package-guides');
  for (const file of await filesUnder(fixtureRoot)) {
    if (path.basename(file) !== 'evidence.json') continue;
    const entries = JSON.parse(await readFile(file, 'utf8'));
    for (const [name, item] of Object.entries(entries)) {
      if (evidence.has(name)) issues.push({ code: 'duplicate-evidence', package: name });
      if (!packages.has(name)) issues.push({ code: 'unknown-package', package: name, path: file });
      if (item?.page) {
        if (pages.has(item.page)) issues.push({ code: 'duplicate-guide', package: name, path: item.page });
        pages.add(item.page);
      }
      evidence.set(name, item);
    }
  }

  const affected = [];
  for (const [name, prefix] of packages) {
    const navigation = await verifyNavigation(root, name, prefix);
    issues.push(...navigation.issues);
    warnings.push(...navigation.warnings);
    const item = evidence.get(name);
    const page = item?.page;
    if (!page) {
      issues.push({ code: 'missing-guide', package: name });
      continue;
    }
    const slug = path.posix.basename(prefix);
    const route =
      name === '@fluojs/di'
        ? 'fundamentals/dependency-injection'
        : `packages/${name === '@fluojs/socket.io' ? 'socket-io' : slug}`;
    if (page !== `apps/docs/content/docs/${route}.mdx`) issues.push({ code: 'evidence-page-mismatch', package: name });
    const fields = ['sources', 'tests', 'compositions', 'verifiedCommands'];
    if (
      !item ||
      fields.some(
        (field) =>
          !Array.isArray(item[field]) ||
          item[field].length === 0 ||
          item[field].some((value) => typeof value !== 'string' || value.trim() === ''),
      )
    ) {
      issues.push({ code: 'incomplete-evidence', package: name });
    } else {
      for (const source of [...item.sources, ...item.tests]) {
        const absolute = path.resolve(root, source);
        if (!absolute.startsWith(`${root}${path.sep}`) || !lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) {
          issues.push({ code: 'missing-evidence-path', package: name, path: source });
        }
      }
      if (!item.sources.some((source) => source.startsWith(prefix))) {
        issues.push({ code: 'missing-package-source', package: name });
      }
    }
    if (changedFiles.some((file) => file.startsWith(prefix))) {
      affected.push({ package: name, page });
    }
  }
  return { packages: packages.size, guides: pages.size, affected, issues, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  verifyGuideLinks((file) => readFileSync(path.join(root, file), 'utf8'));
  const result = await verifyPackageGuides(root, { changedFiles: process.argv.slice(2) });
  for (const entry of result.affected) {
    console.log(`DOCS_IMPACT ${entry.package} https://github.com/fluojs/fluo-docs/blob/main/${entry.page}`);
  }
  for (const warning of result.warnings) console.warn(JSON.stringify(warning));
  for (const issue of result.issues) console.error(JSON.stringify(issue));
  if (result.issues.length) process.exitCode = 1;
  else console.log(`Package guide coverage passed: ${result.packages} packages, ${result.guides} guides.`);
}
