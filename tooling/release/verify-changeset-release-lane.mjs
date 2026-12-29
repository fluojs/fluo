import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGovernanceText } from '../governance/package-documentation.mjs';
import { narrowsStableNodeEngineRange, nodeEngineRangesIntersect } from './node-engine-range.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDirectory, '..', '..');
const defaultChangesetDirectory = join(repoRoot, '.changeset');
const cliReadmePath = join(repoRoot, 'packages', 'cli', 'README.md');
const allowedBumpsByLane = {
  prerelease: new Set(['patch', 'minor', 'major']),
  stable: new Set(['patch', 'minor', 'major']),
};
const validBumps = new Set(['patch', 'minor', 'major']);
const publicCliFeatureAdditionVerbs = /\b(adds?|added|allows?|allowed|introduces?|introduced|exposes?|exposed|supports?|supported|enables?|enabled|provides?|provided|implements?|implemented|ships?|shipped|expands?|expanded)\b/iu;
const nonBehaviorAdditionPhrases = /\b(adds?|added)\s+(?:(?:regression\s+)?(?:tests?|coverage|docs?|documentation)|(?:validation|guardrails?|checks?)\s+for)\b/giu;
const studioRouteKindInputContractNarrowing = /\breject(?:s|ed|ing)?\s+(?:previously\s+)?(?:tolerated\s+)?(?:unknown|unsupported|unrecognized)\s+(?:supplied\s+)?route\s+kind(?:s)?\b/iu;
const documentedCliSurfacePhraseMarkers = [
  {
    readme: /\b(?:generated|starter|template|lifecycle)\b/iu,
    release: /\b(?:generated\s+)?(?:project|projects|starter|starters|script|scripts|template|templates)\b|\bstarter\s+(?:contract|contracts|lifecycle|lifecycles|matrix|mode|modes|script|scripts|template|templates)\b|\blifecycle\s+(?:commands?|scripts?|workflows?)\b/iu,
  },
  {
    readme: /\binspect\b/iu,
    release: /\binspect\s+(?:artifact|artifacts|mode|modes|output|outputs|report|reports|snapshot|snapshots|workflow|workflows)\b/iu,
  },
  {
    readme: /\b(?:Public API|runCli|runNewCommand|runInspectCommand)\b/u,
    release: /\bprogrammatic\s+(?:api|apis|entry\s*point|entry\s*points|entrypoint|entrypoints|export|exports|surface|surfaces)\b|\b(?:runCli|runNewCommand|runInspectCommand)\b/u,
  },
];

function parseCliOptions(argv = process.argv.slice(2)) {
  let baseRef;
  let changesetDirectory = defaultChangesetDirectory;
  let lane = 'stable';

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === '--') {
      continue;
    }

    if (argument === '--changeset-dir') {
      changesetDirectory = resolve(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === '--base-ref') {
      baseRef = argv[index + 1];
      index += 1;
      continue;
    }

    if (argument.startsWith('--base-ref=')) {
      baseRef = argument.slice('--base-ref='.length);
      continue;
    }

    if (argument.startsWith('--changeset-dir=')) {
      changesetDirectory = resolve(argument.slice('--changeset-dir='.length));
      continue;
    }

    if (argument === '--lane') {
      lane = argv[index + 1];
      index += 1;
      continue;
    }

    if (argument.startsWith('--lane=')) {
      lane = argument.slice('--lane='.length);
      continue;
    }

    throw new Error(`Unknown option: ${argument}`);
  }

  return { baseRef, changesetDirectory, lane };
}

function runGit(args) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (result.status !== 0) {
    throw new Error(
      `Changeset release lane check failed: git ${args.join(' ')} exited with ${String(result.status ?? 1)}. ${(result.stderr ?? '').trim()}`,
    );
  }

  return result.stdout;
}

function changesetFilesInDirectory(changesetDirectory, dependencies = {}) {
  const { existsSync: pathExists = existsSync, readdirSync: readDirectory = readdirSync } = dependencies;

  if (!pathExists(changesetDirectory)) {
    return [];
  }

  return readDirectory(changesetDirectory)
    .filter((entry) => entry.endsWith('.md') && entry !== 'README.md')
    .sort()
    .map((entry) => join(changesetDirectory, entry));
}

function frontmatterBlock(contents, filePath) {
  const normalized = contents.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(normalized);

  if (!match) {
    throw new Error(`Changeset release lane check failed: ${filePath} is missing YAML frontmatter.`);
  }

  return match[1];
}

function changesetBody(contents) {
  const normalized = contents.replace(/^\uFEFF/, '');
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)([\s\S]*)$/u.exec(normalized);

  return match ? match[1].trim() : '';
}

function parseChangesetReleaseIntents(contents, filePath) {
  const block = frontmatterBlock(contents, filePath);
  const body = changesetBody(contents);
  const intents = [];

  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }

    const match = /^['"]?([^'"]+)['"]?\s*:\s*['"]?(patch|minor|major)['"]?\s*(?:#.*)?$/.exec(line);

    if (!match) {
      throw new Error(`Changeset release lane check failed: ${filePath} has unsupported frontmatter line: ${rawLine}`);
    }

    intents.push({ body, bump: match[2], packageName: match[1].trim() });
  }

  if (intents.length === 0) {
    throw new Error(`Changeset release lane check failed: ${filePath} does not declare any package bump intent.`);
  }

  return intents;
}

function collectChangesetReleaseIntents(changesetDirectory, dependencies = {}) {
  const { readFileSync: readFile = readFileSync } = dependencies;

  return changesetFilesInDirectory(changesetDirectory, dependencies).flatMap((filePath) =>
    parseChangesetReleaseIntents(readFile(filePath, 'utf8'), filePath).map((intent) => ({ ...intent, filePath })),
  );
}

function isAllZeroGitSha(value) {
  return /^0{40}$/.test(value);
}

function parsePackageManifestVersion(contents, source) {
  const manifest = JSON.parse(contents);

  if (typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
    throw new Error(`Changeset release lane check failed: ${source} must declare string name and version fields.`);
  }

  return { packageName: manifest.name, version: manifest.version };
}

function parseStableVersion(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);

  if (!match) {
    return null;
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function semverDelta(previousVersion, nextVersion) {
  const previous = parseStableVersion(previousVersion);
  const next = parseStableVersion(nextVersion);

  if (!previous || !next) {
    return null;
  }

  if (next.major > previous.major) {
    return 'major';
  }

  if (next.major === previous.major && next.minor > previous.minor) {
    return 'minor';
  }

  if (next.major === previous.major && next.minor === previous.minor && next.patch > previous.patch) {
    return 'patch';
  }

  return null;
}

function isMissingPathAtBaseRefError(error, baseRef, filePath) {
  if (!(error instanceof Error)) {
    return false;
  }

  const missingPathPattern = new RegExp(
    `path '${escapeRegexLiteral(filePath)}'.*(?:does not exist in|exists on disk, but not in) '${escapeRegexLiteral(baseRef)}'`,
    'u',
  );

  return missingPathPattern.test(error.message);
}

function collectPackageVersionDeltas(baseRef, dependencies = {}) {
  if (typeof baseRef !== 'string' || baseRef.length === 0 || isAllZeroGitSha(baseRef)) {
    return [];
  }

  const { readFileSync: readFile = readFileSync, runGit: git = runGit } = dependencies;
  const diffOutput = git(['diff', '--name-only', '--diff-filter=d', baseRef, '--', 'packages/*/package.json']);
  const packageJsonPaths = diffOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();

  return packageJsonPaths.flatMap((packageJsonPath) => {
    try {
      git(['cat-file', '-e', `${baseRef}:${packageJsonPath}`]);
    } catch (error) {
      if (isMissingPathAtBaseRefError(error, baseRef, packageJsonPath)) {
        return [];
      }

      throw error;
    }

    const previousContents = git(['show', `${baseRef}:${packageJsonPath}`]);
    const previous = parsePackageManifestVersion(previousContents, `${baseRef}:${packageJsonPath}`);
    const next = parsePackageManifestVersion(readFile(join(repoRoot, packageJsonPath), 'utf8'), packageJsonPath);
    const bump = semverDelta(previous.version, next.version);

    return bump
      ? [
          {
            bump,
            filePath: packageJsonPath,
            nextVersion: next.version,
            packageName: next.packageName,
            previousVersion: previous.version,
            source: 'generated',
          },
        ]
      : [];
  });
}

function parsePackageManifestNodeEngine(contents, source) {
  const manifest = JSON.parse(contents);

  if (typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
    throw new Error(`Changeset release lane check failed: ${source} must declare string name and version fields.`);
  }

  return {
    nodeEngineRange:
      manifest.engines !== null &&
      typeof manifest.engines === 'object' &&
      typeof manifest.engines.node === 'string'
        ? manifest.engines.node
        : null,
    packageName: manifest.name,
    version: manifest.version,
  };
}

function parseOfficialVersion(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.exec(version);

  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareOfficialVersions(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] < right[index] ? -1 : 1;
    }
  }

  return 0;
}

function publishedManifestTag(packageName, currentVersion, dependencies = {}) {
  const current = parseOfficialVersion(currentVersion);

  if (!current) {
    return null;
  }

  const { runGit: git = runGit } = dependencies;
  const prefix = `${packageName}@`;
  const candidates = git(['tag', '--merged', 'HEAD', '--list', `${packageName}@*`])
    .split(/\r?\n/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => ({ tag, version: parseOfficialVersion(tag.slice(prefix.length)) }))
    .filter((candidate) => candidate.version !== null && compareOfficialVersions(candidate.version, current) <= 0)
    .sort((left, right) => compareOfficialVersions(right.version, left.version));

  return candidates.at(0)?.tag ?? null;
}

function collectStableNodeEngineRangeNarrowings(baseRef, dependencies = {}) {
  if (typeof baseRef !== 'string' || baseRef.length === 0 || isAllZeroGitSha(baseRef)) {
    return [];
  }

  const { readFileSync: readFile = readFileSync, runGit: git = runGit } = dependencies;
  const packageJsonPaths = git(['diff', '--name-only', '--diff-filter=d', baseRef, '--', 'packages/*/package.json'])
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();

  return packageJsonPaths.flatMap((packageJsonPath) => {
    const next = parsePackageManifestNodeEngine(
      readFile(join(repoRoot, packageJsonPath), 'utf8'),
      packageJsonPath,
    );

    if (!next.packageName.startsWith('@fluojs/')) {
      return [];
    }

    if (!parseOfficialVersion(next.version)) {
      return [
        {
          filePath: packageJsonPath,
          nextEngineRange: next.nodeEngineRange,
          packageName: next.packageName,
          previousEngineRange: null,
          previousVersion: next.version,
          unparseableVersion: true,
        },
      ];
    }

    const tag = publishedManifestTag(next.packageName, next.version, dependencies);

    if (!tag) {
      return [];
    }

    const previous = parsePackageManifestNodeEngine(
      git(['show', `${tag}:${packageJsonPath}`]),
      `${tag}:${packageJsonPath}`,
    );

    return previous.packageName === next.packageName &&
      narrowsStableNodeEngineRange(
        previous.version,
        previous.nodeEngineRange,
        next.nodeEngineRange,
        next.version,
      )
      ? [
          {
            filePath: packageJsonPath,
            nextEngineRange: next.nodeEngineRange,
            nextVersion: next.version,
            packageName: next.packageName,
            previousEngineRange: previous.nodeEngineRange,
            previousVersion: previous.version,
          },
        ]
      : [];
  });
}

function collectMissingNodeEngineMigrationNotes(narrowings, intents) {
  return narrowings.flatMap((narrowing) => {
    const majorIntent = intents.find(
      (intent) => intent.packageName === narrowing.packageName && intent.bump === 'major',
    );

    return majorIntent && !hasConsumerNodeEngineMigrationGuidance(majorIntent.body, narrowing.nextEngineRange)
      ? [{ ...narrowing, filePath: majorIntent.filePath }]
      : [];
  });
}

function migrationGuidanceSection(body) {
  const match = /(?:^|\n)(?:Migration:|(?:#{1,6}\s*)?(?:consumer\s+)?(?:migration|upgrade)\s+(?:guide|guidance|notes?)\s*:?)\s*([\s\S]*?)(?=\n#{1,6}\s|\n\s*\n|$)/iu.exec(body);
  return match?.[1].trim() ?? '';
}

function hasConsumerNodeEngineMigrationGuidance(body, nextEngineRange) {
  const guidance = migrationGuidanceSection(body);
  const nodeVersionOrRange = String.raw`(?:v?\d+(?:\.\d+){0,2}|(?:>=|>|~|\^)\s*\d+(?:\.\d+){0,2}(?:\s*<\s*\d+(?:\.\d+){0,2})?)`;
  const removesNodeSupport = new RegExp(String.raw`\bNode(?:\.js)?\s+${nodeVersionOrRange}\s+(?:support\s+)?(?:is\s+)?(?:removed|dropped|unsupported|no\s+longer\s+supported)\b`, 'iu');
  const namesReplacementNodeVersion = new RegExp(String.raw`\b(?:upgrade|install|move|use)\b[\s\S]{0,120}\bNode(?:\.js)?\s+(${nodeVersionOrRange})`, 'iu');
  const replacement = namesReplacementNodeVersion.exec(guidance);

  return removesNodeSupport.test(guidance) &&
    replacement !== null &&
    nodeEngineRangesIntersect(replacement[1], nextEngineRange);
}

function hasGeneratedMajorMigrationEvidence(section) {
  return /(?:^|\n) {0,3}Migration:\s+\S/iu.test(section) ||
    /(?:^|\n) {0,3}(?:#{1,6}\s*)?(?:consumer\s+)?(?:migration|upgrade)\s+(?:guide|guidance|notes?)\s*:?\s*\n+ {0,3}\S/iu.test(section);
}

function hasUnpublishedMajorNodeEngineEvidence(narrowing, dependencies = {}) {
  const previous = parseOfficialVersion(narrowing.previousVersion);
  const next = parseOfficialVersion(narrowing.nextVersion ?? '');
  if (!previous || !next || next[0] <= previous[0]) {
    return false;
  }

  const { existsSync: pathExists = existsSync, readFileSync: readFile = readFileSync } = dependencies;
  const changelogPath = join(repoRoot, packageChangelogPathForPackageJson(narrowing.filePath));
  if (!pathExists(changelogPath)) {
    return false;
  }

  const changelog = readFile(changelogPath, 'utf8');
  return [...changelog.matchAll(/^## (\S+)$/gmu)].some(([, version]) => {
    const candidate = parseOfficialVersion(version);
    if (!candidate || candidate[0] <= previous[0] || candidate[1] !== 0 || candidate[2] !== 0 ||
      compareOfficialVersions(candidate, next) > 0) {
      return false;
    }
    const section = changelogSectionForVersion(changelog, version);
    return section !== null && /^### Major Changes$/mu.test(section) &&
      hasConsumerNodeEngineMigrationGuidance(section.replace(/^ {0,3}(?:- )?/gmu, ''), narrowing.nextEngineRange);
  });
}

function collectInvalidConsumedGeneratedMajorVersionDeltas(versionDeltas, dependencies = {}) {
  const { existsSync: pathExists = existsSync, readFileSync: readFile = readFileSync } = dependencies;

  return versionDeltas.flatMap((delta) => {
    if (
      delta.bump !== 'major' ||
      delta.source !== 'generated'
    ) {
      return [];
    }

    const changelogPath = packageChangelogPathForPackageJson(delta.filePath);
    const absoluteChangelogPath = join(repoRoot, changelogPath);

    if (!pathExists(absoluteChangelogPath)) {
      return [{ ...delta, changelogPath, reason: `missing ${changelogPath}` }];
    }

    const section = changelogSectionForVersion(readFile(absoluteChangelogPath, 'utf8'), delta.nextVersion);

    if (!section?.includes('### Major Changes')) {
      return [{ ...delta, changelogPath, reason: `missing major changelog section for ${delta.nextVersion}` }];
    }

    return hasGeneratedMajorMigrationEvidence(section)
      ? []
      : [{ ...delta, changelogPath, reason: 'missing generated consumer migration guidance' }];
  });
}

function packageChangelogPathForPackageJson(packageJsonPath) {
  return join(dirname(packageJsonPath), 'CHANGELOG.md');
}

function changelogSectionForVersion(changelog, version) {
  const matches = [...changelog.matchAll(new RegExp(`^## ${escapeRegexLiteral(version)}$`, 'gmu'))];
  if (matches.length !== 1 || matches[0].index === undefined) {
    return null;
  }

  const headingIndex = matches[0].index;
  const nextHeading = /^## /gmu;
  nextHeading.lastIndex = headingIndex + matches[0][0].length;
  const nextHeadingIndex = nextHeading.exec(changelog)?.index ?? -1;

  return nextHeadingIndex === -1 ? changelog.slice(headingIndex) : changelog.slice(headingIndex, nextHeadingIndex);
}

function changelogTopLevelEntries(section) {
  const entries = [];
  let currentEntry = [];

  for (const line of section.split('\n')) {
    if (line.startsWith('- ')) {
      if (currentEntry.length > 0) {
        entries.push(currentEntry.join('\n'));
      }

      currentEntry = [line];
      continue;
    }

    if (currentEntry.length > 0) {
      currentEntry.push(line);
    }
  }

  if (currentEntry.length > 0) {
    entries.push(currentEntry.join('\n'));
  }

  return entries.length > 0 ? entries : [section];
}

function collectDependencyOnlyMajorVersionDeltas(versionDeltas, dependencies = {}) {
  const { existsSync: pathExists = existsSync, readFileSync: readFile = readFileSync } = dependencies;

  return versionDeltas.flatMap((delta) => {
    if (delta.bump !== 'major') {
      return [];
    }

    const changelogPath = packageChangelogPathForPackageJson(delta.filePath);

    if (!pathExists(join(repoRoot, changelogPath))) {
      return [
        {
          ...delta,
          changelogPath,
          reason: `missing ${changelogPath}`,
        },
      ];
    }

    const section = changelogSectionForVersion(readFile(join(repoRoot, changelogPath), 'utf8'), delta.nextVersion);

    if (!section) {
      return [
        {
          ...delta,
          changelogPath,
          reason: `missing changelog section for ${delta.nextVersion}`,
        },
      ];
    }

    return section.includes('### Major Changes')
      ? []
      : [
          {
            ...delta,
            changelogPath,
            reason: 'major version delta only has dependency/patch changelog entries',
          },
        ];
  });
}

function normalizeReleaseText(text) {
  return String(text).replace(/\s+/gu, ' ').trim();
}

function escapeRegexLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function readDocumentedCliReadme(dependencies = {}) {
  if (typeof dependencies.readCliReadme === 'function') {
    return dependencies.readCliReadme(cliReadmePath);
  }

  return readGovernanceText('packages/cli/README.md');
}

function collectDocumentedCliSurfaceTerms(readme) {
  const terms = new Set();

  for (const match of readme.matchAll(/\bfluo\s+([a-z][a-z0-9:-]*)\b/giu)) {
    terms.add(`fluo ${match[1].toLowerCase()}`);
  }

  for (const match of readme.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/giu)) {
    terms.add(match[0].toLowerCase());
  }

  for (const match of readme.matchAll(/`([A-Za-z_$][\w$]+)(?:\([^`]*\))?`/gu)) {
    const identifier = match[1];

    if (/^(?:run[A-Z]|newUsage|inspectUsage|Cli|New|Generate|Inspect)/u.test(identifier)) {
      terms.add(identifier);
    }
  }

  return terms;
}

function documentedCliSurfaceTermPattern(term) {
  const escaped = escapeRegexLiteral(term).replace(/\\ /gu, '\\s+');

  if (term.startsWith('--')) {
    return new RegExp(`(^|[^\\w-])${escaped}(?=$|[^\\w-])`, 'iu');
  }

  if (term.startsWith('fluo ')) {
    return new RegExp(`\\b${escaped}\\b`, 'iu');
  }

  return new RegExp(`(^|[^\\w$])${escaped}(?=$|[^\\w$])`, 'u');
}

function describesReadmeDocumentedCliSurface(text, dependencies = {}) {
  const readme = readDocumentedCliReadme(dependencies);
  const terms = collectDocumentedCliSurfaceTerms(readme);

  return [...terms].some((term) => documentedCliSurfaceTermPattern(term).test(text)) ||
    documentedCliSurfacePhraseMarkers.some(({ readme: readmePattern, release }) => readmePattern.test(readme) && release.test(text));
}

function describesPublicCliFeatureAddition(text, dependencies = {}) {
  const normalized = normalizeReleaseText(text).replace(nonBehaviorAdditionPhrases, '');

  return publicCliFeatureAdditionVerbs.test(normalized) &&
    describesReadmeDocumentedCliSurface(normalized, dependencies);
}

function collectPatchCliFeatureDowngradesFromChangesets(intents, dependencies = {}) {
  return intents
    .filter(
      (intent) =>
        intent.packageName === '@fluojs/cli' &&
        intent.bump === 'patch' &&
        describesPublicCliFeatureAddition(intent.body, dependencies),
    )
    .map((intent) => ({
      filePath: intent.filePath,
      packageName: intent.packageName,
      releaseText: normalizeReleaseText(intent.body),
      source: 'changeset',
    }));
}

function collectPatchCliFeatureDowngradesFromVersionDeltas(versionDeltas, dependencies = {}) {
  const { existsSync: pathExists = existsSync, readFileSync: readFile = readFileSync } = dependencies;

  return versionDeltas.flatMap((delta) => {
    if (delta.packageName !== '@fluojs/cli' || delta.bump !== 'patch') {
      return [];
    }

    const changelogPath = packageChangelogPathForPackageJson(delta.filePath);
    const absoluteChangelogPath = join(repoRoot, changelogPath);

    if (!pathExists(absoluteChangelogPath)) {
      return [];
    }

    const section = changelogSectionForVersion(readFile(absoluteChangelogPath, 'utf8'), delta.nextVersion);

    const offendingEntry = section
      ? changelogTopLevelEntries(section).find((entry) => describesPublicCliFeatureAddition(entry, dependencies))
      : undefined;

    if (!offendingEntry) {
      return [];
    }

    return [
      {
        changelogPath,
        nextVersion: delta.nextVersion,
        packageName: delta.packageName,
        releaseText: normalizeReleaseText(offendingEntry),
        source: 'package-changelog',
      },
    ];
  });
}

function describesStudioRouteKindInputContractNarrowing(text) {
  return studioRouteKindInputContractNarrowing.test(normalizeReleaseText(text));
}

function collectPatchStudioRouteKindInputContractNarrowingsFromChangesets(intents) {
  return intents
    .filter(
      (intent) =>
        intent.packageName === '@fluojs/studio' &&
        intent.bump === 'patch' &&
        describesStudioRouteKindInputContractNarrowing(intent.body),
    )
    .map((intent) => ({
      filePath: intent.filePath,
      packageName: intent.packageName,
      releaseText: normalizeReleaseText(intent.body),
      source: 'changeset',
    }));
}

function collectPatchStudioRouteKindInputContractNarrowingsFromVersionDeltas(versionDeltas, dependencies = {}) {
  const { existsSync: pathExists = existsSync, readFileSync: readFile = readFileSync } = dependencies;

  return versionDeltas.flatMap((delta) => {
    if (delta.packageName !== '@fluojs/studio' || delta.bump !== 'patch') {
      return [];
    }

    const changelogPath = packageChangelogPathForPackageJson(delta.filePath);
    const absoluteChangelogPath = join(repoRoot, changelogPath);

    if (!pathExists(absoluteChangelogPath)) {
      return [];
    }

    const section = changelogSectionForVersion(readFile(absoluteChangelogPath, 'utf8'), delta.nextVersion);

    if (!section || !describesStudioRouteKindInputContractNarrowing(section)) {
      return [];
    }

    return [
      {
        changelogPath,
        nextVersion: delta.nextVersion,
        packageName: delta.packageName,
        releaseText: normalizeReleaseText(section),
        source: 'package-changelog',
      },
    ];
  });
}

function hasMajorReleaseIntent(intents, packageName) {
  return intents.some((intent) => intent.packageName === packageName && intent.bump === 'major');
}

function hasMajorVersionDelta(versionDeltas, packageName) {
  return versionDeltas.some((delta) => delta.packageName === packageName && delta.bump === 'major');
}

function collectCronRuntimeMajorCompatibilityBreaks(intents, versionDeltas) {
  const runtimePackageName = '@fluojs/runtime';
  const cronPackageName = '@fluojs/cron';
  const breaks = [];

  if (hasMajorReleaseIntent(intents, runtimePackageName) && !hasMajorReleaseIntent(intents, cronPackageName)) {
    breaks.push({
      cronPackageName,
      runtimePackageName,
      source: 'changeset',
    });
  }

  if (hasMajorVersionDelta(versionDeltas, runtimePackageName) && !hasMajorVersionDelta(versionDeltas, cronPackageName)) {
    breaks.push({
      cronPackageName,
      runtimePackageName,
      source: 'package version delta',
    });
  }

  return breaks;
}

export function verifyChangesetReleaseLane(options = {}, dependencies = {}) {
  const baseRef = options.baseRef;
  const changesetDirectory = options.changesetDirectory ?? defaultChangesetDirectory;
  const lane = options.lane ?? 'stable';
  const allowedBumps = allowedBumpsByLane[lane];

  if (!allowedBumps) {
    throw new Error(`Changeset release lane check failed: unknown lane "${lane}". Use "stable" or "prerelease".`);
  }

  const intents = collectChangesetReleaseIntents(changesetDirectory, dependencies);
  const versionDeltas = typeof dependencies.collectPackageVersionDeltas === 'function'
    ? dependencies.collectPackageVersionDeltas(baseRef)
    : collectPackageVersionDeltas(baseRef, dependencies);
  const disallowed = intents.filter((intent) => validBumps.has(intent.bump) && !allowedBumps.has(intent.bump));
  const disallowedVersionDeltas = versionDeltas.filter(
    (delta) => validBumps.has(delta.bump) && !allowedBumps.has(delta.bump),
  );
  const dependencyOnlyMajorVersionDeltas = typeof dependencies.collectDependencyOnlyMajorVersionDeltas === 'function'
    ? dependencies.collectDependencyOnlyMajorVersionDeltas(versionDeltas)
    : collectDependencyOnlyMajorVersionDeltas(versionDeltas, dependencies);
  const pendingDependencyOnlyMajorVersionDeltas = intents.length === 0
    ? dependencyOnlyMajorVersionDeltas.filter((delta) => delta.source !== 'generated')
    : dependencyOnlyMajorVersionDeltas;
  const invalidConsumedGeneratedMajorVersionDeltas = collectInvalidConsumedGeneratedMajorVersionDeltas(
    versionDeltas,
    dependencies,
  );
  const authorizedConsumedGeneratedMajorPackages = new Set(
    versionDeltas
      .filter((delta) => delta.bump === 'major' && delta.source === 'generated')
      .filter(
        (delta) =>
          !invalidConsumedGeneratedMajorVersionDeltas.some(
            (invalid) => invalid.packageName === delta.packageName && invalid.nextVersion === delta.nextVersion,
          ),
      )
      .map((delta) => delta.packageName),
  );
  const patchCliFeatureDowngrades = [
    ...collectPatchCliFeatureDowngradesFromChangesets(intents, dependencies),
    ...collectPatchCliFeatureDowngradesFromVersionDeltas(versionDeltas, dependencies),
  ];
  const patchStudioRouteKindInputContractNarrowings = [
    ...collectPatchStudioRouteKindInputContractNarrowingsFromChangesets(intents),
    ...collectPatchStudioRouteKindInputContractNarrowingsFromVersionDeltas(versionDeltas, dependencies),
  ];
  const cronRuntimeMajorCompatibilityBreaks = collectCronRuntimeMajorCompatibilityBreaks(intents, versionDeltas);
  const allStableNodeEngineRangeNarrowings = typeof dependencies.collectStableNodeEngineRangeNarrowings === 'function'
    ? dependencies.collectStableNodeEngineRangeNarrowings()
    : collectStableNodeEngineRangeNarrowings(baseRef, dependencies);
  const stableNodeEngineRangeNarrowings = allStableNodeEngineRangeNarrowings.filter(
    (narrowing) =>
      narrowing.unparseableVersion === true ||
      (!intents.some(
        (intent) => intent.packageName === narrowing.packageName && intent.bump === 'major',
      ) && !authorizedConsumedGeneratedMajorPackages.has(narrowing.packageName) &&
        !hasUnpublishedMajorNodeEngineEvidence(narrowing, dependencies)),
  );
  const missingNodeEngineMigrationNotes = collectMissingNodeEngineMigrationNotes(
    allStableNodeEngineRangeNarrowings,
    intents,
  );

  if (
    disallowed.length > 0 ||
    disallowedVersionDeltas.length > 0 ||
    pendingDependencyOnlyMajorVersionDeltas.length > 0 ||
    invalidConsumedGeneratedMajorVersionDeltas.length > 0 ||
    patchCliFeatureDowngrades.length > 0 ||
    patchStudioRouteKindInputContractNarrowings.length > 0 ||
    cronRuntimeMajorCompatibilityBreaks.length > 0 ||
    stableNodeEngineRangeNarrowings.length > 0 ||
    missingNodeEngineMigrationNotes.length > 0
  ) {
    const details = disallowed
      .map((intent) => `${intent.packageName}@${intent.bump} (${intent.filePath})`)
      .join('\n  - ');
    const versionDetails = pendingDependencyOnlyMajorVersionDeltas
      .map(
        (delta) =>
          `${delta.packageName}@${delta.bump} (${delta.previousVersion} -> ${delta.nextVersion}, ${delta.filePath})`,
      )
      .join('\n  - ');
    const sections = [
      details.length > 0 ? `changesets:\n  - ${details}` : '',
      versionDetails.length > 0 ? `package version deltas:\n  - ${versionDetails}` : '',
      pendingDependencyOnlyMajorVersionDeltas.length > 0
        ? `dependency-only major package version deltas:\n  - ${pendingDependencyOnlyMajorVersionDeltas
            .map(
              (delta) =>
                `${delta.packageName}@major (${delta.previousVersion} -> ${delta.nextVersion}, ${delta.filePath}, ${delta.changelogPath}: ${delta.reason})`,
            )
            .join('\n  - ')}`
        : '',
      invalidConsumedGeneratedMajorVersionDeltas.length > 0
        ? `consumed generated major package version deltas:\n  - ${invalidConsumedGeneratedMajorVersionDeltas
            .map(
              (delta) =>
                `${delta.packageName}@major (${delta.previousVersion} -> ${delta.nextVersion}, ${delta.filePath}, ${delta.changelogPath}: ${delta.reason})`,
            )
            .join('\n  - ')}`
        : '',
      patchCliFeatureDowngrades.length > 0
        ? `public CLI feature additions classified as patch:\n  - ${patchCliFeatureDowngrades
            .map((downgrade) => {
              const location = downgrade.source === 'changeset'
                ? downgrade.filePath
                : `${downgrade.changelogPath} ${downgrade.nextVersion}`;
              return `${downgrade.packageName}@patch (${location}): ${downgrade.releaseText}`;
            })
            .join('\n  - ')}`
        : '',
      patchStudioRouteKindInputContractNarrowings.length > 0
        ? `Studio route-kind input-contract narrowing classified as patch:\n  - ${patchStudioRouteKindInputContractNarrowings
            .map((narrowing) => {
              const location = narrowing.source === 'changeset'
                ? narrowing.filePath
                : `${narrowing.changelogPath} ${narrowing.nextVersion}`;
              return `${narrowing.packageName}@patch (${location}): ${narrowing.releaseText}`;
            })
            .join('\n  - ')}`
        : '',
      cronRuntimeMajorCompatibilityBreaks.length > 0
        ? `Cron releases must be major when mandatory Runtime releases major:\n  - ${cronRuntimeMajorCompatibilityBreaks
            .map((breakage) => `${breakage.cronPackageName} with ${breakage.runtimePackageName} (${breakage.source})`)
            .join('\n  - ')}`
        : '',
      stableNodeEngineRangeNarrowings.length > 0
        ? `stable Node engine range narrowings without a major changeset:\n  - ${stableNodeEngineRangeNarrowings
            .map(
              (narrowing) =>
                `${narrowing.packageName}@${narrowing.previousVersion} (${narrowing.previousEngineRange} -> ${narrowing.nextEngineRange}, ${narrowing.filePath})`,
            )
            .join('\n  - ')}`
        : '',
      missingNodeEngineMigrationNotes.length > 0
        ? `stable Node engine range narrowings missing consumer migration notes:\n  - ${missingNodeEngineMigrationNotes
            .map(
              (narrowing) =>
                `${narrowing.packageName}@${narrowing.previousVersion} (${narrowing.filePath}): add Migration: guidance or a structured Upgrade guidance section.`,
            )
            .join('\n  - ')}`
        : '',
    ].filter((section) => section.length > 0);

    throw new Error(
      `Changeset release lane check failed: the ${lane} lane only allows ${[...allowedBumps].join(', ')} changesets, package version bumps with matching major changelog evidence, public CLI feature additions classified as minor metadata, Studio route-kind input-contract narrowing classified as major metadata, and stable Node engine range narrowing with major metadata:\n${sections.join('\n')}`,
    );
  }

  return {
    allowedBumps: [...allowedBumps],
    checkedConsumedGeneratedMajorVersionDeltas: invalidConsumedGeneratedMajorVersionDeltas,
    checkedDependencyOnlyMajorVersionDeltas: pendingDependencyOnlyMajorVersionDeltas,
    checkedIntents: intents,
    checkedPatchCliFeatureDowngrades: patchCliFeatureDowngrades,
    checkedPatchStudioRouteKindInputContractNarrowings: patchStudioRouteKindInputContractNarrowings,
    checkedCronRuntimeMajorCompatibilityBreaks: cronRuntimeMajorCompatibilityBreaks,
    checkedStableNodeEngineRangeNarrowings: stableNodeEngineRangeNarrowings,
    checkedVersionDeltas: versionDeltas,
    lane,
  };
}

export function main(argv = process.argv.slice(2)) {
  const options = parseCliOptions(argv);
  const result = verifyChangesetReleaseLane(options);

  console.log(
    `Changeset release lane check passed for ${result.lane}: ${String(result.checkedIntents.length)} pending package bump intent(s), ${String(result.checkedVersionDeltas.length)} package version delta(s).`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
