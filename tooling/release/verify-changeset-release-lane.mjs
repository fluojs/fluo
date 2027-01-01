import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGovernanceText } from '../governance/package-documentation.mjs';
import { changesetIntentDelta, releaseGit, releaseRevision, verifyChangesetCoverage } from './changeset-coverage.mjs';
import { collectChangesetReleaseIntents } from './changeset-intents.mjs';
import { narrowsStableNodeEngineRange, nodeEngineRangesIntersect } from './node-engine-range.mjs';
import { publicWorkspacePackageNames } from './release-intents.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDirectory, '..', '..');
const defaultChangesetDirectory = join(repoRoot, '.changeset');
const cliReadmePath = join(repoRoot, 'packages', 'cli', 'README.md');
const coordinatedNodeRange = '^24.11.0 || ^26.0.0';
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
  const result = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  });

  if (result.status !== 0) {
    throw new Error(
      `Changeset release lane check failed: git ${args.join(' ')} exited with ${String(result.status ?? 1)}. ${(result.stderr ?? '').trim()}`,
    );
  }

  return result.stdout;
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
  const head = dependencies.head ? [dependencies.head] : [];
  const diffOutput = git(['diff', '--name-only', '--diff-filter=d', baseRef, ...head, '--', 'packages/*/package.json']);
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
  const candidates = git(['tag', '--merged', dependencies.head ?? 'HEAD', '--list', `${packageName}@*`])
    .split(/\r?\n/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => ({ tag, version: parseOfficialVersion(tag.slice(prefix.length)) }))
    .filter((candidate) => candidate.version !== null && compareOfficialVersions(candidate.version, current) <= 0)
    .sort((left, right) => compareOfficialVersions(right.version, left.version));

  return candidates.at(0)?.tag ?? null;
}

// Only the coordinated policy transition changes the documented Node support
// of packages with no engine. Ordinary root edits and version PRs do not.
function coordinatedNodeNarrowings(baseRef, { head = 'HEAD', runGit: git = runGit }) {
  const after = releaseRevision((...args) => git(args), head);
  const next = JSON.parse(after.read('package.json'));
  if (next.name !== 'fluo' || next.private !== true || next.engines?.node !== coordinatedNodeRange) return [];
  const before = releaseRevision((...args) => git(args), baseRef);
  if (!before.files.has('package.json')) return [];
  const previous = JSON.parse(before.read('package.json'));
  if (previous.name !== 'fluo' || previous.private !== true || previous.engines?.node !== '>=24.11.0 <27') return [];

  const manifests = [...before.files.keys()]
    .filter(path => /^packages\/[^/]+\/package\.json$/u.test(path))
    .map(packageJsonPath => ({ packageJsonPath, manifest: JSON.parse(before.read(packageJsonPath)) }));
  const supported = new Set(publicWorkspacePackageNames(manifests));
  supported.delete('@fluojs/platform-bun');
  supported.delete('@fluojs/platform-cloudflare-workers');
  const { freshIntents } = changesetIntentDelta(before, after);
  const majors = freshIntents.filter(intent => intent.bump === 'major');
  return manifests.flatMap(({ packageJsonPath, manifest }) => {
    const previousEngineRange = manifest.engines?.node ?? '>=24.0.0 <27';
    if (!supported.has(manifest.name) ||
        !narrowsStableNodeEngineRange(manifest.version, previousEngineRange, next.engines.node)) return [];
    return [{
      filePath: packageJsonPath,
      packageName: manifest.name,
      previousVersion: manifest.version,
      previousEngineRange,
      nextEngineRange: next.engines.node,
      policyMajors: majors.filter(intent => intent.packageName === manifest.name),
    }];
  });
}

function collectStableNodeEngineRangeNarrowings(baseRef, dependencies, lane) {
  if (typeof baseRef !== 'string' || baseRef.length === 0 || isAllZeroGitSha(baseRef)) {
    return [];
  }

  const { readFileSync: readFile = readFileSync, runGit: git = runGit } = dependencies;
  const head = dependencies.head ? [dependencies.head] : [];
  const packageJsonPaths = git(['diff', '--name-only', '--diff-filter=d', baseRef, ...head, '--', 'packages/*/package.json', 'package.json'])
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();

  const policy = lane === 'stable' && packageJsonPaths.includes('package.json')
    ? coordinatedNodeNarrowings(baseRef, dependencies)
    : [];
  const published = packageJsonPaths.flatMap((packageJsonPath) => {
    if (packageJsonPath === 'package.json') return [];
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

  // A published narrowing and the policy can describe the same change. Keep
  // the published baseline, but check it once against the policy's fresh notes.
  const remaining = new Map(policy.map(item => [item.filePath, item]));
  const requirements = published.map(item => {
    const planned = remaining.get(item.filePath);
    if (!planned || item.unparseableVersion || planned.packageName !== item.packageName ||
        planned.nextEngineRange !== item.nextEngineRange) return item;
    remaining.delete(item.filePath);
    return { ...item, policyMajors: planned.policyMajors };
  });

  // The tag establishes a published support loss. Only a *new* narrowing in
  // the committed diff needs fresh evidence: version PRs and later edits can
  // still differ from that tag while retaining the engine already in the base.
  const ordinary = requirements.filter(item => !item.policyMajors && !item.unparseableVersion);
  if (lane === 'stable' && dependencies.head && ordinary.length) {
    const revision = ref => releaseRevision((...args) => git(args), ref);
    const before = revision(baseRef);
    let freshIntents;
    for (const item of ordinary) {
      const base = before.files.has(item.filePath)
        ? parsePackageManifestNodeEngine(before.read(item.filePath), `${baseRef}:${item.filePath}`)
        : null;
      if (base?.packageName === item.packageName &&
          !narrowsStableNodeEngineRange(item.previousVersion, base.nodeEngineRange, item.nextEngineRange, item.nextVersion)) continue;
      freshIntents ??= changesetIntentDelta(before, revision(dependencies.head)).freshIntents;
      item.publishedMajors = freshIntents.filter(intent => intent.packageName === item.packageName && intent.bump === 'major');
    }
  }
  return [...requirements, ...remaining.values()];
}

function collectMissingNodeEngineMigrationNotes(narrowings, intents) {
  return narrowings.flatMap((narrowing) => {
    const majors = narrowing.policyMajors ?? narrowing.publishedMajors ?? intents.filter(
      (intent) => intent.packageName === narrowing.packageName && intent.bump === 'major',
    );
    if (!majors.length) return [];
    if (narrowing.publishedMajors !== undefined) {
      const declarations = majors.filter(intent => nodeField.test(intent.body));
      const note = declarations[0] ?? majors[0];
      const problem = declarations.length > 1
        ? 'declare the Node migration in only one fresh major Changeset'
        : nodeDeclarationProblem(note.body, narrowing);
      return problem ? [{ ...narrowing, filePath: note.filePath, problem }] : [];
    }
    // Only the root transition supplies policyMajors, even when a package narrows to the same range.
    const valid = narrowing.policyMajors !== undefined
      ? majors.some(intent => hasCoordinatedNodeGuidance(intent.body, narrowing))
      : majors.some(intent => nodeField.test(intent.body)
        ? !nodeDeclarationProblem(intent.body, narrowing)
        : hasLegacyNodeGuidance(intent.body, narrowing.nextEngineRange));
    return valid ? [] : [{ ...narrowing, filePath: majors[0].filePath }];
  });
}

function migrationGuidanceSection(body) {
  const match = /(?:^|\n)(?:Migration:|(?:#{1,6}\s*)?(?:consumer\s+)?(?:migration|upgrade)\s+(?:guide|guidance|notes?)\s*:?)\s*([\s\S]*?)(?=\n#{1,6}\s|\n\s*\n|$)/iu.exec(body);
  return match?.[1].trim() ?? '';
}

// The coordinated notes use a standalone directive, not a search through prose.
// Parse the entire field before comparing sets. A sentence-ending full stop
// or a follow-up such as ", then reinstall." is not part of the version.
function hasCoordinatedNodeGuidance(body, { previousVersion, nextEngineRange }) {
  const guidance = migrationGuidanceSection(body).replace(/\s+/gu, ' ');
  const prefix = 'Node.js 25 support is removed. Use Node.js ';
  if (!guidance.startsWith(prefix)) return false;

  const replacement = guidance.slice(prefix.length).replace(/(?:[,;] then [a-z ]+)?[.,;!]?$/iu, '');
  const arm = /^(?:\^?\d+\.\d+\.\d+|>=\d+\.\d+\.\d+ <\d+(?:\.\d+\.\d+)?)$/u;
  if (!replacement.split('||').every(value => arm.test(value.trim()))) return false;

  // For an Official package, applying the policy to the recommendation must
  // remove no version from it. Intersection alone would allow a Node 25 arm.
  return !narrowsStableNodeEngineRange(previousVersion, replacement, nextEngineRange);
}

const nodeField = /^[ \t]*Node-(?:Removed|Replacement)[ \t]*:/imu;
const declarationHelp = 'start the first paragraph with Migration:, Node-Removed: <range> and Node-Replacement: <range> on separate lines';

// Stable versions are discrete. Membership changes only at a written version
// or its next patch/minor/major prefix (including implicit caret/tilde bounds).
// These points partition the whole domain, including the final unbounded tail.
function stableNodeSets(ranges) {
  const points = new Set(['0.0.0']);
  for (const range of ranges) {
    for (const match of range.matchAll(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/gu)) {
      const [major, minor, patch] = match.slice(1).map(part => Number(part ?? 0));
      if (![major, minor, patch].every(part => Number.isSafeInteger(part + 1))) return null;
      points.add(`${major}.${minor}.${patch}`);
      points.add(`${major}.${minor}.${patch + 1}`);
      points.add(`${major}.${minor + 1}.0`);
      points.add(`${major + 1}.0.0`);
    }
  }
  const sets = [];
  for (const range of ranges) {
    const members = new Set();
    for (const arm of range.split('||')) {
      const included = [...points].filter(version => nodeEngineRangesIntersect(version, arm));
      if (!included.length) return null;
      for (const version of included) members.add(version);
    }
    sets.push(members);
  }
  return sets;
}

function nodeDeclarationProblem(body, narrowing) {
  const [heading, loss, target, separator = '', ...prose] = body.split(/\r?\n/u);
  const removed = /^Node-Removed: (.+)$/u.exec(loss)?.[1];
  const replacement = /^Node-Replacement: (.+)$/u.exec(target)?.[1];
  if (heading !== 'Migration:' || !removed || !replacement || separator.trim() ||
      prose.some(line => nodeField.test(line) || line.trim() === 'Migration:')) return declarationHelp;

  const token = /^(?:[<>]=?|[=~^])?\d+(?:\.\d+){0,2}$/u;
  for (const range of [removed, replacement]) {
    if (!range.split('||').every(arm => arm.trim().split(/ +/u).every(part => token.test(part)))) {
      return 'use stable numeric Node-Removed: and Node-Replacement: ranges with no empty alternatives';
    }
  }
  const sets = stableNodeSets([narrowing?.previousEngineRange ?? '*', narrowing?.nextEngineRange ?? '*', removed, replacement]);
  if (!sets) return 'check the manifest, Node-Removed: and Node-Replacement: ranges for invalid or empty alternatives';
  if (!narrowing) return null;
  const [previous, next, claimed, recommended] = sets;
  const lost = previous.difference(next);
  if (lost.size !== claimed.size || !lost.isSubsetOf(claimed)) {
    return `Node-Removed: must equal the published range (${narrowing.previousEngineRange ?? '*'}) minus the next range (${narrowing.nextEngineRange}), independently of the Node-Replacement: choice`;
  }
  if (!recommended.isSubsetOf(next)) {
    return `Node-Removed: matches, but every Node-Replacement: version must satisfy ${narrowing.nextEngineRange}`;
  }
  return null;
}

// Free-text interpretation is for already-landed notes and changelogs only.
const nodeVersion = String.raw`v?\d+(?:\.\d+){0,2}`;
const comparator = String.raw`(?:[<>]=?|[=~^])`;
const comparatorSpacing = new RegExp(String.raw`(${comparator})\s*`, 'gu');
const nodeVersionOrRange = String.raw`(?:${comparator}\s*)?${nodeVersion}(?:\s*${comparator}\s*${nodeVersion})*`;
const migrationVerb = String.raw`\b(?:upgrade|install|move|use|deploy)\b`;
const recommendationAction = new RegExp(String.raw`${migrationVerb}|(\brequires?\b)`, 'giu');
const instructionBoundary = /[,:]|\b(?:and|but|or)\b/iu;
const negation = /\b(?:not|never|no|cannot)\b|n['’]t\b/iu;
const nodeLabel = String.raw`\bNode(?:\.js)?\s+`;
const listConnector = String.raw`(?:\|\||(?<![a-z])\/|,|\b(?:and|or)\b)`;
const clauseBoundary = /[;?]|!(?!=)|\.(?=\s|$)/u;
const exclusion = String.raw`\b(?:not|never|except|excluding)\b`;
const excludedGroup = new RegExp(String.raw`[(\[]\s*${exclusion}[^()[\]]*[)\]]`, 'giu');
const targetRange = new RegExp(String.raw`^(${nodeVersionOrRange})(\s+or\s+later\b)?`, 'iu');
const rangeToken = String.raw`(?:[|<>=~^+*-]|!=|v?\d)`;
const rangeStart = new RegExp(`^${rangeToken}`, 'iu');
const nodeMention = new RegExp(`${nodeLabel}(?=${rangeToken})`, 'giu');
const listBoundary = new RegExp(
  String.raw`${exclusion}|(${listConnector})\s*(?:(${migrationVerb})\s+(?:to\s+)?)?(${nodeLabel})?|${nodeMention.source}`, 'giu',
);
const excludedVersion = /^\s+(?:support\s+)?(?:is\s+(?:not|no longer)|(?:is\s+)?(?:unsupported|removed|dropped)|(?:not|no longer)\s+supported)\b/iu;

// The range helper takes whitespace-separated comparators with attached versions.
// Never treat an unconsumed operator or a partial version as follow-up prose.
function readMigrationTarget(text) {
  const match = targetRange.exec(text);
  if (!match) return null;
  const suffix = text.slice(match[0].length);
  const tail = suffix.trimStart();
  if (/^(?:[\w-]|\.\S)/u.test(suffix) || (rangeStart.test(tail) && !tail.startsWith('||'))) return null;
  const lower = match[2] && /^v?\d/iu.test(match[1]) ? '>=' : '';
  return { range: lower + match[1].replace(comparatorSpacing, ' $1').trim(), suffix };
}

// A connector can introduce a repeated Node label or a shorthand version.
// Leave an unconnected label for the next instruction in this clause.
function nodeMigrationTargets(first) {
  const ranges = [first.range];
  let suffix = first.suffix;
  for (const boundary of first.suffix.matchAll(listBoundary)) {
    const [, connector, verb, label] = boundary;
    if (!connector || (connector === ',' && verb && label)) break;
    const next = first.suffix.slice(boundary.index + boundary[0].length);
    if (!label && !rangeStart.test(next)) {
      if (connector === '||') return null;
      continue;
    }
    const target = readMigrationTarget(next);
    if (!target) return null;
    if (excludedVersion.test(target.suffix)) break;
    ranges.push(target.range);
    suffix = target.suffix;
  }
  return { ranges, suffix };
}

// Only attribution to an older release makes the instruction historical.
// Replacing that release or migrating from it describes a current action.
function isCurrentRecommendation(prefix, predicate) {
  const historical = /(?:^\s*|\b(?:for|with|on|in)\s+)(?:the\s+)?(?:previous|prior|earlier)\s+releases?\b/iu;
  if (historical.test(prefix) || historical.test(predicate)) return false;

  const action = [...prefix.matchAll(recommendationAction)].at(-1);
  if (action) {
    const before = prefix.slice(0, action.index).split(instructionBoundary).at(-1);
    const after = prefix.slice(action.index + action[0].length);
    // A deployment object may itself have a version. Bind its runtime via
    // "on" or "with", without treating another tool's version as a modifier.
    if (/^deploy$/iu.test(action[0])) {
      if (!/\b(?:with|on)\b/iu.test(after) || instructionBoundary.test(after)) return false;
    } else if (/\bv?\d/iu.test(after) && !/\bto\s+$/iu.test(after)) return false;
    if (action[1] && instructionBoundary.test(after)) return false;
    return after.length <= 120 && !negation.test(before) && !negation.test(after);
  }

  const requirement = /\b(?:required|must\s+be\s+(?:installed|used)|is\s+the\s+minimum)\b/iu.exec(predicate);
  return requirement !== null && !negation.test(predicate.slice(0, requirement.index));
}

function hasLegacyNodeGuidance(body, nextEngineRange) {
  // Strip paired emphasis without discarding range operators. Scope a
  // parenthetical exclusion to its group before flattening the other groups.
  const guidance = migrationGuidanceSection(body)
    .replace(/(?<!\w)(\*{1,2}|_{1,2})(?=\S)([^*_]+)\1(?!\w)/gu, '$2')
    .replace(excludedGroup, ' ')
    .replace(/[()[\]`]/gu, ' ');
  const removesNodeSupport = new RegExp(String.raw`\bNode(?:\.js)?\s+${nodeVersionOrRange}\s+(?:support\s+)?(?:is\s+)?(?:removed|dropped|unsupported|no\s+longer\s+supported)\b`, 'iu');
  if (!removesNodeSupport.test(guidance)) return false;

  // Development and deployment can have independent instructions. Consume
  // each list once; a valid choice never cancels an invalid one elsewhere.
  let found = false;
  for (const clause of guidance.split(clauseBoundary)) {
    let start = 0;
    for (const mention of clause.matchAll(nodeMention)) {
      if (mention.index < start) continue;
      const prefix = clause.slice(start, mention.index);
      if (/\bfrom\s+$/iu.test(prefix)) continue;
      const text = clause.slice(mention.index + mention[0].length);
      const first = readMigrationTarget(text);
      if (first && (/^\s+to\s+Node\b/iu.test(first.suffix) || excludedVersion.test(first.suffix))) continue;
      const targets = first && nodeMigrationTargets(first);
      const suffix = targets?.suffix ?? text;
      // A trailing qualifier belongs to this list, not to the next directive.
      const [predicate] = suffix.split(instructionBoundary, 1);
      start = clause.length - suffix.length;
      if (predicate.length < suffix.length) start += predicate.length;
      if (!isCurrentRecommendation(prefix, predicate)) continue;
      if (!targets || !targets.ranges.every(range => nodeEngineRangesIntersect(range, nextEngineRange))) return false;
      found = true;
    }
  }
  return found;
}

// Changesets adds a bullet, optional GitHub attribution and two spaces of
// continuation indentation. Never join fields from separate release entries.
function generatedNodeDeclaration(section, narrowing) {
  const major = section.split(/^### Major Changes\r?$/mu)[1]?.split(/^### /mu, 1)[0];
  if (!major || !nodeField.test(major)) return undefined;
  const entries = changelogTopLevelEntries(major).filter(entry => nodeField.test(entry));
  if (entries.length !== 1 || !/^- (?:.+ - )?Migration:\r?\n/u.test(entries[0])) return false;
  const body = entries[0].replace(/^- (?:.+ - )?/u, '').replace(/^ {2}/gmu, '');
  return !nodeDeclarationProblem(body, narrowing);
}

function hasGeneratedMajorMigrationEvidence(section, narrowing) {
  const declared = generatedNodeDeclaration(section, narrowing);
  if (declared !== undefined) return declared;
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
      (generatedNodeDeclaration(section, narrowing) ??
        hasLegacyNodeGuidance(section.replace(/^ {0,3}(?:- )?/gmu, ''), narrowing.nextEngineRange));
  });
}

function collectInvalidConsumedGeneratedMajorVersionDeltas(versionDeltas, dependencies, narrowings) {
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

    const narrowing = narrowings.find(item => item.packageName === delta.packageName);
    return hasGeneratedMajorMigrationEvidence(section, narrowing)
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

  const intents = collectChangesetReleaseIntents(changesetDirectory, dependencies.changesets ?? dependencies);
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
  const allStableNodeEngineRangeNarrowings = typeof dependencies.collectStableNodeEngineRangeNarrowings === 'function'
    ? dependencies.collectStableNodeEngineRangeNarrowings()
    : collectStableNodeEngineRangeNarrowings(baseRef, dependencies, lane);
  const invalidConsumedGeneratedMajorVersionDeltas = collectInvalidConsumedGeneratedMajorVersionDeltas(
    versionDeltas,
    dependencies,
    allStableNodeEngineRangeNarrowings,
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
  const stableNodeEngineRangeNarrowings = allStableNodeEngineRangeNarrowings.filter(
    (narrowing) => {
      const committedMajors = narrowing.policyMajors ?? narrowing.publishedMajors;
      if (committedMajors) return committedMajors.length === 0;
      return narrowing.unparseableVersion === true ||
        (!hasMajorReleaseIntent(intents, narrowing.packageName) &&
          !authorizedConsumedGeneratedMajorPackages.has(narrowing.packageName) &&
          !hasUnpublishedMajorNodeEngineEvidence(narrowing, dependencies));
    },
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
                `${narrowing.packageName}@${narrowing.previousVersion} (${narrowing.filePath}): ${narrowing.problem ?? 'add Migration: guidance or a structured Upgrade guidance section'}.`,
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
  let result;
  if (options.baseRef && !isAllZeroGitSha(options.baseRef)) {
    const git = releaseGit(repoRoot);
    const head = git('rev-parse', '--verify', 'HEAD').trim();
    const base = git('merge-base', '--', options.baseRef, head).trim();
    const revision = releaseRevision(git, head);
    const scopedRead = path => revision.read(relative(repoRoot, path));
    const changesets = options.changesetDirectory === defaultChangesetDirectory ? {
      existsSync: () => true,
      readFileSync: scopedRead,
      readdirSync: () => revision.changesetPaths.map(path => path.slice('.changeset/'.length)),
    } : {};
    result = verifyChangesetReleaseLane({ ...options, baseRef: base }, {
      changesets,
      head,
      existsSync: path => revision.files.has(relative(repoRoot, path)),
      readFileSync: scopedRead,
      readCliReadme: scopedRead,
    });
    verifyChangesetCoverage(repoRoot, { base, head });
  } else {
    result = verifyChangesetReleaseLane(options);
  }

  console.log(
    `Changeset release lane check passed for ${result.lane}: ${String(result.checkedIntents.length)} pending package bump intent(s), ${String(result.checkedVersionDeltas.length)} package version delta(s).`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
