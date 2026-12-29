import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReleaseCommandError,
  buildSummary,
  runCanonicalReleaseReadinessVerificationCommands,
  runReleaseCommand,
  runReleaseReadinessVerification,
} from './verify-release-readiness.mjs';

const releaseFixtures: string[] = [];
afterEach(() => {
  for (const root of releaseFixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

function releaseCheckout(baseApps = false) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-release-3941-'));
  releaseFixtures.push(root);
  const put = (path: string, source = 'import { test } from "vitest"; test("fixture", () => {});') => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  put('tooling/ci/local-verification-manifest.json', readFileSync(new URL('../ci/local-verification-manifest.json', import.meta.url), 'utf8'));
  for (const path of ['packages/core/value.test.ts', 'integration-apps/minimal/value.test.ts', 'tooling/release/value.test.ts']) put(path);
  if (baseApps) put('apps/docs/value.test.ts');
  git('init', '-q');
  git('add', '.');
  const baseSha = git('write-tree'); // A real base tree; no fixture or worktree commit.
  return { root, baseSha, put };
}

describe('release readiness catalog selection', () => {
  it('canonical commands: absent apps -> retains build/typecheck and every non-apps command', () => {
    const context = releaseCheckout();
    const calls: string[] = [];

    const receipt = runCanonicalReleaseReadinessVerificationCommands((command, args) => calls.push(`${command} ${args.join(' ')}`), false, context);

    expect(calls).toEqual([
      'pnpm build', 'pnpm typecheck',
      'pnpm vitest run --project packages --maxWorkers=1',
      'pnpm vitest run --project examples --maxWorkers=1',
      'pnpm vitest run --project tooling --maxWorkers=1',
      'pnpm --dir packages/cli sandbox:matrix',
    ]);
    expect(receipt).toEqual({
      commands: calls,
      notApplicable: [{ project: 'apps', reason: 'no-suite: apps has no matching test files in target checkout' }],
    });
  });

  it('canonical commands: future real apps suite -> selects apps automatically', () => {
    const context = releaseCheckout();
    context.put('apps/docs/value.test.ts');
    const calls: string[] = [];

    const receipt = runCanonicalReleaseReadinessVerificationCommands((command, args) => calls.push(`${command} ${args.join(' ')}`), false, context);

    expect(calls).toContain('pnpm vitest run --project apps --maxWorkers=1');
    expect(receipt.notApplicable).toEqual([]);
  });

  it('canonical commands: excluded artifacts and non-test source -> keep apps no-suite', () => {
    const context = releaseCheckout();
    for (const path of ['apps/docs/.next/ignored.test.ts', 'apps/docs/node_modules/ignored.test.ts', 'apps/docs/value.ts', 'apps/docs/value.spec.ts']) context.put(path);
    const calls: string[] = [];

    const receipt = runCanonicalReleaseReadinessVerificationCommands((command, args) => calls.push(`${command} ${args.join(' ')}`), false, context);

    expect(calls).not.toContain('pnpm vitest run --project apps --maxWorkers=1');
    expect(receipt.notApplicable).toHaveLength(1);
  });

  it('canonical commands: selected apps failure -> propagates original command failure', () => {
    const context = releaseCheckout();
    context.put('apps/docs/value.test.ts');
    const calls: string[] = [];
    const execute = (command: string, args: readonly string[]) => {
      calls.push(`${command} ${args.join(' ')}`);
      runReleaseCommand(command, args, {
        cwd: context.root, spawn: () => ({ status: args.includes('apps') ? 23 : 0, stderr: 'selected failure', stdout: '' }),
        writeOutput: () => {},
      });
    };

    expect(() => runCanonicalReleaseReadinessVerificationCommands(execute, false, context)).toThrow(ReleaseCommandError);
    expect(calls.at(-1)).toBe('pnpm vitest run --project apps --maxWorkers=1');
    expect(calls).toHaveLength(4);
  });

  it.each(['delete', 'excluded-rename', 'owner-rename'])('canonical commands: %s of base apps test -> rejects coverage loss before commands', (operation) => {
    const context = releaseCheckout(true);
    const source = join(context.root, 'apps/docs/value.test.ts');
    if (operation === 'delete') rmSync(source);
    else {
      const destination = operation === 'excluded-rename' ? 'apps/docs/value.ts' : 'apps/other/value.test.ts';
      mkdirSync(dirname(join(context.root, destination)), { recursive: true });
      renameSync(source, join(context.root, destination));
    }
    const run = vi.fn();

    expect(() => runCanonicalReleaseReadinessVerificationCommands(run, false, context)).toThrow(/coverage-loss/);
    expect(run).not.toHaveBeenCalled();
  });

  it('canonical commands: deleted base suite without changed-file hint -> preserves base inventory guard', () => {
    const context = releaseCheckout(true);
    rmSync(join(context.root, 'apps/docs/value.test.ts'));
    const run = vi.fn();

    expect(() => runCanonicalReleaseReadinessVerificationCommands(run, false, { ...context, changedFiles: [] })).toThrow(/coverage-loss: apps suite existed at the base source/);
    expect(run).not.toHaveBeenCalled();
  });

  it('canonical summary: absent apps and reused build -> renders only executed machine commands', () => {
    const context = releaseCheckout();
    const receipt = runCanonicalReleaseReadinessVerificationCommands(() => {}, true, context);

    const summaries = buildSummary([], 'none', receipt);

    for (const summary of [summaries.summary, summaries.summaryKo]) {
      const shippedCommands = [...summary.matchAll(/`(pnpm (?:build|typecheck|vitest run[^`]*|--dir packages\/cli sandbox:matrix))`/g)].map((match) => match[1]);
      expect(shippedCommands).toEqual(receipt.commands);
    }
    expect(receipt.commands).not.toContain('pnpm build');
    expect(receipt.commands).not.toContain('pnpm vitest run --project apps --maxWorkers=1');
  });
});

describe('release readiness subprocess diagnostics', () => {
  it.each([
    ['exit', { status: 23, stderr: 'typecheck failed\n' }],
    ['signal', { signal: 'SIGTERM', status: null, stderr: 'terminated\n' }],
    ['spawn', { error: new Error('pnpm missing'), status: null, stderr: '' }],
  ] as const)('preserves executable, argv, cwd, stderr, and %s failure', (kind, result) => {
    // Given
    const output: string[] = [];

    // When
    const run = () => runReleaseCommand('pnpm', ['typecheck'], {
      cwd: '/release-worktree',
      spawn: () => ({ ...result, stdout: 'diagnostic\n' }),
      writeOutput: (_stream, chunk) => output.push(chunk),
    });

    // Then
    expect(run).toThrow(ReleaseCommandError);
    try {
      run();
    } catch (error) {
      expect(error).toMatchObject({
        details: {
          argv: ['typecheck'],
          command: 'pnpm',
          cwd: '/release-worktree',
          kind,
          stderr: result.stderr,
        },
      });
    }
    expect(output).toContain('diagnostic\n');
    if (result.stderr) expect(output).toContain(result.stderr);
  });

  it('streams command output without bounded spawn buffers', () => {
    // Given
    const spawn = vi.fn(() => ({
      error: undefined,
      signal: null,
      status: 0,
      stderr: null,
      stdout: null,
    }));

    // When
    runReleaseCommand('pnpm', ['vitest', 'run', '--project', 'packages'], {
      cwd: '/release-worktree',
      spawn,
    });

    // Then
    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['vitest', 'run', '--project', 'packages'],
      {
        cwd: '/release-worktree',
        encoding: 'utf8',
        stdio: ['ignore', 'inherit', 'inherit'],
      },
    );
  });

  it('stops canonical commands at the first subprocess failure', () => {
    // Given
    const calls: string[] = [];
    const failure = new Error('typecheck failed');
    const run = (command: string, args: readonly string[]) => {
      calls.push(`${command} ${args.join(' ')}`);
      if (args[0] === 'typecheck') throw failure;
    };

    // When
    const verify = () => runCanonicalReleaseReadinessVerificationCommands(run, false);

    // Then
    expect(verify).toThrow(failure);
    expect(calls).toEqual(['pnpm build', 'pnpm typecheck']);
  });
});

type WorkspacePackageManifestRecord = {
  manifest: Record<string, unknown> & { name: string };
  packageJsonPath: string;
};

function createDependencies() {
  const verificationContext = releaseCheckout();
  verificationContext.put('apps/docs/value.test.ts');
  const changelog = `# Changelog

## [Unreleased]

## [1.0.0-beta.2] - 2026-04-25

### @fluojs/cli

- CLI package-specific release note for beta.2.

### @fluojs/studio

- Studio package-specific release note for beta.2.

## [1.0.0-beta.1] - 2026-04-24

### Changed

- Legacy prerelease CLI release note before intent enforcement.

## [0.1.0] - 2026-04-16

### Changed

- Stable CLI release note.

## [0.1.0-beta.1] - 2026-04-15

### Changed

- Prerelease CLI release note.

## [0.0.0]
`;
  const docs = new Map([
    ['docs/getting-started/quick-start.md', 'pnpm add -g @fluojs/cli\nfluo new my-fluo-app\nThe fluo CLI is your central tool for project scaffolding and component generation.'],
    ['CONTRIBUTING.md', 'pnpm sandbox:create\npnpm sandbox:verify\npnpm sandbox:test'],
    [
      'docs/contracts/release-governance.md',
      '## intended publish surface\n- `@fluojs/cli`\n- `@fluojs/core`\n\npnpm verify:release-readiness\npnpm verify:platform-consistency-governance',
    ],
    ['docs/reference/package-surface.md', '## public package families\n| Core | `@fluojs/cli` `@fluojs/core` |'],
    ['docs/reference/toolchain-contract-matrix.md', '## generated app baseline\n## CLI & scaffolding contracts\n## naming conventions (CLI output)\nfluo new\nfluo inspect'],
    ['packages/cli/README.md', 'canonical CLI'],
    ['packages/cli/CHANGELOG.md', '# @fluojs/cli\n\n## [Unreleased]\n\n## 1.0.0\n'],
    ['packages/core/CHANGELOG.md', '# @fluojs/core\n\n## [Unreleased]\n\n## 1.0.0\n'],
    ['packages/studio/CHANGELOG.md', '# @fluojs/studio\n\n## [Unreleased]\n\n## 1.0.0\n'],
    ['packages/testing/CHANGELOG.md', '# @fluojs/testing\n\n## [Unreleased]\n\n## 1.0.0\n'],
    ['packages/vite/CHANGELOG.md', '# @fluojs/vite\n\n## [Unreleased]\n\n## 1.0.0\n'],
    [
      'packages/cli/src/new/scaffold.ts',
      "import { HealthModule } from '@fluojs/runtime';\nHealthModule.forRoot()\n@Controller('/greeting')\nconst app = await FluoFactory.create(AppModule, {\nadapter: FastifyHttpApplicationAdapter.create({ port })\nawait app.listen();\nFastifyHttpApplicationAdapter.create",
    ],
    ['packages/cli/package.json', JSON.stringify({ bin: { fluo: './bin/fluo.mjs' }, main: './dist/index.js' })],
    ['CHANGELOG.md', changelog],
  ]);

  return {
    verificationContext,
    isReleaseTagExisting: vi.fn(() => false),
    isPublishedVersion: vi.fn(() => false),
    run: vi.fn(),
    read: vi.fn((relativePath) => {
      const value = docs.get(relativePath);
      if (typeof value !== 'string') {
        throw new Error(`Unexpected read: ${relativePath}`);
      }

      return value;
    }),
    existsSync: vi.fn((targetPath) => targetPath.endsWith('/LICENSE') || targetPath.endsWith('/CHANGELOG.md')),
    workspacePackageNames: vi.fn(() => ['@fluojs/cli', '@fluojs/core']),
    workspacePackageManifests: vi.fn<() => WorkspacePackageManifestRecord[]>(() => [
      {
        manifest: {
          name: '@fluojs/cli',
          private: false,
          publishConfig: { access: 'public' },
          dependencies: {
            '@fluojs/core': 'workspace:^',
          },
        },
        packageJsonPath: '/repo/packages/cli/package.json',
      },
      {
        manifest: {
          name: '@fluojs/core',
          private: false,
          publishConfig: { access: 'public' },
        },
        packageJsonPath: '/repo/packages/core/package.json',
      },
    ]),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn<(targetPath: string) => string>(() => changelog),
    writeFileSync: vi.fn(),
  };
}

function createPersistenceChangelogDependencies(changelog: string) {
  const dependencies = createDependencies();
  const baseRead = dependencies.read;
  const baseManifests = dependencies.workspacePackageManifests();

  dependencies.read = vi.fn((relativePath) => {
    if (relativePath === 'docs/contracts/release-governance.md') {
      return '## intended publish surface\n- `@fluojs/cli`\n- `@fluojs/core`\n- `@fluojs/prisma`\n\npnpm verify:release-readiness\npnpm verify:platform-consistency-governance';
    }

    if (relativePath === 'docs/reference/package-surface.md') {
      return '## public package families\n| Core | `@fluojs/cli` `@fluojs/core` `@fluojs/prisma` |';
    }

    if (relativePath === 'packages/prisma/CHANGELOG.md') {
      return changelog;
    }

    return baseRead(relativePath);
  });
  dependencies.workspacePackageNames = vi.fn(() => ['@fluojs/cli', '@fluojs/core', '@fluojs/prisma']);
  dependencies.workspacePackageManifests = vi.fn(() => [
    ...baseManifests,
    {
      manifest: {
        name: '@fluojs/prisma',
        private: false,
        publishConfig: { access: 'public' },
      },
      packageJsonPath: '/repo/packages/prisma/package.json',
    },
  ]);

  return dependencies;
}

function createReleaseIntentRecord(
  version: string,
  packages: Array<{
    disposition: 'release' | 'no-release' | 'downstream-evaluate';
    package: string;
    semver?: 'patch' | 'minor' | 'major' | 'none';
  }>,
) {
  return {
    version,
    packages: packages.map((packageIntent) => ({
      disposition: packageIntent.disposition,
      package: packageIntent.package,
      rationale: `${packageIntent.package} ${packageIntent.disposition} rationale`,
      semver: packageIntent.semver ?? (packageIntent.disposition === 'release' ? 'patch' : 'none'),
      summary: `${packageIntent.package} ${packageIntent.disposition} summary`,
    })),
  };
}

function createCliReleaseIntentRecord(version = '1.0.0-beta.2') {
  return createReleaseIntentRecord(version, [{ disposition: 'release', package: '@fluojs/cli' }]);
}

function modelCoreWithCliAndStudioDownstreams(dependencies: ReturnType<typeof createDependencies>) {
  const baseRead = dependencies.read;

  dependencies.read = vi.fn((relativePath) => {
    if (relativePath === 'docs/contracts/release-governance.md') {
      return '## intended publish surface\n- `@fluojs/cli`\n- `@fluojs/core`\n- `@fluojs/studio`\n- `@fluojs/vite`\n\npnpm verify:release-readiness\npnpm verify:platform-consistency-governance';
    }

    if (relativePath === 'docs/reference/package-surface.md') {
      return '## public package families\n| Core | `@fluojs/cli` `@fluojs/core` `@fluojs/studio` `@fluojs/vite` |';
    }

    return baseRead(relativePath);
  });
  dependencies.workspacePackageNames = vi.fn(() => ['@fluojs/cli', '@fluojs/core', '@fluojs/studio', '@fluojs/vite']);
  dependencies.workspacePackageManifests = vi.fn<() => WorkspacePackageManifestRecord[]>(() => [
    {
      manifest: {
        name: '@fluojs/cli',
        private: false,
        publishConfig: { access: 'public' },
        dependencies: {
          '@fluojs/core': 'workspace:^',
        },
      },
      packageJsonPath: '/repo/packages/cli/package.json',
    },
    {
      manifest: {
        name: '@fluojs/core',
        private: false,
        publishConfig: { access: 'public' },
      },
      packageJsonPath: '/repo/packages/core/package.json',
    },
    {
      manifest: {
        name: '@fluojs/studio',
        private: false,
        publishConfig: { access: 'public' },
        dependencies: {
          '@fluojs/core': 'workspace:^',
        },
      },
      packageJsonPath: '/repo/packages/studio/package.json',
    },
    {
      manifest: {
        name: '@fluojs/vite',
        private: false,
        publishConfig: { access: 'public' },
      },
      packageJsonPath: '/repo/packages/vite/package.json',
    },
  ]);
  (dependencies as ReturnType<typeof createDependencies> & { hasReleaseNotesForPackage: ReturnType<typeof vi.fn> }).hasReleaseNotesForPackage = vi.fn(() => true);
}

describe('runReleaseReadinessVerification', () => {
  it('keeps default verification read-only', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification({}, dependencies);

    expect(result.writeDrafts).toBe(false);
    expect(dependencies.run).toHaveBeenCalledTimes(7);
    expect(dependencies.run.mock.calls).toEqual([
      ['pnpm', ['build']],
      ['pnpm', ['typecheck']],
      ['pnpm', ['vitest', 'run', '--project', 'packages', '--maxWorkers=1']],
      ['pnpm', ['vitest', 'run', '--project', 'apps', '--maxWorkers=1']],
      ['pnpm', ['vitest', 'run', '--project', 'examples', '--maxWorkers=1']],
      ['pnpm', ['vitest', 'run', '--project', 'tooling', '--maxWorkers=1']],
      ['pnpm', ['--dir', 'packages/cli', 'sandbox:matrix']],
    ]);
    expect(dependencies.writeFileSync).not.toHaveBeenCalled();
  });

  it('reuses an explicit prior build without skipping any other readiness gate', () => {
    // Given
    const fullDependencies = createDependencies();
    const fullResult = runReleaseReadinessVerification({}, fullDependencies);
    const dependencies = createDependencies();

    // When
    const result = runReleaseReadinessVerification({ skipBuild: true }, dependencies);

    // Then
    expect(dependencies.run.mock.calls).toEqual(fullDependencies.run.mock.calls.slice(1));
    expect(result.checks).toEqual(fullResult.checks);
    expect(result.verification.commands).toEqual(fullResult.verification.commands.slice(1));
    expect(result.verification.notApplicable).toEqual(fullResult.verification.notApplicable);
    expect(result.writeDrafts).toBe(fullResult.writeDrafts);
    expect(result.writeSummary).toBe(fullResult.writeSummary);
    expect(dependencies.writeFileSync).not.toHaveBeenCalled();
  });

  it.each([0, 1, 2, 3, 4, 5])('stops on remaining readiness command failure %i after reusing a build', (failureIndex) => {
    // Given
    const dependencies = createDependencies();
    let calls = 0;
    dependencies.run.mockImplementation(() => {
      if (calls++ === failureIndex) {
        throw new Error('verification command failed');
      }
    });

    // When / Then
    expect(() => runReleaseReadinessVerification({ skipBuild: true }, dependencies))
      .toThrow('verification command failed');
    expect(dependencies.run.mock.calls[0]).toEqual(['pnpm', ['typecheck']]);
    expect(dependencies.run).toHaveBeenCalledTimes(failureIndex + 1);
    expect(dependencies.writeFileSync).not.toHaveBeenCalled();
  });

  it('accepts split starter adapter shape in release-readiness checks', () => {
    const dependencies = createDependencies();
    const baseRead = dependencies.read;

    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'packages/cli/src/new/scaffold.ts') {
        return [
          "import { HealthModule } from '@fluojs/runtime';",
          'HealthModule.forRoot()',
          "@Controller('/greeting')",
          "const starter = { adapterCall: 'FastifyHttpApplicationAdapter.create({ port })' };",
          'const app = await FluoFactory.create(AppModule, {',
          `adapter: \${starter.adapterCall}`,
          '});',
          'await app.listen();',
          'FastifyHttpApplicationAdapter.create',
        ].join('\n');
      }

      return baseRead(relativePath);
    });

    const result = runReleaseReadinessVerification({}, dependencies);

    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Starter shape and runtime ownership',
          pass: true,
        }),
      ]),
    );
  });

  it('writes draft artifacts only when explicitly requested', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification({ writeDrafts: true }, dependencies);

    expect(result.writeDrafts).toBe(true);
    expect(dependencies.writeFileSync).toHaveBeenCalledTimes(3);
    expect(dependencies.writeFileSync.mock.calls.some(([targetPath]) => String(targetPath).endsWith('/CHANGELOG.md'))).toBe(true);
    expect(
      dependencies.writeFileSync.mock.calls.some(([, content]) =>
        String(content).includes('use `pnpm generate:release-readiness-drafts`') ||
        String(content).includes('`CHANGELOG.md`, `tooling/release/release-readiness-summary.md`'),
      ),
    ).toBe(true);
  });

  it('can write current-run summaries without mutating changelog drafts', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification(
      {
        summaryOutputDirectory: '/tmp/release-readiness',
        writeSummary: true,
      },
      dependencies,
    );

    expect(result.writeDrafts).toBe(false);
    expect(result.writeSummary).toBe(true);
    expect(dependencies.writeFileSync).toHaveBeenCalledTimes(2);
    expect(dependencies.writeFileSync.mock.calls.every(([targetPath]) => !String(targetPath).endsWith('/CHANGELOG.md'))).toBe(true);
    expect(dependencies.writeFileSync.mock.calls.some(([targetPath]) => String(targetPath).includes('/tmp/release-readiness/release-readiness-summary.md'))).toBe(true);
    expect(
      dependencies.writeFileSync.mock.calls.some(([, content]) =>
        String(content).includes('current-run release-readiness summary artifacts generated without mutating `CHANGELOG.md`.'),
      ),
    ).toBe(true);
  });

  it('describes split workspace vitest projects in release-readiness summaries', () => {
    const dependencies = createDependencies();

    runReleaseReadinessVerification(
      {
        summaryOutputDirectory: '/tmp/release-readiness',
        writeSummary: true,
      },
      dependencies,
    );

    const summaryContents = dependencies.writeFileSync.mock.calls.map(([, content]) => String(content)).join('\n');

    expect(summaryContents).toContain('`pnpm vitest run --project packages --maxWorkers=1`');
    expect(summaryContents).toContain('`pnpm vitest run --project apps --maxWorkers=1`');
    expect(summaryContents).toContain('`pnpm vitest run --project examples --maxWorkers=1`');
    expect(summaryContents).toContain('`pnpm vitest run --project tooling --maxWorkers=1`');
    expect(summaryContents).not.toContain('`pnpm test`');
  });

  it.each(['workspace:*', 'workspace:~', 'workspace:^1.2.3'])('fails when a documented public package uses %s instead of workspace:^', (invalidRange) => {
    const dependencies = createDependencies();
    dependencies.workspacePackageManifests = vi.fn(() => [
      {
        manifest: {
          name: '@fluojs/cli',
          private: false,
          publishConfig: { access: 'public' },
          dependencies: {
            '@fluojs/core': invalidRange,
          },
        },
        packageJsonPath: '/repo/packages/cli/package.json',
      },
      {
        manifest: {
          name: '@fluojs/core',
          private: false,
          publishConfig: { access: 'public' },
        },
        packageJsonPath: '/repo/packages/core/package.json',
      },
    ]);

    expect(() => runReleaseReadinessVerification({}, dependencies)).toThrowError(
      'Release readiness check failed: Public internal dependency ranges use workspace:^.',
    );
  });

  it('fails when a public tooling package changelog drops the Unreleased placeholder', () => {
    const dependencies = createDependencies();
    const baseRead = dependencies.read;

    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'packages/cli/CHANGELOG.md') {
        return '# @fluojs/cli\n\n## 1.0.0\n';
      }

      return baseRead(relativePath);
    });

    expect(() => runReleaseReadinessVerification({}, dependencies)).toThrowError(
      /Tooling package changelog baseline.*packages\/cli\/CHANGELOG\.md must keep an `## \[Unreleased\]` section/u,
    );
  });

  it('fails when a foundation package changelog drops the Unreleased placeholder', () => {
    const dependencies = createDependencies();
    const baseRead = dependencies.read;

    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'packages/core/CHANGELOG.md') {
        return '# @fluojs/core\n\n## 1.0.0\n';
      }

      return baseRead(relativePath);
    });

    expect(() => runReleaseReadinessVerification({}, dependencies)).toThrowError(
      /Foundation package changelog baseline.*packages\/core\/CHANGELOG\.md must keep an `## \[Unreleased\]` section/u,
    );
  });

  it.each([
    ['suffix text', '# @fluojs/cli\n\n## [Unreleased] draft\n\n## 1.0.0\n'],
    ['a fenced-only occurrence', '# @fluojs/cli\n\n```md\n## [Unreleased]\n```\n\n## 1.0.0\n'],
    ['duplicate headings', '# @fluojs/cli\n\n## [Unreleased]\n\n## [Unreleased]\n\n## 1.0.0\n'],
    ['a misplaced heading', '# @fluojs/cli\n\n## 1.0.0\n\n## [Unreleased]\n'],
    ['the wrong heading level', '# @fluojs/cli\n\n### [Unreleased]\n\n## 1.0.0\n'],
  ])('fails when a persistence changelog uses %s for Unreleased', (_caseName, changelog) => {
    const dependencies = createPersistenceChangelogDependencies(changelog.replace('@fluojs/cli', '@fluojs/prisma'));

    expect(() => runReleaseReadinessVerification({}, dependencies)).toThrowError(
      /Persistence package changelog baseline.*packages\/prisma\/CHANGELOG\.md/u,
    );
  });

  it('fails when a persistence package changelog drops the Unreleased placeholder', () => {
    const dependencies = createPersistenceChangelogDependencies('# @fluojs/prisma\n\n## 1.0.0\n');

    expect(() => runReleaseReadinessVerification({}, dependencies)).toThrowError(
      /Persistence package changelog baseline.*packages\/prisma\/CHANGELOG\.md: Package CHANGELOG\.md must contain exactly one standalone `## \[Unreleased\]` section/u,
    );
  });

  it('accepts single-package publish preflight for a public prerelease target', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification(
      {
        distTag: 'next',
        targetPackage: '@fluojs/cli',
        targetVersion: '0.1.0-beta.1',
      },
      dependencies,
    );

    expect(result.checks.some((check) => check.label === 'Single-package release internal dependency shape')).toBe(true);
    expect(result.checks.some((check) => check.label === 'Single-package release package notes')).toBe(true);
    expect(result.checks.some((check) => check.label === 'Single-package release target git tag absence')).toBe(true);
    expect(dependencies.isReleaseTagExisting).toHaveBeenCalledWith('@fluojs/cli@0.1.0-beta.1');
    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/cli', '0.1.0-beta.1');
  });

  it('does not require release intents for explicit changed packages before the intent cutoff', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification(
      {
        changedPackages: ['@fluojs/cli'],
        distTag: 'next',
        targetPackage: '@fluojs/cli',
        targetVersion: '1.0.0-beta.1',
      },
      dependencies,
    );

    expect(result.checks.some((check) => check.label.startsWith('Release intent'))).toBe(false);
    expect(result.checks.some((check) => check.label === 'Single-package release package notes')).toBe(true);
    expect(dependencies.isReleaseTagExisting).toHaveBeenCalledWith('@fluojs/cli@1.0.0-beta.1');
    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/cli', '1.0.0-beta.1');
  });

  it('accepts single-package publish preflight for valid package-specific notes after the package-note cutoff', () => {
    const dependencies = createDependencies();

    const result = runReleaseReadinessVerification(
      {
        distTag: 'beta',
        releaseIntentRecords: [createCliReleaseIntentRecord()],
        targetPackage: '@fluojs/cli',
        targetVersion: '1.0.0-beta.2',
      },
      dependencies,
    );

    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Single-package release package notes',
          pass: true,
        }),
        expect.objectContaining({
          label: 'Single-package release target git tag absence',
          pass: true,
        }),
      ]),
    );
    expect(dependencies.isReleaseTagExisting).toHaveBeenCalledWith('@fluojs/cli@1.0.0-beta.2');
    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/cli', '1.0.0-beta.2');
  });

  it('accepts a file-based single release intent record matching the committed schema example', () => {
    const dependencies = createDependencies();
    dependencies.readFileSync = vi.fn((targetPath: string) => {
      if (String(targetPath).endsWith('/tooling/release/intents/cli-beta.2.json')) {
        return JSON.stringify(createCliReleaseIntentRecord());
      }

      throw new Error(`Unexpected file read: ${targetPath}`);
    });

    const result = runReleaseReadinessVerification(
      {
        distTag: 'beta',
        releaseIntentFile: 'tooling/release/intents/cli-beta.2.json',
        targetPackage: '@fluojs/cli',
        targetVersion: '1.0.0-beta.2',
      },
      dependencies,
    );

    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Release intent coverage for affected packages', pass: true }),
        expect.objectContaining({ label: 'Single-package release target intent disposition', pass: true }),
      ]),
    );
    expect(dependencies.readFileSync).toHaveBeenCalledWith(
      expect.stringContaining('/tooling/release/intents/cli-beta.2.json'),
      'utf8',
    );
    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/cli', '1.0.0-beta.2');
  });

  it('fails when a changed public package has no release intent after the cutoff', () => {
    const dependencies = createDependencies();

    expect(() =>
      runReleaseReadinessVerification(
        {
          changedPackages: ['@fluojs/cli'],
          distTag: 'beta',
          releaseIntentRecords: [
            createReleaseIntentRecord('1.0.0-beta.2', [{ disposition: 'no-release', package: '@fluojs/core', semver: 'none' }]),
          ],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Missing release intent or evaluation decision for affected package\(s\): @fluojs\/cli/u);
    expect(dependencies.isReleaseTagExisting).not.toHaveBeenCalled();
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('fails when release intent records reference unknown public packages', () => {
    const dependencies = createDependencies();

    expect(() =>
      runReleaseReadinessVerification(
        {
          changedPackages: ['@fluojs/cli'],
          distTag: 'beta',
          releaseIntentRecords: [
            createReleaseIntentRecord('1.0.0-beta.2', [
              { disposition: 'release', package: '@fluojs/cli' },
              { disposition: 'no-release', package: '@fluojs/unknown', semver: 'none' },
            ]),
          ],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/references unknown public workspace package @fluojs\/unknown/u);
  });

  it('fails when downstream impacted packages have no evaluation decision', () => {
    const dependencies = createDependencies();
    modelCoreWithCliAndStudioDownstreams(dependencies);

    expect(() =>
      runReleaseReadinessVerification(
        {
          changedPackages: ['@fluojs/core'],
          distTag: 'beta',
          releaseIntentRecords: [
            createReleaseIntentRecord('1.0.0-beta.2', [{ disposition: 'release', package: '@fluojs/core' }]),
          ],
          targetPackage: '@fluojs/core',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Missing release intent or evaluation decision.*@fluojs\/cli, @fluojs\/studio/u);
    expect(dependencies.isReleaseTagExisting).not.toHaveBeenCalled();
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('passes with a target release intent and downstream no-release or evaluation decisions', () => {
    const dependencies = createDependencies();
    modelCoreWithCliAndStudioDownstreams(dependencies);

    const result = runReleaseReadinessVerification(
      {
        changedPackages: ['@fluojs/core'],
        distTag: 'beta',
        releaseIntentRecords: [
          createReleaseIntentRecord('1.0.0-beta.2', [
            { disposition: 'release', package: '@fluojs/core' },
            { disposition: 'no-release', package: '@fluojs/cli', semver: 'none' },
            { disposition: 'downstream-evaluate', package: '@fluojs/studio', semver: 'none' },
          ]),
        ],
        targetPackage: '@fluojs/core',
        targetVersion: '1.0.0-beta.2',
      },
      dependencies,
    );

    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Release intent coverage for affected packages', pass: true }),
        expect.objectContaining({ label: 'Release intent downstream evaluation decisions', pass: true }),
        expect.objectContaining({ label: 'Single-package release target intent disposition', pass: true }),
      ]),
    );
    expect(dependencies.isReleaseTagExisting).toHaveBeenCalledWith('@fluojs/core@1.0.0-beta.2');
    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/core', '1.0.0-beta.2');
  });

  it('fails when a single-package prerelease tries to use the latest dist-tag', () => {
    const dependencies = createDependencies();

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'latest',
          targetPackage: '@fluojs/cli',
          targetVersion: '0.1.0-beta.1',
        },
        dependencies,
      ),
    ).toThrowError('Release readiness check failed: Single-package release prerelease alignment.');
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('keeps stable releases aligned to the latest dist-tag', () => {
    const dependencies = createDependencies();

    runReleaseReadinessVerification(
      {
        distTag: 'latest',
        targetPackage: '@fluojs/cli',
        targetVersion: '0.1.0',
      },
      dependencies,
    );

    expect(dependencies.isPublishedVersion).toHaveBeenCalledWith('@fluojs/cli', '0.1.0');
  });

  it('fails when a stable single-package release uses a non-latest dist-tag', () => {
    const dependencies = createDependencies();

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'beta',
          targetPackage: '@fluojs/cli',
          targetVersion: '0.1.0',
        },
        dependencies,
      ),
    ).toThrowError('Release readiness check failed: Single-package release prerelease alignment.');
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('fails before publish when package-specific notes are missing for the target package and version', () => {
    const dependencies = createDependencies();
    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'CHANGELOG.md') {
        return `# Changelog

## [Unreleased]

## [1.0.0-beta.2] - 2026-04-25

### @fluojs/studio

- Studio package-specific release note for beta.2.

## [0.0.0]
`;
      }

      return createDependencies().read(relativePath);
    });

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'beta',
          releaseIntentRecords: [createCliReleaseIntentRecord()],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Missing package release notes.*@fluojs\/cli.*1\.0\.0-beta\.2/u);
    expect(dependencies.isReleaseTagExisting).not.toHaveBeenCalled();
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('fails before publish when post-cutoff package notes are ambiguous generic notes', () => {
    const dependencies = createDependencies();
    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'CHANGELOG.md') {
        return `# Changelog

## [Unreleased]

## [1.0.0-beta.2] - 2026-04-25

### Changed

- Generic beta.2 note without a package subsection.

## [0.0.0]
`;
      }

      return createDependencies().read(relativePath);
    });

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'beta',
          releaseIntentRecords: [createCliReleaseIntentRecord()],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Ambiguous generic release notes.*@fluojs\/cli.*1\.0\.0-beta\.2/u);
    expect(dependencies.isReleaseTagExisting).not.toHaveBeenCalled();
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('fails before publish when duplicate package notes exist for the target package and version', () => {
    const dependencies = createDependencies();
    dependencies.read = vi.fn((relativePath) => {
      if (relativePath === 'CHANGELOG.md') {
        return `# Changelog

## [Unreleased]

## [1.0.0-beta.2] - 2026-04-25

### @fluojs/cli

- First CLI note.

### @fluojs/cli

- Duplicate CLI note.

## [0.0.0]
`;
      }

      return createDependencies().read(relativePath);
    });

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'beta',
          releaseIntentRecords: [createCliReleaseIntentRecord()],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Duplicate package release notes.*@fluojs\/cli.*1\.0\.0-beta\.2/u);
    expect(dependencies.isReleaseTagExisting).not.toHaveBeenCalled();
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it('fails before publish when the target release tag already exists', () => {
    const dependencies = createDependencies();
    dependencies.isReleaseTagExisting = vi.fn(() => true);

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'beta',
          releaseIntentRecords: [createCliReleaseIntentRecord()],
          targetPackage: '@fluojs/cli',
          targetVersion: '1.0.0-beta.2',
        },
        dependencies,
      ),
    ).toThrowError(/Release readiness check failed: Single-package release target git tag absence.*@fluojs\/cli@1\.0\.0-beta\.2/u);
    expect(dependencies.isReleaseTagExisting).toHaveBeenCalledWith('@fluojs/cli@1.0.0-beta.2');
    expect(dependencies.isPublishedVersion).not.toHaveBeenCalled();
  });

  it.each(['@fluojs/private-devtool', '@example/public-devtool'])(
    'fails when publishable public workspace %s is outside the intended publish surface',
    (packageName) => {
      const dependencies = createDependencies();
      dependencies.workspacePackageNames = vi.fn(() => ['@fluojs/cli', '@fluojs/core', packageName]);
      dependencies.workspacePackageManifests = vi.fn(() => [
        {
          manifest: {
            name: '@fluojs/cli',
            dependencies: {
              '@fluojs/core': 'workspace:^',
            },
            private: false,
            publishConfig: { access: 'public' },
          },
          packageJsonPath: '/repo/packages/cli/package.json',
        },
        {
          manifest: {
            name: '@fluojs/core',
            private: false,
            publishConfig: { access: 'public' },
          },
          packageJsonPath: '/repo/packages/core/package.json',
        },
        {
          manifest: {
            name: packageName,
            private: false,
            publishConfig: { access: 'public' },
          },
          packageJsonPath: '/repo/packages/public-devtool/package.json',
        },
      ]);

      expect(() =>
        runReleaseReadinessVerification(
          {
            distTag: 'latest',
            targetPackage: packageName,
            targetVersion: '0.1.0',
          },
          dependencies,
        ),
      ).toThrowError('Release readiness check failed: Publishable workspace surface is explicitly allowlisted.');
    },
  );

  it('fails when a single-package target depends on a non-public internal workspace package', () => {
    const dependencies = createDependencies();
    dependencies.workspacePackageNames = vi.fn(() => ['@fluojs/cli', '@fluojs/core', '@fluojs/private-devtool']);
    dependencies.workspacePackageManifests = vi.fn(() => [
      {
        manifest: {
          name: '@fluojs/cli',
          dependencies: {
            '@fluojs/core': 'workspace:^',
            '@fluojs/private-devtool': 'workspace:^',
          },
          private: false,
          publishConfig: { access: 'public' },
        },
        packageJsonPath: '/repo/packages/cli/package.json',
      },
      {
        manifest: {
          name: '@fluojs/core',
          private: false,
          publishConfig: { access: 'public' },
        },
        packageJsonPath: '/repo/packages/core/package.json',
      },
      {
        manifest: {
          name: '@fluojs/private-devtool',
          private: true,
        },
        packageJsonPath: '/repo/packages/private-devtool/package.json',
      },
    ]);

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'latest',
          targetPackage: '@fluojs/cli',
          targetVersion: '0.1.0',
        },
        dependencies,
      ),
    ).toThrowError('Release readiness check failed: Single-package release internal dependency shape.');
  });

  it('fails when the target version is already published', () => {
    const dependencies = createDependencies();
    dependencies.isPublishedVersion = vi.fn(() => true);

    expect(() =>
      runReleaseReadinessVerification(
        {
          distTag: 'latest',
          targetPackage: '@fluojs/cli',
          targetVersion: '0.1.0',
        },
        dependencies,
      ),
    ).toThrowError('Release readiness check failed: Single-package release version publishability.');
  });
});
