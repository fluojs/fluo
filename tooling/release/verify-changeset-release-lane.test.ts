import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main, verifyChangesetReleaseLane } from './verify-changeset-release-lane.mjs';

const temporaryDirectories: string[] = [];

function createChangesetDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-changeset-lane-'));
  temporaryDirectories.push(directory);
  return directory;
}

function writeChangeset(directory: string, fileName: string, frontmatter: string, body = 'Release note.') {
  writeFileSync(join(directory, fileName), `---\n${frontmatter}\n---\n\n${body}\n`, 'utf8');
}

function writePackageChangelog(directory: string, packageDirectory: string, changelog: string) {
  const targetDirectory = join(directory, packageDirectory);
  mkdirSync(targetDirectory, { recursive: true });
  writeFileSync(join(targetDirectory, 'CHANGELOG.md'), changelog, 'utf8');
}

function consumedGeneratedMajorDependencies(changelog?: string) {
  return {
    collectPackageVersionDeltas: () => [
      {
        bump: 'major',
        filePath: 'packages/generated/package.json',
        nextVersion: '2.0.0',
        packageName: '@fluojs/generated',
        previousVersion: '1.0.0',
        source: 'generated',
      },
    ],
    collectStableNodeEngineRangeNarrowings: () => [],
    existsSync: (targetPath: string) => changelog !== undefined && targetPath.endsWith('packages/generated/CHANGELOG.md'),
    readFileSync: () => changelog ?? '',
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('verifyChangesetReleaseLane: binds engine-free Official support to a fresh major and a complete replacement version', () => {
  const migration = 'Migration: Node.js 25 support is removed. Use Node.js ';
  const old = `Unrelated pending release.\n\n${migration}26.0.0.`;
  const missingMajor = /without a major changeset:[\s\S]*@fluojs\/cache-manager/u;
  const missingMigration = /missing consumer migration notes:[\s\S]*@fluojs\/cache-manager/u;

  function createFixture() {
    const root = createChangesetDirectory();
    const changesetDirectory = join(root, '.changeset');
    mkdirSync(changesetDirectory);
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
    git(['init', '-q']);
    const policy = (node: string) =>
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fluo', private: true, engines: { node } }));
    policy('>=24.11.0 <27');
    for (const [name, version] of [
      ['cache-manager', '2.1.3'], ['react', '0.3.0'], ['preview', '1.0.0-rc.1'],
      ['platform-bun', '3.1.0'], ['platform-cloudflare-workers', '2.1.2'],
    ] as const) {
      const directory = join(root, 'packages', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify({
        name: `@fluojs/${name}`, version, publishConfig: { access: 'public' },
      }));
    }
    writeChangeset(changesetDirectory, 'old.md', '"@fluojs/cache-manager": major', old);
    const baseRef = commit();
    const verify = (head: string) => verifyChangesetReleaseLane(
      { baseRef, changesetDirectory, lane: 'stable' }, { head, runGit: git },
    );
    writeFileSync(join(root, 'packages/cache-manager/README.md'), 'Clarify the cache API.');
    writeChangeset(changesetDirectory, 'cache.md', '"@fluojs/cache-manager": patch', 'Clarify the cache API.');
    const patchHead = commit();
    const check = (bump: string, body: string) => {
      policy('^24.11.0 || ^26.0.0');
      writeChangeset(changesetDirectory, 'other.md', [
        '"@fluojs/react": minor', '"@fluojs/preview": minor',
        '"@fluojs/platform-bun": patch', '"@fluojs/platform-cloudflare-workers": patch',
      ].join('\n'));
      writeChangeset(changesetDirectory, 'policy.md', `"@fluojs/cache-manager": ${bump}`, body);
      const head = commit();
      return () => verify(head);
    };
    return { check, verifyPatch: () => verify(patchHead) };
  }

  it('allows a documentation patch without a root policy transition', () => {
    expect(createFixture().verifyPatch).not.toThrow();
  });

  it('reads the migration blob at each pinned head even when the same path changes', () => {
    const { check } = createFixture();
    const verifyInvalidHead = check('major', `${migration}25.9.0.`);
    const verifyValidHead = check('major', `${migration}26.10.0.`);
    // The checkout now has a valid replacement at the same path as the invalid blob.
    expect(verifyInvalidHead).toThrow(missingMigration);
    for (const bump of ['patch', 'minor']) {
      expect(check(bump, `${migration}26.0.0.`)).toThrow(missingMajor);
    }
    // The checkout no longer has a fresh major, but the pinned valid commit does.
    expect(verifyValidHead).not.toThrow();
  });

  it('rejects a copy of the pending major', () => {
    expect(createFixture().check('major', old)).toThrow(missingMajor);
  });

  it.each([
    'Narrow Node support.',
    'Migration: Node.js 20 support is removed. Use Node.js 26.0.0.',
  ])('rejects missing or unrelated guidance: %s', (body) => {
    expect(createFixture().check('major', body)).toThrow(missingMigration);
  });

  it.each([
    '26.0.0-rc.1', '24.11.0-beta.2', '26.1-rc', '26.10.0.1', '26.0.0rc1', '24.10.99', '25.9.0', '27.0.0',
    '^25.0.0 || ^26.0.0', '^26.0.0 || ^25.0.0', '^24.11.0 || 26.0.0-rc.1', '>=24.11.0 <27',
  ])('rejects replacement %s', (version) => {
    expect(createFixture().check('major', `${migration}${version}.`), version).toThrow(missingMigration);
  });

  it.each(['26.0.0.', '24.11.0, then reinstall.', '26.10.0', '^24.11.0 || ^26.0.0.'])('accepts replacement %s', (version) => {
    expect(createFixture().check('major', migration + version), version).not.toThrow();
  });
});

describe('verifyChangesetReleaseLane', () => {
  it.each(['stable', 'prerelease'] as const)('keeps the CLI empty marker out of the %s version plan', lane => {
    const directory = createChangesetDirectory();
    writeFileSync(join(directory, 'empty.md'), '---\n---\n');

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane });

    expect(result.checkedIntents).toEqual([]);
    expect(result.checkedVersionDeltas).toEqual([]);
  });

  it('allows patch, minor, and major changesets on the stable lane', () => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'fix-runtime.md', '"@fluojs/runtime": patch');
    writeChangeset(directory, 'feature-core.md', "'@fluojs/core': minor");
    writeChangeset(directory, 'breaking-slack.md', '"@fluojs/slack": major');

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' });

    expect(result.checkedIntents).toMatchObject([{ bump: 'major' }, { bump: 'minor' }, { bump: 'patch' }]);
    expect(result.allowedBumps).toEqual(['patch', 'minor', 'major']);
  });

  it('allows patch, minor, and major package version deltas on the stable lane', () => {
    const directory = createChangesetDirectory();

    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      {
        collectPackageVersionDeltas: () => [
          {
            bump: 'patch',
            filePath: 'packages/http/package.json',
            nextVersion: '1.0.1',
            packageName: '@fluojs/http',
            previousVersion: '1.0.0',
          },
          {
            bump: 'minor',
            filePath: 'packages/core/package.json',
            nextVersion: '1.1.0',
            packageName: '@fluojs/core',
            previousVersion: '1.0.0',
          },
          {
            bump: 'major',
            filePath: 'packages/generated/package.json',
            nextVersion: '2.0.0',
            packageName: '@fluojs/generated',
            previousVersion: '1.0.0',
          },
        ],
        collectDependencyOnlyMajorVersionDeltas: () => [],
        collectStableNodeEngineRangeNarrowings: () => [],
      },
    );

    expect(result.checkedVersionDeltas).toMatchObject([{ bump: 'patch' }, { bump: 'minor' }, { bump: 'major' }]);
  });

  it('skips package manifests added after the base ref instead of treating them as version deltas', () => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'react-scaffold.md', '"@fluojs/react": minor');

    const result = verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectStableNodeEngineRangeNarrowings: () => [],
          runGit: (args: string[]) => {
          const command = args.join(' ');

          if (command === 'diff --name-only --diff-filter=d origin/main -- packages/*/package.json') {
            return 'packages/react/package.json\n';
          }

          if (command === 'cat-file -e origin/main:packages/react/package.json') {
            throw new Error("fatal: path 'packages/react/package.json' exists on disk, but not in 'origin/main'");
          }

          throw new Error(`unexpected git command: ${command}`);
        },
      },
    );

    expect(result.checkedIntents).toMatchObject([{ bump: 'minor', packageName: '@fluojs/react' }]);
    expect(result.checkedVersionDeltas).toEqual([]);
  });

  it('ignores a retired package manifest while evaluating release deltas and Node engine ranges', () => {
    const directory = createChangesetDirectory();
    const changesetDirectory = join(directory, '.changeset');
    const manifestDirectory = join(directory, 'packages', 'retired');
    const manifestPath = join(manifestDirectory, 'package.json');
    const gitOptions = { cwd: directory, encoding: 'utf8', env: { ...process.env, GIT_MASTER: '1' } } as const;
    mkdirSync(changesetDirectory);
    mkdirSync(manifestDirectory, { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ name: '@fluojs/retired', version: '1.0.0' }));
    execFileSync('git', ['init', '--quiet'], gitOptions);
    execFileSync('git', ['add', 'packages'], gitOptions);
    rmSync(manifestPath);

    const result = verifyChangesetReleaseLane(
      { baseRef: 'index-base', changesetDirectory, lane: 'stable' },
      {
        runGit: (args: string[]) => execFileSync('git', args
          .filter((argument) => argument !== 'index-base')
          .map((argument) => argument.replace(/^index-base:/u, ':')), gitOptions),
        readFileSync: () => readFileSync(manifestPath, 'utf8'),
      },
    );

    expect(result).toMatchObject({
      checkedStableNodeEngineRangeNarrowings: [],
      checkedVersionDeltas: [],
    });
  });

  it('fails closed when base-ref package manifest probing fails for an unexpected git error', () => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'react-scaffold.md', '"@fluojs/react": minor');

    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/missing', changesetDirectory: directory, lane: 'stable' },
        {
          runGit: (args: string[]) => {
            const command = args.join(' ');

            if (command === 'diff --name-only --diff-filter=d origin/missing -- packages/*/package.json') {
              return 'packages/react/package.json\n';
            }

            if (command === 'cat-file -e origin/missing:packages/react/package.json') {
              throw new Error("fatal: invalid object name 'origin/missing'.");
            }

            throw new Error(`unexpected git command: ${command}`);
          },
        },
      ),
    ).toThrow(/invalid object name 'origin\/missing'/u);
  });

  it('rejects major package version deltas without major changelog evidence', () => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'i18n-major.md', '"@fluojs/i18n": major');
    writePackageChangelog(
      directory,
      'packages/i18n',
      `# @fluojs/i18n\n\n## 2.0.0\n\n### Patch Changes\n\n- Updated dependencies:\n  - @fluojs/http@1.1.0\n`,
    );

    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [
            {
              bump: 'major',
              filePath: 'packages/i18n/package.json',
              nextVersion: '2.0.0',
              packageName: '@fluojs/i18n',
              previousVersion: '1.0.2',
            },
          ],
          collectStableNodeEngineRangeNarrowings: () => [],
          existsSync: (targetPath: string) => targetPath.endsWith('packages/i18n/CHANGELOG.md'),
          readFileSync: (targetPath: string) =>
            targetPath.endsWith('i18n-major.md')
              ? '---\n"@fluojs/i18n": major\n---\n\nRemove a deprecated public API.\n'
              : `# @fluojs/i18n\n\n## 2.0.0\n\n### Patch Changes\n\n- Updated dependencies:\n  - @fluojs/http@1.1.0\n`,
        },
      ),
    ).toThrow(/dependency-only major package version deltas/u);
  });

  it('accepts a generated major version delta after Changesets consumption', () => {
    // Given: Changesets has consumed the originating major intent.
    const directory = createChangesetDirectory();
    const changelog = '# @fluojs/generated\n\n## 2.0.0\n\n### Major Changes\n\nMigration: Update consumers for the removed API.\n';

    // When: the Version Packages result is checked without pending metadata.
    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      consumedGeneratedMajorDependencies(changelog),
    );

    // Then: generated release output is accepted with matching consumer evidence.
    expect(result.checkedDependencyOnlyMajorVersionDeltas).toEqual([]);
  });

  it('accepts indented migration guidance generated inside a major changelog item', () => {
    // Given: Changesets has indented the migration paragraph under its generated list item.
    const directory = createChangesetDirectory();
    const changelog =
      '# @fluojs/generated\n\n## 2.0.0\n\n### Major Changes\n\n- Preserve shutdown behavior.\n\n  Migration: Make failed cleanup hooks retry-safe.\n';

    // When: the consumed generated major is verified.
    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      consumedGeneratedMajorDependencies(changelog),
    );

    // Then: normal Markdown continuation indentation preserves the migration evidence.
    expect(result.checkedDependencyOnlyMajorVersionDeltas).toEqual([]);
  });

  it('rejects a consumed generated major without changelog provenance', () => {
    // Given: generated major metadata without its generated changelog evidence.
    const directory = createChangesetDirectory();

    // When: the consumed release output is verified.
    // Then: source metadata alone cannot bypass major-release evidence.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        consumedGeneratedMajorDependencies(),
      ),
    ).toThrow(/consumed generated major package version deltas/u);
  });

  it('validates consumed generated majors despite unrelated pending intents', () => {
    // Given: an unrelated pending changeset and a consumed generated major without evidence.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'unrelated.md', '"@fluojs/http": patch');

    // When: the release lane verifies all version deltas.
    // Then: unrelated pending metadata cannot skip generated-major provenance.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        consumedGeneratedMajorDependencies(),
      ),
    ).toThrow(/consumed generated major package version deltas/u);
  });

  it('rejects a prerelease-prefix changelog heading for a generated major', () => {
    // Given: only a non-exact prerelease heading that prefixes the generated version.
    const directory = createChangesetDirectory();
    const changelog = '# @fluojs/generated\n\n## 2.0.0-preview.1\n\n### Major Changes\n\nMigration: Update consumers.\n';

    // When: the generated 2.0.0 release is checked.
    // Then: a unique line-exact 2.0.0 heading is required.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        consumedGeneratedMajorDependencies(changelog),
      ),
    ).toThrow(/consumed generated major package version deltas/u);
  });

  it('rejects patch changesets that describe public CLI feature additions', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-studio-live-mode.md',
      '"@fluojs/cli": patch',
      'Add the runtime-connected Studio devtool path with `fluo dev --studio` and sidecar lifecycle events.',
    );

    expect(() => verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' })).toThrow(
      /public CLI feature additions classified as patch.*fluo dev --studio/us,
    );
  });

  it('rejects Studio route-kind input-contract narrowing classified as patch', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'reject-unknown-studio-route-kinds.md',
      '"@fluojs/studio": patch',
      'Reject unknown supplied route kinds in static and live Studio artifacts while preserving the legacy `http` default when `kind` is omitted.',
    );

    expect(() => verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' })).toThrow(
      /Studio route-kind input-contract narrowing classified as patch/u,
    );
  });

  it('rejects patch changesets when a stable Node engine range narrows', () => {
    // Given: a stable package narrows its supported Node.js range.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'graphql-node-range.md', '"@fluojs/graphql": patch');

    // When: release metadata is verified against the previous package manifest.
    // Then: the breaking range narrowing requires major release metadata.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectStableNodeEngineRangeNarrowings: () => [
            {
              filePath: 'packages/graphql/package.json',
              nextEngineRange: '>=20.19.3 <21 || >=22.2.0 <27',
              packageName: '@fluojs/graphql',
              previousEngineRange: '>=20.16.0 <21 || >=22.0.0 <27',
              previousVersion: '1.1.0',
            },
          ],
          readFileSync: (filePath: string) =>
            filePath.endsWith('packages/graphql/package.json')
              ? JSON.stringify({
                  engines: { node: '>=20.19.3 <21 || >=22.2.0 <27' },
                  name: '@fluojs/graphql',
                  version: '1.1.0',
                })
              : readFileSync(filePath, 'utf8'),
          runGit: (args: string[]) => {
            const command = args.join(' ');

            if (command === 'diff --name-only --diff-filter=d origin/main -- packages/*/package.json') {
              return 'packages/graphql/package.json\n';
            }

            if (command === 'cat-file -e origin/main:packages/graphql/package.json') {
              return '';
            }

            if (command === 'show origin/main:packages/graphql/package.json') {
              return JSON.stringify({
                engines: { node: '>=20.16.0 <21 || >=22.0.0 <27' },
                name: '@fluojs/graphql',
                version: '1.1.0',
              });
            }

            throw new Error(`unexpected git command: ${command}`);
          },
        },
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it('rejects a patch Cron release when its mandatory Runtime dependency releases major', () => {
    // Given: Cron's mandatory Runtime dependency moves to its next major release.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'cron-patch.md', '"@fluojs/cron": patch');
    writeChangeset(directory, 'runtime-major.md', '"@fluojs/runtime": major');

    // When: the stable release lane validates the pending metadata.
    // Then: Cron requires a major migration signal instead of a patch release.
    expect(() =>
      verifyChangesetReleaseLane(
        { changesetDirectory: directory, lane: 'stable' },
        { collectStableNodeEngineRangeNarrowings: () => [] },
      ),
    ).toThrow(/Cron.*Runtime.*major/u);
  });

  it('rejects a patch Cron version delta when its mandatory Runtime version delta is major', () => {
    // Given: consumed release output promotes Runtime but only patches Cron.
    const directory = createChangesetDirectory();

    // When: the stable release lane validates the generated package versions.
    // Then: Cron still requires a major migration signal.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectDependencyOnlyMajorVersionDeltas: () => [],
          collectPackageVersionDeltas: () => [
            {
              bump: 'patch',
              filePath: 'packages/cron/package.json',
              nextVersion: '2.0.2',
              packageName: '@fluojs/cron',
              previousVersion: '2.0.1',
            },
            {
              bump: 'major',
              filePath: 'packages/runtime/package.json',
              nextVersion: '3.0.0',
              packageName: '@fluojs/runtime',
              previousVersion: '2.0.1',
            },
          ],
          collectStableNodeEngineRangeNarrowings: () => [],
        },
      ),
    ).toThrow(/Cron.*Runtime.*major/u);
  });

  it('fails closed when a changed package manifest carries an unparseable version', () => {
    // Given: a changed stable package manifest whose version cannot be parsed.
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'graphql-node-range.md', '"@fluojs/graphql": major');

    // When: release metadata is verified without a published baseline to compare against.
    // Then: the unparseable version fails closed instead of skipping the narrowing check.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [],
          readFileSync: (filePath: string) =>
            filePath.endsWith('packages/graphql/package.json')
              ? JSON.stringify({
                  engines: { node: '>=20.19.3 <21' },
                  name: '@fluojs/graphql',
                  version: 'not-a-semver',
                })
              : readFileSync(filePath, 'utf8'),
          runGit: (args: string[]) => {
            const command = args.join(' ');

            if (command === 'diff --name-only --diff-filter=d origin/main -- packages/*/package.json package.json') {
              return 'packages/graphql/package.json\n';
            }

            if (command === 'cat-file -e origin/main:packages/graphql/package.json') {
              return '';
            }

            throw new Error(`unexpected git command: ${command}`);
          },
        },
      ),
    ).toThrow(/stable Node engine range narrowings without a major changeset/u);
  });

  it('rejects Node migration guidance whose replacement range is empty', () => {
    // Given: a major changeset whose replacement Node range cannot be satisfied.
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'graphql-node-range.md',
      '"@fluojs/graphql": major',
      'Migration: Node.js 20 support is removed. Upgrade to Node.js >=22 <20.',
    );

    // When: release metadata is verified for a stable Node engine range narrowing.
    // Then: the syntactically matched but empty replacement range is not accepted as guidance.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [],
          collectStableNodeEngineRangeNarrowings: () => [
            {
              filePath: 'packages/graphql/package.json',
              nextEngineRange: '>=22.2.0 <27',
              packageName: '@fluojs/graphql',
              previousEngineRange: '>=20.16.0 <21 || >=22.0.0 <27',
              previousVersion: '1.1.0',
            },
          ],
        },
      ),
    ).toThrow(/stable Node engine range narrowings missing consumer migration notes/u);
  });

  it('rejects Node migration guidance whose replacement range misses new engine support', () => {
    // Given: a major changeset whose replacement Node range is not newly supported.
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'graphql-node-range.md',
      '"@fluojs/graphql": major',
      'Migration: Node.js 20 support is removed. Upgrade to Node.js 21.',
    );

    // When: release metadata is verified for a stable Node engine range narrowing.
    // Then: migration guidance must direct consumers to a newly supported Node range.
    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [],
          collectStableNodeEngineRangeNarrowings: () => [
            {
              filePath: 'packages/graphql/package.json',
              nextEngineRange: '>=22.2.0 <27',
              packageName: '@fluojs/graphql',
              previousEngineRange: '>=20.16.0 <21 || >=22.0.0 <27',
              previousVersion: '1.1.0',
            },
          ],
        },
      ),
    ).toThrow(/stable Node engine range narrowings missing consumer migration notes/u);
  });

  it('accepts Node migration guidance whose replacement range is satisfiable', () => {
    // Given: a major changeset whose replacement Node range is bounded and satisfiable.
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'graphql-node-range.md',
      '"@fluojs/graphql": major',
      'Migration: Node.js 20 support is removed. Upgrade to Node.js >=22.2.0 <27.',
    );

    // When: release metadata is verified for the same stable Node engine range narrowing.
    // Then: the bounded replacement range satisfies the consumer migration requirement.
    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      {
        collectPackageVersionDeltas: () => [],
        collectStableNodeEngineRangeNarrowings: () => [
          {
            filePath: 'packages/graphql/package.json',
            nextEngineRange: '>=22.2.0 <27',
            packageName: '@fluojs/graphql',
            previousEngineRange: '>=20.16.0 <21 || >=22.0.0 <27',
            previousVersion: '1.1.0',
          },
        ],
      },
    );

    expect(result.checkedIntents).toMatchObject([{ bump: 'major', packageName: '@fluojs/graphql' }]);
  });

  it('allows patch changesets that preserve existing CLI behavior without additive feature language', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-report-fix.md',
      '"@fluojs/cli": patch',
      'Fix `fluo inspect --report` summary validation without changing the documented artifact contract.',
    );

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' });

    expect(result.checkedIntents).toMatchObject([{ bump: 'patch', packageName: '@fluojs/cli' }]);
    expect(result.checkedPatchCliFeatureDowngrades).toEqual([]);
  });

  it('allows patch changesets that add validation for documented CLI artifact parity without changing the contract', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-report-validation.md',
      '"@fluojs/cli": patch',
      'Add validation for `fluo inspect --report` output parity without changing the documented artifact contract.',
    );

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' });

    expect(result.checkedIntents).toMatchObject([{ bump: 'patch', packageName: '@fluojs/cli' }]);
    expect(result.checkedPatchCliFeatureDowngrades).toEqual([]);
  });

  it('rejects patch changesets that add README-documented CLI commands outside the prior fixed marker list', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-static-preview-serve.md',
      '"@fluojs/cli": patch',
      'Add `fluo serve` command for README-documented static preview workflows.',
    );

    expect(() =>
      verifyChangesetReleaseLane(
        { changesetDirectory: directory, lane: 'stable' },
        {
          readCliReadme: () =>
            '# @fluojs/cli\n\n## Static Preview\n\n```bash\nfluo serve ./dist --static-preview\n```\n\nUse `fluo serve` for README-documented static preview workflows.\n',
        },
      ),
    ).toThrow(/public CLI feature additions classified as patch.*fluo serve/us);
  });

  it('rejects patch changesets that allow README-documented CLI commands', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-static-preview-serve.md',
      '"@fluojs/cli": patch',
      'Allow `fluo serve` command for README-documented static preview workflows.',
    );

    expect(() =>
      verifyChangesetReleaseLane(
        { changesetDirectory: directory, lane: 'stable' },
        {
          readCliReadme: () =>
            '# @fluojs/cli\n\n## Static Preview\n\n```bash\nfluo serve ./dist --static-preview\n```\n\nUse `fluo serve` for README-documented static preview workflows.\n',
        },
      ),
    ).toThrow(/public CLI feature additions classified as patch.*fluo serve/us);
  });

  it('allows patch changesets that add lifecycle guardrails without changing documented behavior', () => {
    const directory = createChangesetDirectory();
    writeChangeset(
      directory,
      'cli-lifecycle-guardrails.md',
      '"@fluojs/cli": patch',
      'Added lifecycle guardrails to avoid duplicate restart loops without changing the documented behavior.',
    );

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' });

    expect(result.checkedIntents).toMatchObject([{ bump: 'patch', packageName: '@fluojs/cli' }]);
    expect(result.checkedPatchCliFeatureDowngrades).toEqual([]);
  });

  it('rejects generated patch changelog sections that describe public CLI feature additions', () => {
    const directory = createChangesetDirectory();

    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [
            {
              bump: 'patch',
              filePath: 'packages/cli/package.json',
              nextVersion: '1.0.7',
              packageName: '@fluojs/cli',
              previousVersion: '1.0.6',
            },
          ],
          collectStableNodeEngineRangeNarrowings: () => [],
          existsSync: (targetPath: string) => targetPath.endsWith('packages/cli/CHANGELOG.md'),
          readFileSync: () =>
            '# @fluojs/cli\n\n## 1.0.7\n\n### Patch Changes\n\n- Support documented TypeScript source module paths in `fluo inspect`.\n',
        },
      ),
    ).toThrow(/public CLI feature additions classified as patch.*fluo inspect/us);
  });

  it('evaluates generated CLI patch changelog entries independently', () => {
    const directory = createChangesetDirectory();

    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      {
        collectPackageVersionDeltas: () => [
          {
            bump: 'patch',
            filePath: 'packages/cli/package.json',
            nextVersion: '1.0.7',
            packageName: '@fluojs/cli',
            previousVersion: '1.0.6',
          },
        ],
        collectStableNodeEngineRangeNarrowings: () => [],
        existsSync: (targetPath: string) => targetPath.endsWith('packages/cli/CHANGELOG.md'),
        readCliReadme: () => '# @fluojs/cli\n\nUse `fluo inspect` to inspect an application.\n',
        readFileSync: () =>
          '# @fluojs/cli\n\n## 1.0.7\n\n### Patch Changes\n\n- Add an explicit metadata preload entrypoint.\n\n- Fix `fluo inspect` output without changing its contract.\n',
      },
    );

    expect(result.checkedPatchCliFeatureDowngrades).toEqual([]);
  });

  it('rejects generated Studio patch changelog sections that narrow route kinds', () => {
    const directory = createChangesetDirectory();

    expect(() =>
      verifyChangesetReleaseLane(
        { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
        {
          collectPackageVersionDeltas: () => [
            {
              bump: 'patch',
              filePath: 'packages/studio/package.json',
              nextVersion: '1.0.9',
              packageName: '@fluojs/studio',
              previousVersion: '1.0.8',
            },
          ],
          collectStableNodeEngineRangeNarrowings: () => [],
          existsSync: (targetPath: string) => targetPath.endsWith('packages/studio/CHANGELOG.md'),
          readFileSync: () =>
            '# @fluojs/studio\n\n## 1.0.9\n\n### Patch Changes\n\n- Reject unknown supplied route kinds in static and live Studio artifacts.\n',
        },
      ),
    ).toThrow(/Studio route-kind input-contract narrowing classified as patch.*unknown supplied route kinds/us);
  });

  it('allows major package version deltas with major changelog evidence', () => {
    const directory = createChangesetDirectory();

    const result = verifyChangesetReleaseLane(
      { baseRef: 'origin/main', changesetDirectory: directory, lane: 'stable' },
      {
        collectPackageVersionDeltas: () => [
          {
            bump: 'major',
            filePath: 'packages/core/package.json',
            nextVersion: '2.0.0',
            packageName: '@fluojs/core',
            previousVersion: '1.0.0',
          },
        ],
        collectStableNodeEngineRangeNarrowings: () => [],
        existsSync: (targetPath: string) => targetPath.endsWith('packages/core/CHANGELOG.md'),
        readFileSync: () =>
          `# @fluojs/core\n\n## 2.0.0\n\n### Major Changes\n\n- Remove a deprecated public API.\n`,
      },
    );

    expect(result.checkedDependencyOnlyMajorVersionDeltas).toEqual([]);
  });

  it('allows all semver bump intents on the prerelease lane', () => {
    const directory = createChangesetDirectory();
    writeChangeset(directory, 'fix-runtime.md', '"@fluojs/runtime": patch');
    writeChangeset(directory, 'feature-core.md', '"@fluojs/core": minor');
    writeChangeset(directory, 'breaking-slack.md', '"@fluojs/slack": major');

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'prerelease' });

    expect(result.checkedIntents).toMatchObject([{ bump: 'major' }, { bump: 'minor' }, { bump: 'patch' }]);
    expect(result.allowedBumps).toEqual(['patch', 'minor', 'major']);
  });

  it('rejects unknown lanes', () => {
    const directory = createChangesetDirectory();

    expect(() => main(['--lane=minor', '--changeset-dir', directory])).toThrow(/unknown lane "minor"/);
  });

  it('ignores the generated Changesets README', () => {
    const directory = createChangesetDirectory();
    writeFileSync(join(directory, 'README.md'), '# Changesets\n', 'utf8');

    const result = verifyChangesetReleaseLane({ changesetDirectory: directory, lane: 'stable' });

    expect(result.checkedIntents).toEqual([]);
  });
});
import { execFileSync } from 'node:child_process';
