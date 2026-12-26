import { beforeEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createWorkspaceArtifactWriter } from '../../../../tooling/scripts/run-workspace-build-closure.mjs';

import { copyEmailWorkspace, createPackedEmailConsumer } from './packed-consumer.fixture.js';

let failedPack: { command: string; args: readonly string[]; cwd: string } | undefined;
let rejectPack = false;
let workspace: string;

beforeEach(({ onTestFinished }) => {
  workspace = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-email-writer-')));
  onTestFinished(() => rmSync(workspace, { force: true, recursive: true }));
  copyEmailWorkspace(workspace);
});

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: (...args: Parameters<typeof actual.spawnSync>) => {
      if (rejectPack && args[0] === 'pnpm' && args[1]?.[0] === 'pack') {
        failedPack = { command: args[0], args: args[1], cwd: String(args[2]?.cwd) };
        return actual.spawnSync(
          process.execPath,
          ['-e', "process.stderr.write('injected pnpm pack failure\\n'); process.exit(17);"],
          args[2],
        );
      }
      return actual.spawnSync(...args);
    },
  };
});

it(
  'propagates pnpm pack failure and releases the consumer snapshot and temporary root',
  async () => {
    const packageRoot = join(workspace, 'packages/email');
    const writer = createWorkspaceArtifactWriter(join(packageRoot, 'dist'), workspace, { timeoutMs: 180_000 });
    try {
      await writer.ready;
      rejectPack = true;
      expect(() => createPackedEmailConsumer(workspace, () => {
        expect(writer.attempt()).toMatchObject({ event: 'blocked', pid: writer.child.pid });
        expect(writer.child.pid).not.toBe(process.pid);
      })).toThrow(`pnpm pack in ${packageRoot} failed with status 17.\ninjected pnpm pack failure`);
      expect(failedPack).toEqual({
        command: 'pnpm',
        args: ['pack', '--json', '--pack-destination', expect.any(String)],
        cwd: packageRoot,
      });
      const sandbox = dirname(failedPack?.args[3] ?? '');
      expect(sandbox).toMatch(/fluo-email-clean-consumer-[^/]+$/u);
      expect(existsSync(sandbox)).toBe(false);
      expect((await writer.exited)[0]).toBe(0);
      expect(writer.events).toEqual(['ready', 'attempt', 'blocked', 'completed']);
      expect(existsSync(join(packageRoot, 'dist'))).toBe(false);
    } finally {
      rejectPack = false;
      failedPack = undefined;
      await writer.stop();
    }
  },
  180_000,
);

it(
  'imports the packed root without transport peers and typechecks Node consumers with optional or bundled types',
  async ({ onTestFinished }) => {
    const studioDist = join(workspace, 'packages/studio/dist');
    const studioWriter = createWorkspaceArtifactWriter(studioDist, workspace, { timeoutMs: 180_000 });
    onTestFinished(() => studioWriter.stop());
    const emailDist = join(workspace, 'packages/email/dist');
    const writer = createWorkspaceArtifactWriter(emailDist, workspace, { timeoutMs: 180_000 });
    let consumer: ReturnType<typeof createPackedEmailConsumer> | undefined;
    let installations: string | undefined;

    try {
      await Promise.all([writer.ready, studioWriter.ready]);
      consumer = createPackedEmailConsumer(workspace, () => {
        expect(writer.attempt()).toMatchObject({ event: 'blocked', pid: writer.child.pid });
        expect(writer.child.pid).not.toBe(process.pid);
        expect(studioWriter.attempt()).toMatchObject({ event: 'blocked', pid: studioWriter.child.pid });
      });
      // Workspace reads ended at the stable packed snapshot, before tarball typecheck.
      expect((await writer.exited)[0]).toBe(0);
      expect(writer.events).toEqual(['ready', 'attempt', 'blocked', 'completed']);
      expect((await studioWriter.exited)[0]).toBe(0);
      expect(studioWriter.events).toEqual(['ready', 'attempt', 'blocked', 'completed']);
      expect(existsSync(emailDist)).toBe(false);
      expect(existsSync(studioDist)).toBe(false);
      expect(consumer.packedManifest.peerDependencies?.['@types/nodemailer']).toBe('^8.0.0');
      expect(consumer.packedManifest.peerDependenciesMeta?.['@types/nodemailer']?.optional).toBe(true);
      expect(consumer.compilerOptions.skipLibCheck).toBe(false);
      expect(consumer.typecheck()).toMatchObject({ status: 0 });

      installations = mkdtempSync(join(tmpdir(), 'fluo-email-install-matrix-'));
      const { dependencies }: { readonly dependencies: Readonly<Record<string, string>> } =
        JSON.parse(readFileSync(join(consumer.directory, 'package.json'), 'utf8'));
      const compilerConfig = {
        compilerOptions: {
          module: 'ESNext',
          moduleResolution: 'Bundler',
          noEmit: true,
          strict: true,
          skipLibCheck: false,
          types: ['node'],
        },
        include: ['src/**/*.ts'],
      };
      const nodeExample = readFileSync(join(consumer.directory, 'src', 'index.ts'), 'utf8');
      // pnpm's Vitest shim injects workspace modules through NODE_PATH.
      const environment = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' };
      for (const scenario of ['root', 'bundled-types'] as const) {
        const directory = join(installations, scenario);
        const scenarioDependencies = Object.fromEntries(Object.entries(dependencies).filter(([name]) =>
          name !== '@types/nodemailer' && name !== '@fluojs/queue' && (scenario === 'bundled-types' || name !== 'nodemailer'),
        ));
        mkdirSync(directory);
        writeFileSync(
          join(directory, 'package.json'),
          JSON.stringify({ name: `email-${scenario}-consumer`, private: true, type: 'module', dependencies: scenarioDependencies }),
        );
        const install = spawnSync(
          'npm',
          ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
          { cwd: directory, env: environment, encoding: 'utf8', timeout: 180_000 },
        );
        expect(install.error).toBeUndefined();
        expect(install.status, `${scenario} install:\n${install.stdout}\n${install.stderr}`).toBe(0);

        if (scenario === 'root') {
          const imported = spawnSync(
            process.execPath,
            ['--input-type=module', '--eval', [
              "import assert from 'node:assert/strict';",
              "import { createRequire } from 'node:module';",
              "const requireEmail = createRequire(import.meta.resolve('@fluojs/email'));",
              "for (const peer of ['@fluojs/queue', 'nodemailer']) {",
              "  assert.throws(() => requireEmail.resolve(peer), { code: 'MODULE_NOT_FOUND' });",
              '}',
              "const { EmailService } = await import('@fluojs/email');",
              "assert.equal(typeof EmailService, 'function');",
            ].join('\n')],
            { cwd: directory, env: environment, encoding: 'utf8', timeout: 180_000 },
          );
          expect(imported.error).toBeUndefined();
          expect(imported.status, `root ESM import:\n${imported.stdout}\n${imported.stderr}`).toBe(0);
        } else {
          const installedPaths = readdirSync(join(directory, 'node_modules'), { recursive: true, encoding: 'utf8' });
          expect(
            installedPaths.filter((path) => /(^|\/)@types\/nodemailer(?:\/|$)/u.test(path)),
            'bundled-types consumer must not install @types/nodemailer anywhere in its tree',
          ).toEqual([]);
          writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify(compilerConfig));
          mkdirSync(join(directory, 'src'));
          writeFileSync(join(directory, 'src', 'index.ts'), nodeExample);
          const compiled = spawnSync(
            process.execPath,
            [join(directory, 'node_modules', 'typescript', 'bin', 'tsc'), '--project', 'tsconfig.json'],
            { cwd: directory, env: environment, encoding: 'utf8', timeout: 180_000 },
          );
          expect(compiled.error).toBeUndefined();
          expect(compiled.status, `bundled-types compilation:\n${compiled.stdout}\n${compiled.stderr}`).toBe(0);
        }
      }
    } finally {
      if (installations) {
        rmSync(installations, { recursive: true, force: true });
      }
      consumer?.cleanup();
      await writer.stop();
    }
  },
  180_000,
);
