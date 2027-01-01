import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { refreshStarterSnapshotVersions } from '../cli/starter-lockfile.mjs';
import { normalizePackageChangelog } from './package-changelog.mjs';

const require = createRequire(import.meta.url);
const workspaceManifest = /^(?:packages|integration-apps|tooling)\/[^/]+\/package\.json$/u;
const cliVersionsPath = 'packages/cli/src/new/published-internal-dependencies.ts';
const configPath = '.changeset/config.json';
const prePath = '.changeset/pre.json';
const whitespace = text => text.replace(/\s+/gu, ' ').trim();
const changelogText = text => whitespace(text.replace(/\[([\w./-]*#\d+)\]\(https?:\/\/[^)\s]+\/(?:issues|pull)\/\d+\)/gu, '$1'));
const githubLink = String.raw`\[[^\]]+\]\(https?:\/\/[^)\s]+\)`;
const attribution = new RegExp(
  String.raw`^(?:[0-9a-f]{7,40}: |(?:${githubLink}\s+)*(?:Thanks ${githubLink}(?:,\s+${githubLink})*!\s+)?-\s+)`, 'u',
);

export function withoutChangelogAttribution(entry) {
  return entry.replace(attribution, '');
}

function generatedChangelog(previous, current, { release, summaries, versions, packageJson }) {
  const lines = current.trimEnd().split('\n');
  const heading = `## ${release.newVersion}`;
  const start = lines.indexOf(heading);
  if (start < 1 || start !== lines.lastIndexOf(heading)) return false;
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const rest = [...lines.slice(0, start), ...(end === -1 ? [] : lines.slice(end))].join('\n');
  const history = text => text.replace(/\r?\n(?:\r?\n)+/gu, '\n\n').trimEnd();
  const prior = previous ?? `# ${release.name}\n`;
  const old = packageJson.private === true ? prior : normalizePackageChangelog(prior);
  if (history(rest) !== history(old)) return false;

  const entry = lines.slice(start + 1, end === -1 ? undefined : end);
  const entries = [];
  let bump;
  for (const line of entry) {
    const heading = /^### (Major|Minor|Patch) Changes$/u.exec(line);
    if (heading) bump = heading[1].toLowerCase();
    else if (line.startsWith('- ') && bump) entries.push({ bump, lines: [line.slice(2)] });
    else if (line.trim() && (!line.startsWith('  ') || !entries.length)) return false;
    else if (entries.length) entries.at(-1).lines.push(line);
  }
  const pending = [...summaries];
  for (const { bump, lines } of entries) {
    const raw = lines.join('\n');
    const text = changelogText(raw);
    const summary = changelogText(withoutChangelogAttribution(raw));
    const direct = pending.findIndex(note => note.bump === bump && (note.text === text || note.text === summary));
    if (direct !== -1) {
      pending.splice(direct, 1);
      continue;
    }
    if (bump !== 'patch' || !/^Updated dependencies\s*\[.*\]:?$/u.test(lines[0])) return false;
    for (const line of lines.slice(1).filter(item => item.trim())) {
      const dependency = /^ {2}- (@fluojs\/[\w.-]+)@(\S+)$/u.exec(line);
      if (!dependency || versions.get(dependency[1]) !== dependency[2] ||
          !(Object.hasOwn(packageJson.dependencies ?? {}, dependency[1]) ||
            Object.hasOwn(packageJson.peerDependencies ?? {}, dependency[1]))) return false;
    }
  }
  return pending.length === 0;
}

/** Rebuild the Changesets plan from consumed base notes; never run a changelog plug-in here. */
export function generatedMetadata(before, after, consumed) {
  const result = { exempt: new Set(), versions: new Map(), cliRangeUpdates: new Set() };
  const { exempt, versions, cliRangeUpdates } = result;
  if (!consumed.some(note => note.releases.length) || !before.files.has('package.json')) return result;
  if (![...before.files].some(([path, blob]) => workspaceManifest.test(path)
      && after.files.has(path) && after.files.get(path) !== blob)) return result;

  const assemble = require('@changesets/assemble-release-plan').default;
  const { parse } = require('@changesets/config');
  const packages = {
    root: { dir: '/', packageJson: JSON.parse(before.read('package.json')) },
    packages: [...before.files.keys()].filter(path => workspaceManifest.test(path))
      .map(path => ({ dir: `/${dirname(path)}`, packageJson: JSON.parse(before.read(path)) })),
  };
  const config = parse(before.files.has(configPath) ? JSON.parse(before.read(configPath)) : {}, packages);
  const pre = before.files.has(prePath) ? JSON.parse(before.read(prePath)) : undefined;
  const plan = assemble(consumed, packages, config, pre);
  const verified = [];
  for (const release of plan.releases) {
    if (release.type === 'none') continue;
    const { dir, packageJson } = packages.packages.find(pkg => pkg.packageJson.name === release.name);
    const file = `${dir.slice(1)}/package.json`;
    if (!after.files.has(file)) continue;
    const actual = JSON.parse(after.read(file));
    if (actual.name !== release.name || actual.version !== release.newVersion) continue;
    verified.push({ file, packageJson, release });
  }
  // A partially removed release plan does not authorize generated output.
  if (verified.length !== plan.releases.filter(item => item.type !== 'none').length) return result;
  for (const { release } of verified) versions.set(release.name, release.newVersion);

  for (const { file, packageJson, release } of verified) {
    const expected = { ...packageJson, version: release.newVersion };
    if (isDeepStrictEqual(JSON.parse(after.read(file)), expected)) exempt.add(file);
    const changelog = `${dirname(file)}/CHANGELOG.md`;
    if (after.files.has(changelog)) {
      const summaries = consumed.flatMap(note => note.releases.filter(item => item.name === release.name)
        .map(item => ({ bump: item.type, text: changelogText(note.summary
          .replace(/^\s*(?:(?:pr|pull(?: request)?|commit|author|user):).*/gimu, '')) })))
        .filter(note => note.text);
      const previous = before.files.has(changelog) ? before.read(changelog) : null;
      if (generatedChangelog(previous, after.read(changelog), { release, summaries, versions, packageJson })) exempt.add(changelog);
    }
  }

  if (before.files.has(cliVersionsPath) && after.files.has(cliVersionsPath)) {
    const updated = new Set();
    const expected = before.read(cliVersionsPath).replace(/"(@fluojs\/[\w.-]+)": "\^([^"]+)"/gu,
      (entry, name, oldVersion) => {
        const version = versions.get(name);
        if (!version || version === oldVersion) return entry;
        updated.add(name);
        return `"${name}": "^${version}"`;
      });
    if (after.read(cliVersionsPath) === expected) {
      exempt.add(cliVersionsPath);
      for (const name of updated) cliRangeUpdates.add(name);
    }
  }
  const publicManifests = packages.packages.filter(({ dir }) => dir.startsWith('/packages/'))
    .map(({ packageJson }) => ({ ...packageJson, version: versions.get(packageJson.name) ?? packageJson.version }));
  for (const path of before.files.keys()) {
    if (!/^tooling\/cli\/verification-locks\/starter-[\w-]+\.json$/u.test(path) ||
        !after.files.has(path) || after.files.get(path) === before.files.get(path)) continue;
    const expected = refreshStarterSnapshotVersions(JSON.parse(before.read(path)), publicManifests);
    if (isDeepStrictEqual(JSON.parse(after.read(path)), expected)) exempt.add(path);
  }
  return result;
}
