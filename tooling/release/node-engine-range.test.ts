import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { narrowsStableNodeEngineRange, nodeEngineRangesIntersect } from './node-engine-range.mjs';
import { verifyChangesetReleaseLane } from './verify-changeset-release-lane.mjs';

const temporaryDirectories: string[] = [];

function createChangesetDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-node-engine-range-'));
  temporaryDirectories.push(directory);
  return directory;
}

function writeChangeset(directory: string, bump: 'major' | 'minor' | 'patch', body: string) {
  writeFileSync(join(directory, 'graphql.md'), `---\n"@fluojs/graphql": ${bump}\n---\n\n${body}\n`, 'utf8');
}

const previousEngine = '>=24.11.0 <27';
const nextEngine = '^24.11.0 || ^26.0.0';

function committedGraphqlNarrowing(
  scope: 'package' | 'pending' | 'coordinated', body: string,
  previous = previousEngine, next = nextEngine, comparison = previous,
) {
  const root = createChangesetDirectory();
  const changesetDirectory = join(root, '.changeset');
  const packagePath = 'packages/graphql/package.json';
  const git = (args: string[]) => execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  });
  const commit = () => {
    git(['add', '.']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture']);
    return git(['rev-parse', 'HEAD']).trim();
  };
  const manifests = (node: string, rootNode: string, description?: string) => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fluo', private: true, engines: { node: rootNode } }));
    writeFileSync(join(root, packagePath), JSON.stringify({
      name: '@fluojs/graphql', version: '1.1.0', publishConfig: { access: 'public' }, engines: { node }, description,
    }));
  };
  git(['init', '-q']);
  mkdirSync(changesetDirectory);
  mkdirSync(join(root, 'packages/graphql'), { recursive: true });
  manifests(previous, previous);
  let baseRef = commit();
  git(['tag', '@fluojs/graphql@1.1.0']);
  if (comparison !== previous) {
    manifests(comparison, previous);
    baseRef = commit();
  }
  manifests(next, scope === 'coordinated' ? next : previous);
  writeChangeset(changesetDirectory, 'major', body);
  if (scope === 'pending') {
    // The tagged loss and its note already landed. Only metadata changes now.
    baseRef = commit();
    manifests(next, previous, 'Updated description');
    writeFileSync(join(changesetDirectory, 'description.md'), '---\n"@fluojs/graphql": patch\n---\n\nClarify the description.\n');
  }
  const head = commit();
  return () => verifyChangesetReleaseLane({ baseRef, changesetDirectory, lane: 'stable' }, {
    head,
    runGit: git,
    readFileSync: (path: string) => path.endsWith(packagePath) ? git(['show', `${head}:${packagePath}`]) : readFileSync(path, 'utf8'),
  });
}

function publishedGraphqlDependencies(
  nextEngineRange: string,
  previousEngineRange = '>=20.16.0 <21 || >=22.0.0 <27',
  previousVersion = '1.1.0',
  nextVersion = '1.1.0',
) {
  return {
    collectPackageVersionDeltas: () => [],
    readFileSync: (filePath: string) =>
      filePath.endsWith('packages/graphql/package.json')
        ? JSON.stringify({
            engines: { node: nextEngineRange },
            name: '@fluojs/graphql',
            version: nextVersion,
          })
        : readFileSync(filePath, 'utf8'),
    runGit: (args: string[]) => {
      const command = args.join(' ');

      if (command === 'diff --name-only --diff-filter=d origin/main -- packages/*/package.json package.json') {
        return 'packages/graphql/package.json\n';
      }

      if (command === 'tag --merged HEAD --list @fluojs/graphql@*') {
        return '@fluojs/graphql@1.1.0\n';
      }

      if (command === 'show @fluojs/graphql@1.1.0:packages/graphql/package.json') {
        return JSON.stringify({
          engines: { node: previousEngineRange },
          name: '@fluojs/graphql',
          version: previousVersion,
        });
      }

      throw new Error(`unexpected git command: ${command}`);
    },
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('nodeEngineRangesIntersect', () => {
  it.each([
    ['an exact version excluded by an upper bound', '21.0.0', '>=20.19.3 <21'],
    ['an exact version excluded by a lower bound', '21.0.0', '>21 <=22'],
    ['an exact version excluded by a union upper-bound edge', '21.0.0', '>=20.19.3 <21 || >=22.2.0 <27'],
  ])('rejects %s', (_fixture, leftRange, rightRange) => {
    // Given: a guidance version at an exclusive Node engine upper boundary.
    // When: release-lane validation compares it with supported engine ranges.
    // Then: the excluded version has no intersection, including across a union.
    expect(nodeEngineRangesIntersect(leftRange, rightRange)).toBe(false);
  });

  it.each([
    ['equal inclusive boundaries', '21.0.0', '>=20.19.3 <=21'],
    ['an overlapping union', '21.0.0', '>=20.19.3 <21 || >=21 <22'],
  ])('preserves %s', (_fixture, leftRange, rightRange) => {
    // Given: a guidance version that an engine range includes.
    // When: release-lane validation compares the ranges.
    // Then: valid touching and overlapping intervals still intersect.
    expect(nodeEngineRangesIntersect(leftRange, rightRange)).toBe(true);
  });
});

describe('narrowsStableNodeEngineRange', () => {
  it.each([
    ['caret unions', '^20.0.0 || ^22.0.0', '^20.0.0', true],
    ['tilde unions', '~20.1.0 || ~22.2.0', '~20.1.0', true],
    ['x-range unions', '20.x || 22.x', '20.x', true],
    ['star ranges', '*', '>=20.0.0 <23.0.0', true],
    ['hyphen unions', '20.0.0 - 20.9.0 || 22.0.0 - 22.9.0', '20.0.0 - 20.9.0', true],
    ['mixed comparator unions', '>=20.0.0 <21.0.0 || ^22.0.0', '^20.0.0', true],
    ['mixed removal and addition', '>=20.0.0 <23.0.0', '>=21.0.0 <24.0.0', true],
    ['mixed union removal and addition', '>=20.0.0 <21.0.0 || >=22.0.0 <23.0.0', '>=21.0.0 <24.0.0', true],
    ['widened support', '>=20.0.0 <21.0.0', '>=20.0.0 <22.0.0', false],
    ['equivalent range syntax', '^20.0.0 || ^22.0.0', '>=20.0.0 <21.0.0 || >=22.0.0 <23.0.0', false],
    ['split adjacent union equivalence', '>=20.0.0 <23.0.0', '>=20.0.0 <21.0.0 || >=21.0.0 <23.0.0', false],
    ['merged adjacent union equivalence', '>=20.0.0 <21.0.0 || >=21.0.0 <23.0.0', '>=20.0.0 <23.0.0', false],
  ])('detects support removal for %s', (_fixture, previousRange, nextRange, expected) => {
    // Given: an Official package's published and candidate Node ranges.
    // When: the verifier compares their supported version sets.
    // Then: it reports only removed support.
    expect(narrowsStableNodeEngineRange('1.1.0', previousRange, nextRange)).toBe(expected);
  });

  it('fails closed for an unverifiable candidate range change', () => {
    // Given: a published Official range and unsupported candidate syntax.
    // When: the candidate cannot be normalized.
    // Then: release metadata must take the breaking-change path.
    expect(narrowsStableNodeEngineRange('1.1.0', '>=20.0.0 <23.0.0', '>=20.0.0 || unsupported')).toBe(true);
  });

  it.each(['0.9.0', '1.0.0-preview.1'])('exempts Preview package version %s', (version) => {
    // Given: a Preview package version.
    // When: its Node range becomes narrower.
    // Then: Official-tier major enforcement does not apply.
    expect(narrowsStableNodeEngineRange(version, '>=20.0.0 <23.0.0', '>=22.0.0 <23.0.0')).toBe(false);
  });

  it('exempts a Preview candidate release', () => {
    // Given: a stable published package and a prerelease candidate.
    // When: the candidate narrows supported Node versions.
    // Then: Preview policy exempts it from Official-tier major enforcement.
    expect(
      narrowsStableNodeEngineRange('1.1.0', '>=20.0.0 <23.0.0', '>=22.0.0 <23.0.0', '2.0.0-preview.1'),
    ).toBe(false);
  });

  it('keeps stable build metadata Official', () => {
    // Given: published and candidate Official versions with SemVer build metadata.
    // When: the candidate removes a supported Node version.
    // Then: build metadata does not bypass Official-tier enforcement.
    expect(
      narrowsStableNodeEngineRange('1.1.0+build.7', '>=20.0.0 <23.0.0', '>=21.0.0 <23.0.0', '1.2.0+sha.9'),
    ).toBe(true);
  });

  it('fails closed for a malformed candidate version even when ranges are equivalent', () => {
    // Given: an Official published version and malformed candidate version.
    // When: the candidate preserves the same supported Node versions.
    // Then: invalid version metadata cannot bypass the release gate.
    expect(
      narrowsStableNodeEngineRange('1.1.0', '>=20.0.0 <23.0.0', '>=20.0.0 <21.0.0 || >=21.0.0 <23.0.0', 'not-a-semver'),
    ).toBe(true);
  });
});

const removed25 = '>=25.0.0 <26.0.0';
const declaration = (removed = removed25, replacement = nextEngine) =>
  `Migration:\nNode-Removed: ${removed}\nNode-Replacement: ${replacement}`;

describe('fresh published Node declarations', () => {
  it.each([
    ['canonical', declaration()],
    ['CRLF', declaration().replaceAll('\n', '\r\n')],
    ['bounded replacement', declaration(removed25, '>=26.0.0 <27')],
    ['field names in prose', `${declaration()}\n\nNode-Removed describes the old engine; Node-Replacement describes the new one.`],
    ['cutover', `${declaration()}\n\nUpgrade to Node.js 26.0.0 for this release while the service on the previous release remains live.`],
    ['unparsed Markdown', `${declaration('^25.0.0', '26.0.0')}\n\n## Deployment\n\nDo not use Node.js 26.0.0. Use Node.js 25.0.0 for the previous release.`],
  ])('accepts %s', (_label, body) => {
    expect(committedGraphqlNarrowing('package', body)).not.toThrow();
  });

  it.each([
    ['legacy prose', 'Migration: Node.js 25 support is removed. Use Node.js 26.0.0.'],
    ['legacy range', 'Migration: Node.js 25 support is removed. Use Node.js >=25.0.0 <27.'],
    ['legacy incorrect loss', 'Migration: Node.js 24.11.0 support is removed. Use Node.js 26.0.0.'],
    ['not first', `Summary.\n\n${declaration()}`],
    ['missing removed', 'Migration:\nNode-Replacement: 26.0.0'],
    ['missing replacement', `Migration:\nNode-Removed: ${removed25}`],
    ['wrong order', `Migration:\nNode-Replacement: 26.0.0\nNode-Removed: ${removed25}`],
    ['duplicate field', `${declaration()}\n\nNode-Replacement: 26.0.0`],
    ['duplicate block', `${declaration()}\n\n${declaration()}`],
    ['missing separator', `${declaration()}\nRun the app.`],
    ['partial field with prose fallback', `Migration:\nNode-Removed: ${removed25}\n\nMigration: Node.js 25 support is removed. Use Node.js 26.0.0.`],
    ['retained', declaration('24.11.0')],
    ['never supported', declaration(`${removed25} || 23.0.0`)],
    ['incomplete loss', declaration('>=25.0.1 <26')],
    ['includes retained endpoint', declaration('>=25.0.0 <=26.0.0')],
    ['recommends removed versions', declaration(removed25, '>=25.0.0 <27')],
    ['one bad alternative', declaration(removed25, '^26.0.0 || 27.0.0')],
    ['empty interval', declaration(removed25, '>26.0.0 <26.0.1')],
    ['empty alternative', declaration(removed25, '26.0.0 || >=26.1.0 <26.1.0')],
    ['trailing union', declaration(removed25, '26.0.0 ||')],
    ['bad comparator', declaration('>=25 <26 <=')],
    ['prerelease', declaration(removed25, '26.0.0-rc.1')],
    ['malformed', declaration(removed25, '26.0.0.1')],
    ['unsafe version component', declaration(removed25, '26.0.9007199254740992')],
    ['leading zero', declaration('025')],
    ['wildcard', declaration(removed25, '26.x')],
  ])('rejects %s', (_label, body) => {
    expect(committedGraphqlNarrowing('package', body)).toThrow(/missing consumer migration notes:[\s\S]*Node-Removed:[\s\S]*Node-Replacement:/u);
  });

  it.each([
    ['>=24 <27', nextEngine, '>=24 <24.11.0 || 25', '>=26 <27', true],
    ['>=24 <27', nextEngine, removed25, '26.0.0', false],
    ['>=24 <27', '>=24 <25 || >=25.0.1 <27', '25.0.0', '25.0.1', true],
    ['>=24 <27', '>=24 <25 || >=25.0.1 <27', '25.0.0', '25.0.0', false],
    ['*', '>=24.11.0', '<24.11.0', '>=26', true],
    ['*', '>=24.11.0', '<24.11.0', '<0.0.0 || 26', false],
    ['>=24', '>=24 <27', '>=27', '26.0.0', true],
    ['>=24', '>=24 <27', '>=27 <30', '26.0.0', false],
    ['>=24 <26', '>=25 <27', '24', '26', true],
    ['>=24 <26', '>=25 <27', '24 || 27', '26', false],
  ] as const)('checks %s -> %s against loss %s and replacement %s', (previous, next, removed, replacement, valid) => {
    const verify = committedGraphqlNarrowing('package', declaration(removed, replacement), previous, next);
    if (valid) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes/u);
  });

  it('compares all losses to the published tag, not just the last Git base', () => {
    const verify = (removed: string) =>
      committedGraphqlNarrowing('package', declaration(removed), '>=24 <27', nextEngine, previousEngine);
    expect(verify(removed25)).toThrow(/missing consumer migration notes/u);
    expect(verify(`>=24 <24.11.0 || ${removed25}`)).not.toThrow();
  });
});

describe('legacy pending Node migration guidance after a published narrowing has landed', () => {
  it.each([
    ['Use Node.js 26.0.0 for development. Deploy this release on Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 for development. Deploy this release on Node.js 24.11.0.', true],
    ['Deploy the application with Node.js 26.0.0.', true],
    ['Deploy version 2.0.0 on Node.js 24.11.0.', true],
    ['Use Node.js 26 for development. Deploy version 2.0.0 on Node.js 25.', false],
    ['Do not deploy this release on Node.js 26.0.0.', false],
    ['Upgrade to Node.js 26.0.0 before replacing the previous release.', true],
    ['Upgrade to Node.js 25.0.0 before replacing the previous release.', false],
    ['Before replacing the previous release, use Node.js 26.0.0.', true],
    ['Use Node.js 26.0.0 for the previous release.', false],
    ['Deploy this application on Node.js 26.0.0 with the previous release.', false],
  ] as const)('distinguishes deployment targets from migration timing: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['Use Node.js 26.0.0 for development. Production requires exactly Node.js 25.0.0.', false],
    ['Production requires exactly Node.js 26.0.0.', true],
    ['Production requires at least Node.js 26.0.0.', true],
    ['Production requires exactly Node.js 26.0.0 or Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 for development. Production explicitly requires Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 for development. Production does not currently require Node.js 25.0.0.', true],
    ['Production does not currently require Node.js 26.0.0.', false],
    ['Upgrade to Node.js 26.0.0 for this release. Continue to use Node.js 25.0.0 with the previous release.', true],
    ['Upgrade to Node.js 26.0.0 for this release. Continue to use Node.js 25.0.0 with this release.', false],
    ['In previous releases, use Node.js 25.0.0. Use Node.js 26.0.0 for this release.', true],
    ['Continue to use Node.js 26.0.0 with the previous release.', false],
    ['Upgrade from the previous release to Node.js 26.0.0.', true],
    ['Use Node.js 26.0.0 when upgrading from the previous release.', true],
    ['Do not ever use Node.js 26.0.0.', false],
    ['Do always use Node.js 26.0.0.', true],
    ['Never ever install Node.js 26.0.0.', false],
    ['Do not under any circumstances use Node.js 26.0.0.', false],
    ['Use Node.js 26.0.0 for development. Do not ever use Node.js 25.0.0.', true],
    ['Use Node.js 26.0.0 if not already installed.', true],
    ['If not already installed, use Node.js 26.0.0.', true],
    ['Do not use Node.js 25.0.0, use Node.js 26.0.0.', true],
    ['Do not install the old tools, but always use Node.js 26.0.0.', true],
    ['The build requires pnpm 12.31.0, Node.js 26.0.0 is available.', false],
    ['Install pnpm 12.31.0 before testing on Node.js 26.0.0.', false],
    ['Use Node.js 26.0.0. The old tool requires pnpm 10 on Node.js 25.0.0.', true],
    ['Production requires exactly Node.js 26.0.0. Node.js 25 support is removed.', true],
  ] as const)('scopes qualified migration instructions: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['For local development, use Node.js 26.0.0. Production requires Node.js 25.0.0.', false],
    ['For local development, use Node.js 26.0.0. Production requires Node.js 24.11.0.', true],
    ['Production requires Node.js 25.0.0. For local development, use Node.js 26.0.0.', false],
    ['Use Node.js 26 for development, production requires Node.js 25.', false],
    ['Use Node.js 26 for development. Node.js 25 is required for production.', false],
    ['Use Node.js 26 for development. Deploy with Node.js 25.', false],
    ['Use Node.js 26 for development. Production requires Node.js 24.11.0 or 25.', false],
    ['Production requires Node.js >=26.0.0 <=25.0.0. Use Node.js 26 for development.', false],
    ['Upgrade the runtime. Node.js 26.0.0 is the minimum for this release.', true],
    ['Upgrade the runtime. Node.js 25.0.0 is the minimum for this release.', false],
    ['Upgrade the runtime. Node.js 26.0.0 is available for this release.', false],
    ['Upgrade the runtime. Node.js 26.0.0 is not the minimum for this release.', false],
    ['Node.js 26.0.0 is the minimum for this release.', true],
    ['Production requires Node.js 24.11.0.', true],
    ['Upgrade to Node.js 25.0.0. Alternatively, use Node.js 26.0.0.', false],
    ['Upgrade to Node.js 26.0.0. Alternatively, use Node.js 25.0.0.', false],
    ['Upgrade to Node.js 26.0.0. Alternatively, use Node.js 24.11.0.', true],
    ['Install Node.js 25.0.0. Or install Node.js 26.0.0.', false],
    ['Install Node.js 25.0.0; alternatively, install Node.js 26.0.0.', false],
    ['Use Node.js 25.0.0 for production. Use Node.js 26.0.0 for development.', false],
    ['Use Node.js 26.0.0 for development. Use Node.js 25.0.0 for production.', false],
    ['Use Node.js 25.0.0. Use Node.js 26.0.0.', false],
    ['Use Node.js 25.0.0 for the previous release. Upgrade to Node.js 26.0.0 for this release.', true],
    ['Use Node.js 25.0.0 for the previous release. Use Node.js 26.0.0 for this release.', true],
    ['For the previous release, use Node.js 25.0.0. For this release, use Node.js 26.0.0.', true],
    ['For this release, use Node.js 26.0.0. For the previous release, use Node.js 25.0.0.', true],
    ['Use Node.js 25 for the previous release, use Node.js 26 for this release.', true],
    ['Use Node.js 26 for this release, use Node.js 25 for the previous release.', true],
    ['Use Node.js 25 for the previous release, production requires Node.js 26.', true],
    ['Use Node.js 26.0.0 for the previous release. Install dependencies.', false],
    ['Use Node.js 26.0.0. Install dependencies before starting.', true],
    ['Use Node.js 26.0.0 for this release. Do not use Node.js 25.0.0.', true],
    ['Use Node.js 26.0.0. Production does not require Node.js 25.0.0.', true],
    ['Use Node.js 26.0.0. Node.js 25.0.0 is not the minimum.', true],
    ['Use Node.js 26 for development, and Node.js 25 is not required for production.', true],
    ['Use Node.js 26.0.0. Node.js 25.0.0 is available.', true],
    ['Upgrade the deployment runtime. Node.js 25.0.0 is required. Alternatively, deploy with Node.js 26.0.0.', false],
  ] as const)('validates every current release instruction: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['Use Node.js 26.0.0 (or Node.js 25.0.0).', false],
    ['Use Node.js 26.0.0 (or Node.js 24.11.0).', true],
    ['Use Node.js 26.0.0 (recommended) or Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 or (Node.js 25.0.0).', false],
    ['Use Node.js 26.0.0 / Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 and Node.js 25.0.0.', false],
    ['Use Node.js 26.0.0 (or 24.11.0) or 25.0.0.', false],
    ['Use Node.js 26.0.0 (or 24.11.0) or 26.10.0.', true],
    ['Use Node.js 26.0.0 (recommended), or install Node.js 25.0.0.', false],
    ['Use Node.js 25.0.0 (legacy) and install Node.js 26.0.0.', false],
    ['Use Node.js 26.0.0 (recommended), or install Node.js 24.11.0.', true],
    ['Use Node.js 26.0.0 (or >=26.0.0 <=25.0.0).', false],
    ['Use Node.js 26.0.0 (or >=26.0.0 <=26.1.0).', true],
    ['Use Node.js 26.0.0 or (24.11.0-rc.1).', false],
    ['Use Node.js 26.0.0 (recommended) / 25.', false],
    ['Use Node.js 26.0.0 or (`>=invalid`).', false],
    ['Use Node.js 26.0.0 or **Node.js 25.0.0**.', false],
    ['Use Node.js `26.0.0` or **Node.js 24.11.0**.', true],
    ['Use Node.js **^26.0.0** or *>=24.11.0 <25*.', true],
    ['Use Node.js **^26.0.0** or *>=26.0.0 <=25.0.0*.', false],
    ['Use Node.js 26.0.0 or _Node.js 25.0.0_.', false],
    ['Use Node.js 26.0.0 or *Node.js 24.11.0*.', true],
    ['Use Node.js 26.0.0 (preferred for production) and `24.11.0` / `25.0.0`.', false],
    ['Use Node.js 26.0.0, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs.', true],
    ['For production, use Node.js 26.0.0 (or 24.11.0).', true],
    ['For this release, upgrade to Node.js 26.0.0.', true],
    ['Before deploying, install Node.js 24.11.0.', true],
    ['To migrate, use Node.js 26.0.0.', true],
    ['Update your image and install Node.js 26.0.0.', true],
    ['Before deploying, install Node.js 25.0.0.', false],
    ['Update your image and install Node.js 25.0.0.', false],
    ['Install the build tools, then upgrade to Node.js 26.0.0.', true],
    ['Install the build tools, but do not use Node.js 26.0.0.', false],
    ['Do not use Node.js 25.0.0 or install Node.js 26.0.0.', false],
    ['Upgrade the runtime. Node.js 26.0.0 (or 24.11.0) is now required.', true],
    ['Upgrade the runtime. Node.js 26.0.0 (or 25.0.0) is now required.', false],
    ['Move from Node.js 25 to Node.js 26.0.0 (recommended) or 24.11.0.', true],
    ['Use Node.js 26.0.0 or later and reinstall dependencies if not already installed.', true],
    ['Use Node.js 26.0.0 (recommended), not Node.js 25 or 27.', true],
    ['Use Node.js 26.0.0 (not Node.js 25 or 27) or 24.11.0.', true],
    ['Use Node.js 26.0.0 (not Node.js 25 or 27) or 25.0.0.', false],
    ['Use Node.js 26.0.0, and Node.js 25 is no longer supported.', true],
    ['Use Node.js 26.0.0 (recommended). Node.js 25 is no longer supported.', true],
    ['Use Node.js 26.0.0 for the previous release; upgrade to Node.js 25 (or install Node.js 26).', false],
    ['Use Node.js 26 for the previous release; upgrade the runtime. Node.js 25 is no longer supported.', false],
  ] as const)('checks the whole grouped recommendation: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['Node.js 26.0.0 is now required before deploying this release.', true],
    ['Node.js 26.0.0 is currently required.', true],
    ['Node.js 26.0.0 must be installed.', true],
    ['This release now requires Node.js 26.0.0.', true],
    ['This release requires Node.js 25.0.0.', false],
    ['Node.js 26.0.0 is not required.', false],
    ['Node.js 26.0.0 must not be installed.', false],
    ['This release does not require Node.js 26.0.0.', false],
    ['Node.js 26.0.0 is now unsupported.', false],
    ['Node.js 26.0.0 is available. A restart is required.', false],
    ['Node.js 26.0.0 is required. Node.js 25 is not supported.', true],
    ['Node.js 26.0.0 is required but not preinstalled.', true],
  ] as const)('checks a follow-up deployment requirement: %s', (requirement, accepted) => {
    const verify = committedGraphqlNarrowing(
      'pending', `Migration: Node.js 25 support is removed. Upgrade the deployment runtime. ${requirement}`,
    );
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['>=26.0.0 <=25.0.0', false],
    ['>=26.0.0 <27 <25', false],
    ['>=26.0.0 <=26.1.0', true],
    ['>=26.0.0 <=26.0.0', true],
    ['24.0.0 or later', true],
    ['27.0.0 or later', false],
    ['26.0.0 (recommended) but not Node.js 25', true],
    ['26.0.0 or stay on the previous release', true],
    ['>=24.11.0 <25 or >=26.0.0 <=25.0.0', false],
    ['>=24.11.0 <25 || >=26.0.0 <27 <=26.1.0', true],
    ['>=26.0.0 <=', false],
    ['>=26.0.0 !=26.1.0', false],
    ['>=26.0.0 <=26.1.0-rc.1', false],
    ['>=26.0.0 <27.0.0.1', false],
    ['>=26.0.0 or Node.js >=invalid', false],
  ] as const)('checks the complete published replacement range: %s', (replacement, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. Use Node.js ${replacement}.`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['Upgrade the deployment runtime. Node.js 26.0.0 is required before deploying this release.', true],
    ['Upgrade the deployment runtime. Node.js ^26.0.0 or ^24.11.0 is required.', true],
    ['Upgrade the deployment runtime. Node.js ^26.0.0 or ^25.0.0 is required.', false],
    ['Upgrade the deployment runtime. Node.js 25.0.0 is required before deploying this release.', false],
    ['Upgrade the deployment runtime. Node.js 26.0.0 is not supported.', false],
    ['Upgrade to Node.js 26.0.0 or Node.js 25.0.0.', false],
    ['Upgrade to Node.js 25.0.0 or Node.js 26.0.0.', false],
    ['Upgrade to Node.js 26.0.0 or Node.js 24.11.0.', true],
    ['Install Node.js 26.0.0 or 25.0.0.', false],
    ['Install Node.js 26.0.0 or 24.11.0.', true],
    ['Install Node.js 26.0.0, 25.0.0, or 24.11.0.', false],
    ['Install Node.js 26.0.0, 26.10.0, or 24.11.0.', true],
    ['Upgrade to Node.js ^26.0.0 || ^25.0.0.', false],
    ['Upgrade to Node.js ^26.0.0 || ^24.11.0.', true],
    ['Upgrade to Node.js 26.0.0 or Node.js 24.11.0-rc.1.', false],
    ['Use Node.js >=24.11.0 <25 or >=26.0.0 <27 or Node.js 27.0.0.', false],
    ['Move to Node.js >=24.11.0 <25 or >=26.0.0 <27. Do not use Node.js 25.', true],
    ['Upgrade to Node.js 25.0.0 or install Node.js 26.0.0.', false],
  ] as const)('validates each explicit migration alternative: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each([
    ['Upgrade to Node.js 26.0.0 or later.', true],
    ['Upgrade to Node.js 26.0.0 (recommended) if not already installed.', true],
    ['Upgrade to Node.js 26.0.0 (recommended). Do not install Node.js 25.', true],
    ['Upgrade to Node.js 26.0.0. Node.js 26.0.0-rc.1 is unsupported.', true],
    ['Upgrade to Node.js 26.0.0-rc.1. Node.js 26.0.0 is not yet available.', false],
    ['Upgrade to Node.js 26.0.0. Do not use Node.js 26.0.0-rc.1.', true],
    ['Upgrade to Node.js 26.0.0. Never use Node.js 26.0.0-rc.1.', true],
    ['Upgrade to Node.js 26.0.0-rc.1. Do not install Node.js 26.0.0.', false],
    ['Upgrade to Node.js 26.0.0-rc.1. Never install Node.js 26.0.0.', false],
    ['Do not use Node.js 26.0.0.', false],
    ["Upgrade your image, but don't use Node.js 26.0.0.", false],
    ['Do not use Node.js 25.0.0; move to Node.js 26.0.0.', true],
    ['Upgrade your deployment image to Node.js 26.10.0 before installation.', true],
    ['Upgrade to Node.js >=24.11.0 <25. Node.js 26.0.0-rc.1 is not supported.', true],
    ['Use Node.js 20 for the previous release; upgrade to Node.js 26.0.0 for this release.', true],
    ['Use Node.js 26.0.0 for the previous release; upgrade to Node.js 25.0.0 for this release.', false],
    ['Move production from Node.js 25 to Node.js >=24.11.0 <25, not Node.js 25.0.0.', true],
    ['Upgrade Node.js 25 to Node.js 26.0.0.', true],
    ['Upgrade Node.js 24.11.0 to Node.js 26.0.0-rc.1.', false],
    ['Install Node.js 25.0.0, even though Node.js 26.0.0 is available.', false],
  ] as const)('checks the migration target rather than other Node mentions: %s', (direction, accepted) => {
    const verify = committedGraphqlNarrowing('pending', `Migration: Node.js 25 support is removed. ${direction}`);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });
});

describe('published Node engine manifest enforcement', () => {
  it.each([
    ['pending', 'Migration: Node.js 25 support is removed. Upgrade to Node.js 26.0.0.', true],
    ['coordinated', 'Migration: Node.js 25 support is removed. Upgrade to Node.js 26.0.0.', false],
    ['pending', '## Upgrade guidance\n\nNode.js 25 support is removed. Move to Node.js 24.11.0.', true],
    ['pending', 'Migration: Node.js 25 support is removed. Upgrade to Node.js 25.0.0.', false],
    ['pending', 'Migration: Node.js 25 support is removed. Use Node.js 24.11.0 for the previous release; upgrade to Node.js 26.0.0-rc.1.', false],
  ] as const)('distinguishes legacy pending guidance and the root transition: %s / %s', (scope, body, accepted) => {
    const verify = committedGraphqlNarrowing(scope, body);
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes:[\s\S]*@fluojs\/graphql/u);
  });

  it.each(['patch', 'minor'] as const)('rejects %s when only Node 25 is removed', (bump) => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, bump, 'Migration: Node.js 25 support is removed. Upgrade to Node.js 26.0.0.');
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('^24.11.0 || ^26.0.0', '>=24.11.0 <27'),
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it.each(['26.0.0-rc.1', '24.11.0-pre', '26.10.0.4'])('does not treat a prefix of %s as a stable replacement', version => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'major', `Migration: Node.js 25 support is removed. Use Node.js ${version}.`);
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('^24.11.0 || ^26.0.0', '>=24.11.0 <27'),
      ),
    ).toThrow(/missing consumer migration notes/u);
  });

  it.each([
    ['^25.0.0 || ^26.0.0', false],
    ['^26.0.0 || ^25.0.0', false],
    ['^24.11.0 || ^26.0.0 || ^27.0.0', false],
    ['26.0.0-rc.1 || ^24.11.0', false],
    ['^24.11.0 || 26.0.0-rc.1', false],
    ['^24.11.0 || ^26.0.0-beta.2', false],
    ['^24.0.0', false],
    ['>=24.11.0 <27', false],
    ['>=24.10.99 <25', false],
    ['>=26.0.0', false],
    ['>=26.0.0 <=27.0.0', false],
    ['>=24.11.0 <25 || >=26.0.0 <28', false],
    ['>=24.11.0 <25 || >=26.0.0 <27', true],
    ['^26.0.0 || ^24.11.0', true],
    ['^24.11.0 || ^26.0.0', true],
    ['24.11.0', true],
    ['26.10.0', true],
    ['26.0.0 ||', false],
    ['26.0.0 || nonsense', false],
    ['26.0.0 | 25.9.0', false],
    ['26.0.0 - 27.0.0', false],
    ['26.0.0 or Node.js 25.9.0', false],
    ['26.0.0 or later', false],
    ['26.0.0. Use Node.js 25.9.0', false],
  ] as const)('checks the entire coordinated replacement %s', (replacement, accepted) => {
    const verify = committedGraphqlNarrowing(
      'coordinated', `Migration: Node.js 25 support is removed. Use Node.js ${replacement}.`,
    );
    if (accepted) expect(verify).not.toThrow();
    else expect(verify).toThrow(/missing consumer migration notes/u);
  });

  it.each([
    ['unpublished major', '2.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', true],
    ['previous release before upgrade', '2.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Use Node.js 20 for the previous release; upgrade to Node.js 22.2.0 for this release.', true],
    ['unsupported upgrade after previous release', '2.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Use Node.js 22.2.0 for the previous release; upgrade to Node.js 21 for this release.', false],
    ['old published major', '1.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['future major', '3.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['patch-only history', '2.0.0', '### Patch Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['nested major heading', '2.0.0', '#### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['body major marker', '2.0.0', 'Not a heading: ### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['duplicate major sections', '2.0.0\n\n## 2.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0.', false],
    ['missing migration', '2.0.0', '### Major Changes', 'Raise the minimum supported Node.js version.', false],
    ['unsupported replacement', '2.0.0', '### Major Changes', 'Migration: Node.js 20 support is removed. Upgrade to Node.js 21.', false],
  ])('validates a post-major patch against %s evidence', (_fixture, version, heading, migration, accepted) => {
    const directory = createChangesetDirectory();
    const manifests = publishedGraphqlDependencies('>=22.2.0 <27', undefined, '1.1.0', '2.0.1');
    const changelog = `# @fluojs/graphql\n\n## 2.0.1\n\n### Patch Changes\n\n- Security fix.\n\n## ${version}\n\n${heading}\n\n- Raise the minimum supported Node.js version.\n\n  ${migration}\n`;
    const dependencies = {
      ...manifests,
      existsSync: (filePath: string) => filePath.endsWith('packages/graphql/CHANGELOG.md'),
      readFileSync: (filePath: string) => filePath.endsWith('packages/graphql/CHANGELOG.md')
        ? changelog
        : manifests.readFileSync(filePath),
    };

    const verify = () => verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      dependencies,
    );

    if (accepted) {
      expect(verify().checkedStableNodeEngineRangeNarrowings).toEqual([]);
    } else {
      expect(verify).toThrow(/stable Node engine range narrowings without a major changeset/u);
    }
  });

  it.each([
    ['mixed comparator range', '>=20.0.0 <23.0.0', '>=21.0.0 <24.0.0'],
    ['mixed union range', '>=20.0.0 <21.0.0 || >=22.0.0 <23.0.0', '>=21.0.0 <24.0.0'],
  ])('rejects patch metadata when %s removes support while adding support', (_fixture, previousRange, nextRange) => {
    // Given: a published range and candidate range that removes one Node line while adding another.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'patch', 'Correct a mixed Node engine range fixture.');

    // When: release metadata is checked without a major changeset.
    // Then: any removal from the published support set is rejected.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies(nextRange, previousRange),
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it('rejects patch metadata from the published manifest baseline', () => {
    // Given: the published GraphQL tag permits a broader Node range.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'patch', 'Correct a release verifier fixture.');

    // When: a candidate removes support without a major changeset.
    // Then: verification rejects it without depending on a PR base ref.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('>=20.19.3 <21 || >=22.2.0 <27'),
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it.each([
    ['stable build metadata candidate', '1.1.0', '1.1.0+build.7'],
    ['malformed published manifest version', 'published-version-invalid', '1.1.0'],
  ])('fails closed in collector mode for %s', (_fixture, previousVersion, nextVersion) => {
    // Given: a real manifest collector fixture with a narrowed Node range.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'patch', 'Reduce the supported Node range.');

    // When: the stable release verifier resolves the published manifest tag.
    // Then: Official build metadata stays governed and malformed published versions cannot bypass the gate.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('>=22.0.0 <27', '>=20.16.0 <21 || >=22.0.0 <27', previousVersion, nextVersion),
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it.each([
    '## Upgrade guidance\n\nNode.js 20 support is removed. Upgrade the package to version 2.0.0.',
    '## Upgrade guidance\n\nUpgrade Node.js when deploying version 2.0.0.',
  ])('rejects weak structured migration guidance %s', (guidance) => {
    // Given: a major Node range removal with unconnected or placeholder upgrade prose.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'major', `Raise the minimum supported Node.js version.\n\n${guidance}`);

    // When: release metadata is verified.
    // Then: guidance must name the removed Node support and replacement Node version or range.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('>=20.19.3 <21 || >=22.2.0 <27'),
      ),
    ).toThrow(/missing consumer migration notes/u);
  });

  it('requires an explicit migration note with major Node metadata', () => {
    // Given: a published range narrowing and major changeset without migration guidance.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'major', 'Raise the minimum supported Node.js version.');

    // When: release metadata is verified.
    // Then: the structural migration-note contract is enforced.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        publishedGraphqlDependencies('>=20.19.3 <21 || >=22.2.0 <27'),
      ),
    ).toThrow(/missing consumer migration notes/u);
  });

  it('accepts major Node metadata with explicit migration guidance', () => {
    // Given: a published range narrowing and major changeset with consumer guidance.
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'major',
      'Raise the minimum supported Node.js version.\n\nMigration: Node.js 20 support is removed. Upgrade to Node.js 22.2.0 before installing this release.',
    );

    // When: release metadata is verified.
    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      publishedGraphqlDependencies('>=20.19.3 <21 || >=22.2.0 <27'),
    );

    // Then: the major metadata and migration note satisfy the contract.
    expect(result.checkedStableNodeEngineRangeNarrowings).toEqual([]);
  });

  it('accepts a structured consumer upgrade guide without a literal Migration marker', () => {
    // Given: a major Node support removal with actionable consumer guidance.
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'major',
      'Raise the minimum supported Node.js version.\n\n## Upgrade guidance\n\nNode.js 20 support is removed. Upgrade production to Node.js 22.2.0 before deploying this release.',
    );

    // When: release metadata is verified.
    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      publishedGraphqlDependencies('>=20.19.3 <21 || >=22.2.0 <27'),
    );

    // Then: sufficiently structured replacement-runtime guidance satisfies the migration contract.
    expect(result.checkedStableNodeEngineRangeNarrowings).toEqual([]);
  });

  it('keeps CQRS and Event Bus free of Node gates while the Node listener retains its floor', () => {
    const cqrsManifest = JSON.parse(readFileSync(join(process.cwd(), 'packages/cqrs/package.json'), 'utf8'));
    const eventBusManifest = JSON.parse(readFileSync(join(process.cwd(), 'packages/event-bus/package.json'), 'utf8'));
    const nodePlatformManifest = JSON.parse(readFileSync(join(process.cwd(), 'packages/platform-nodejs/package.json'), 'utf8'));

    expect(cqrsManifest.engines?.node).toBeUndefined();
    expect(eventBusManifest.engines?.node).toBeUndefined();
    expect(nodePlatformManifest.engines.node).toBe('^24.11.0 || ^26.0.0');
  });
});
