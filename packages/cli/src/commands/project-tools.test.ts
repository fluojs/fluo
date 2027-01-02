import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { runCli } from '../cli.js';
import { findProject, resolveQualityTool, resolveViteModule } from './project-tools.js';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true });
});

function workspace(dependencies: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo tools ')));
  directories.push(root);
  const app = join(root, 'apps', 'child');
  const cwd = join(app, 'src');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['apps/*'], devDependencies: dependencies }));
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ devDependencies: dependencies, packageManager: 'bun@1.4.5' }),
  );
  const stdout: string[] = [];
  const stderr: string[] = [];
  const run = (argv: string[]) =>
    runCli(argv, {
      cwd,
      env: { PATH: join(root, 'node_modules', '.bin') },
      updateCheck: false,
      stdout: { write: (line) => stdout.push(line) },
      stderr: { write: (line) => stderr.push(line) },
    });
  return { app, root, run, stdout, stderr };
}

function install(directory: string, name: string, version: string) {
  const pkg = join(directory, 'node_modules', name);
  const command = name === 'typescript' ? 'tsc' : name;
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name, version, bin: { [command]: './entry.mjs' } }));
  const entry = join(pkg, 'entry.mjs');
  writeFileSync(entry, 'console.log(JSON.stringify([process.argv[1], process.cwd(), ...process.argv.slice(2)]));');
  return entry;
}

function recordHoists(root: string, tools: Record<string, [specifier: string, version: string]>) {
  const devDependencies: Record<string, string> = {};
  const packages: Record<string, unknown> = { 'apps/child': { devDependencies } };
  for (const [name, [specifier, version]] of Object.entries(tools)) {
    devDependencies[name] = specifier;
    packages[`node_modules/${name}`] = {
      version,
      resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
    };
  }
  writeFileSync(join(root, 'node_modules/.package-lock.json'), JSON.stringify({ packages }));
}

it('runs the declared workspace Vitest bin from the child root even below it', async () => {
  const { app, root, run, stdout, stderr } = workspace({ vitest: '^4.1.0' });
  const entry = install(root, 'vitest', '4.1.12');
  recordHoists(root, { vitest: ['^4.1.0', '4.1.12'] });
  expect(await run(['test', '-t', 'a b']), stderr.join('')).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run', '-t', 'a b']);
});

it.each(['^4.1.0', '*'])('requires the npm member to use the shared installation for %s', async (spec) => {
  const { root, app, run, stdout, stderr } = workspace({ vitest: spec });
  const entry = install(root, 'vitest', '4.1.12');
  const installed = { version: '4.1.12', resolved: 'https://registry.npmjs.org/vitest/-/vitest-4.1.12.tgz' };
  const record = (packages: Record<string, unknown>) =>
    writeFileSync(join(root, 'node_modules/.package-lock.json'), JSON.stringify({ packages }));
  const member = { devDependencies: { vitest: spec } };
  const shared = { 'apps/child': member, 'node_modules/vitest': installed };

  // The requested lock is not evidence that this member was installed.
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages: shared }));
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  expect(stderr.join('')).toContain('Vitest is not installed');
  stderr.length = 0;

  record({ ...shared, 'apps/child': {} });
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('Vitest is not installed');
  record({ ...shared, 'apps/child/node_modules/vitest': installed });
  expect(await run(['test'])).toBe(1);
  record({ ...shared, 'node_modules/vitest': { ...installed, version: '4.1.11' } });
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);

  record(shared);
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it.each(['latest', '*', '^8.4.0'])('checks the pnpm member resolution for %s before building', async (spec) => {
  const { root, app, run, stdout } = workspace({ vite: spec, typescript: '6.0.2' });
  const vite = install(root, 'vite', '8.4.6');
  const tsc = install(root, 'typescript', '6.0.2');
  const lock = join(root, 'node_modules/.pnpm');
  mkdirSync(lock);
  const compiler = { specifier: '6.0.2', version: '6.0.2' };
  const tool = { specifier: spec, version: '8.4.6(@types/node@24.0.0)' };
  const record = (devDependencies: Record<string, unknown>) =>
    writeFileSync(
      join(lock, 'lock.yaml'),
      JSON.stringify({
        importers: {
          '.': { devDependencies: { vite: tool, typescript: compiler } },
          'apps/child': { devDependencies },
        },
      }),
    );

  record({ typescript: compiler });
  expect(await run(['build'])).toBe(1);
  record({ vite: tool });
  expect(await run(['build'])).toBe(1);
  record({ vite: { ...tool, version: '8.4.5' }, typescript: compiler });
  expect(await run(['build'])).toBe(1);
  expect(stdout).toEqual([]);

  record({ vite: tool, typescript: compiler });
  expect(await run(['build'])).toBe(0);
  expect(stdout.join('')).toBe(
    `${JSON.stringify([vite, app, 'build'])}\n${JSON.stringify([tsc, app, '-p', 'tsconfig.build.json'])}\n`,
  );
});

it('only reuses the isolated pnpm root link when the complete peer instance matches', async () => {
  const { root, app, run, stdout, stderr } = workspace({ vitest: '4.1.12' });
  const entry = install(join(root, 'selected'), 'vitest', '4.1.12');
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '.pnpm'), { recursive: true });
  symlinkSync(join(root, 'selected/node_modules/vitest'), join(modules, 'vitest'), 'junction');
  writeFileSync(join(modules, '.modules.yaml'), 'nodeLinker: isolated\n');
  const importer = (vite: string) => ({
    devDependencies: { vitest: { specifier: '4.1.12', version: `4.1.12(vite@${vite})` } },
  });
  const record = (appVite: string) =>
    writeFileSync(
      join(modules, '.pnpm/lock.yaml'),
      JSON.stringify({ importers: { '.': importer('8.2.4'), 'apps/child': importer(appVite) } }),
    );

  record('8.4.6');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('Vitest is not installed');
  expect(stdout).toEqual([]);
  record('8.2.4');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it('requires pnpm to place the requested peer instance at the selected hoist location', async () => {
  const { root, app, run, stdout } = workspace({ vitest: '4.1.12' });
  const entry = install(root, 'vitest', '4.1.12');
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '.pnpm'));
  const version = '4.1.12(vite@8.4.6)';
  const child = { devDependencies: { vitest: { specifier: '4.1.12', version } } };
  writeFileSync(join(modules, '.pnpm/lock.yaml'), JSON.stringify({ importers: { '.': {}, 'apps/child': child } }));
  const record = (hoistedLocations: Record<string, string[]>) =>
    writeFileSync(join(modules, '.modules.yaml'), JSON.stringify({ nodeLinker: 'hoisted', hoistedLocations }));

  record({
    'vitest@4.1.12(vite@8.2.4)': ['node_modules/vitest'],
    [`vitest@${version}`]: ['apps/other/node_modules/vitest'],
  });
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  record({ [`vitest@${version}`]: ['node_modules/vitest'] });
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it('checks the Bun workspace record instead of accepting a root-only registry package', async () => {
  const { root, app, run, stdout } = workspace({ vitest: '*' });
  const entry = install(root, 'vitest', '4.1.12');
  const record = (member: object) =>
    writeFileSync(
      join(root, 'bun.lock'),
      JSON.stringify({
        workspaces: { '': { devDependencies: { vitest: '*' } }, 'apps/child': member },
        packages: { vitest: ['vitest@4.1.12', '', {}] },
      }),
    );
  record({ name: 'child' });
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  record({ name: 'child', devDependencies: { vitest: '*' } });
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it('uses the optional override for both a matching installation and a version mismatch', async () => {
  const { app, run, stdout, stderr } = workspace({});
  const entry = install(app, 'vitest', '4.1.12');
  const declare = (vitest: string) =>
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { vitest: '^3.0.0' }, optionalDependencies: { vitest } }),
    );

  declare('4.1.12');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
  stdout.length = 0;

  declare('3.2.1');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('expected 3.2.1');
  expect(stderr.join('')).toContain('found 4.1.12');
  expect(stdout).toEqual([]);
});

it('distinguishes an explicit empty range from an absent declaration for the same local Vitest', async () => {
  const { app, run, stdout, stderr } = workspace({ vitest: '' });
  const entry = install(app, 'vitest', '5.1.2');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
  stdout.length = 0;

  writeFileSync(join(app, 'package.json'), '{}');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('not declared');
  expect(stdout).toEqual([]);
});

it('resolves an empty range through workspace membership, not an arbitrary parent', async () => {
  const { app, root, run, stdout, stderr } = workspace({ vitest: '' });
  const entry = install(root, 'vitest', '4.1.12');
  recordHoists(root, { vitest: ['', '4.1.12'] });
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
  stdout.length = 0;

  writeFileSync(join(root, 'package.json'), '{"workspaces":["other/*"]}');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('Vitest is not installed');
  expect(stderr.join('')).not.toContain('not declared');
  expect(stdout).toEqual([]);
});

it('finds a declared Node build hoist past an intermediate manifest without workspaces', async () => {
  const { app, root, run, stdout, stderr } = workspace({ vite: '^8.2.0', typescript: '6.0.2' });
  writeFileSync(join(root, 'apps/package.json'), '{"name":"container"}');
  const vite = install(root, 'vite', '8.2.4');
  const tsc = install(root, 'typescript', '6.0.2');
  recordHoists(root, { vite: ['^8.2.0', '8.2.4'], typescript: ['6.0.2', '6.0.2'] });
  expect(await run(['build']), stderr.join('')).toBe(0);
  expect(stdout.join('')).toBe(
    `${JSON.stringify([vite, app, 'build'])}\n${JSON.stringify([tsc, app, '-p', 'tsconfig.build.json'])}\n`,
  );
});

it('stops at an intervening workspace even if an outer workspace would include the app', async () => {
  const { root, run, stdout, stderr } = workspace({ vitest: '4.x' });
  writeFileSync(join(root, 'apps/package.json'), '{"workspaces":["other/*"]}');
  install(root, 'vitest', '4.1.12');
  recordHoists(root, { vitest: ['4.x', '4.1.12'] });
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('Vitest is not installed');
  expect(stdout).toEqual([]);
});

it.each(['file:../../missing-vitest', 'catalog:', 'next', '4.1.12', '^4.1.0', '*', ''])(
  'does not treat a parent package with the same name as proof of a %s install',
  async (spec) => {
    const { root, run, stdout, stderr } = workspace({ vitest: spec });
    install(root, 'vitest', '4.1.12');
    expect(await run(['test'])).toBe(1);
    expect(stderr.join('')).toContain('Vitest is not installed');
    expect(stdout).toEqual([]);
  },
);

it('accepts a file hoist only when the link targets the declared directory', async () => {
  const { app, root, run, stdout } = workspace({ vitest: 'file:../../vendor/node_modules/vitest' });
  const entry = install(join(root, 'vendor'), 'vitest', '4.1.12');
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(root, 'vendor/node_modules/vitest'), join(root, 'node_modules/vitest'), 'junction');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
  install(join(root, 'different'), 'vitest', '4.1.12');
  writeFileSync(join(app, 'package.json'), '{"devDependencies":{"vitest":"file:../../different/node_modules/vitest"}}');
  expect(await run(['test'])).toBe(1);
});

it('keeps a non-semver install in the app itself ahead of the workspace copy', async () => {
  const { app, root, run, stdout } = workspace({ vitest: 'catalog:' });
  install(root, 'vitest', '4.1.12');
  const entry = install(app, 'vitest', '4.1.11');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it.each([
  { catalog: 'default', spec: 'catalog:', local: false },
  { catalog: 'mytools', spec: 'catalog:mytools', local: false },
  { catalog: 'default', spec: 'catalog:', local: true },
])('checks the installed pnpm $catalog catalog and app edge (local: $local)', async ({ catalog, spec, local }) => {
  const { root, app, run, stdout } = workspace({ vite: spec, typescript: '6.0.2' });
  const vite = install(local ? app : root, 'vite', '8.2.4');
  install(root, 'typescript', '6.0.2');
  const config = (vite: string) =>
    writeFileSync(
      join(root, 'pnpm-workspace.yaml'),
      JSON.stringify({
        packages: ['apps/*'],
        ...(catalog === 'default' ? { catalog: { vite } } : { catalogs: { [catalog]: { vite } } }),
      }),
    );
  const lock = join(root, 'node_modules/.pnpm');
  mkdirSync(lock, { recursive: true });
  writeFileSync(
    join(root, 'node_modules/.modules.yaml'),
    JSON.stringify({
      nodeLinker: 'hoisted',
      hoistedLocations: {
        'typescript@6.0.2': ['node_modules/typescript'],
        'vite@8.2.4(@types/node@24.0.0)': [local ? 'apps/child/node_modules/vite' : 'node_modules/vite'],
      },
    }),
  );
  const record = (specifier: string, version: string) =>
    writeFileSync(
      join(lock, 'lock.yaml'),
      JSON.stringify({
        catalogs: { [catalog]: { vite: { specifier: '^8.2.0', version: '8.2.4' } } },
        importers: {
          'apps/child': {
            devDependencies: { vite: { specifier, version }, typescript: { specifier: '6.0.2', version: '6.0.2' } },
          },
        },
      }),
    );

  config('^8.2.0');
  record(spec, '8.2.4(@types/node@24.0.0)');
  expect(await run(['build'])).toBe(0);
  expect(JSON.parse(stdout.join('').split('\n')[0])).toEqual([vite, app, 'build']);
  stdout.length = 0;

  config('8.2.3');
  expect(await run(['build'])).toBe(1);
  config('^8.2.0');
  record('catalog:other', '8.2.4');
  expect(await run(['build'])).toBe(1);
  record(spec, '8.2.3');
  expect(await run(['build'])).toBe(1);
  expect(stdout).toEqual([]);
});

it('rejects a parent-only pnpm catalog even when the root has the right version', async () => {
  const { root, run, stdout } = workspace({ vitest: 'catalog:' });
  install(root, 'vitest', '4.1.12');
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [apps/*]\ncatalog:\n  vitest: 4.1.12\n');
  const lock = join(root, 'node_modules/.pnpm');
  mkdirSync(lock);
  const edge = { specifier: 'catalog:', version: '4.1.12' };
  const data = {
    catalogs: { default: { vitest: { specifier: '4.1.12', version: '4.1.12' } } },
    importers: { '.': { devDependencies: { vitest: edge } }, 'apps/child': {} },
  };
  writeFileSync(join(lock, 'lock.yaml'), JSON.stringify(data));
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
});

it('checks the source of a standalone npm copy without requiring a workspace issuer', async () => {
  const { app, run, stdout, stderr } = workspace({ vitest: 'file:./vitest.tgz' });
  const entry = install(app, 'vitest', '4.1.12');
  const record = (resolved: string) =>
    writeFileSync(
      join(app, 'node_modules/.package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/vitest': { version: '4.1.12', resolved } } }),
    );

  record('https://registry.npmjs.org/vitest/-/vitest-4.1.12.tgz');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain('Vitest is not installed');
  record('file:other.tgz');
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  record('file:vitest.tgz');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it('rejects a stale local file link without falling back to another copy', async () => {
  const { root, app, run, stdout } = workspace({ vitest: 'file:../../vendor/node_modules/vitest' });
  const entry = install(join(root, 'vendor'), 'vitest', '4.1.12');
  mkdirSync(join(app, 'node_modules'));
  symlinkSync(join(root, 'vendor/node_modules/vitest'), join(app, 'node_modules/vitest'), 'junction');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
  stdout.length = 0;
  writeFileSync(join(app, 'package.json'), '{"devDependencies":{"vitest":"file:./missing-vitest"}}');
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
});

it('checks the installed npm workspace edge and archive origin before using a shared copy', async () => {
  const { app, root, run, stdout } = workspace({ vitest: 'file:../../vendor/vitest.tgz' });
  const entry = install(root, 'vitest', '4.1.12');
  const record = (spec: string, resolved: string) => {
    const packages = {
      'apps/child': { devDependencies: { vitest: spec } },
      'node_modules/vitest': { version: '4.1.12', resolved },
    };
    writeFileSync(join(root, 'node_modules/.package-lock.json'), JSON.stringify({ packages }));
  };
  record('4.1.12', 'file:vendor/vitest.tgz');
  expect(await run(['test'])).toBe(1);
  record('file:../../vendor/vitest.tgz', 'https://registry.npmjs.org/vitest/-/vitest-4.1.12.tgz');
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  record('file:../../vendor/vitest.tgz', 'file:vendor/vitest.tgz');
  expect(await run(['test'])).toBe(0);
  expect(JSON.parse(stdout.join(''))).toEqual([entry, app, 'run']);
});

it('runs the selected Vite and TypeScript bins in order, not shims or the installer runtime', async () => {
  const { app, root, run, stdout, stderr } = workspace({ vite: '^8.2.0', typescript: '6.0.2' });
  install(root, 'vite', '8.2.1');
  const vite = install(app, 'vite', '8.2.4');
  const tsc = install(root, 'typescript', '6.0.2');
  recordHoists(root, { typescript: ['6.0.2', '6.0.2'] });
  expect(await run(['build', '--', '--mode', 'preview']), stderr.join('')).toBe(0);
  expect(
    stdout
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  ).toEqual([
    [vite, app, 'build', '--mode', 'preview'],
    [tsc, app, '-p', 'tsconfig.build.json'],
  ]);
});

it('does not launch a parent PATH binary when the child has not declared Vite', async () => {
  const { root, run, stdout, stderr } = workspace({});
  const bin = join(root, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'vite'), '#!/bin/sh\necho parent\nexit 9\n', { mode: 0o755 });
  expect(await run(['build'])).toBe(1);
  expect(stdout).toEqual([]);
  expect(stderr.join('')).toContain('not declared');
});

it('does not replace a mismatched local install with a compatible hoist', async () => {
  const { app, root, run, stderr, stdout } = workspace({ vitest: '^4.1.0' });
  install(root, 'vitest', '4.1.12');
  install(app, 'vitest', '4.0.3');
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  expect(stderr.join('')).toContain('4.0.3');
  expect(stderr.join('')).toContain('^4.1.0');
});

it('rejects a matching install from an unrelated parent even with a child declaration', async () => {
  const { root, app, run, stderr, stdout } = workspace({ vitest: '4.x' });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['other/*'] }));
  install(root, 'vitest', '4.1.12');
  recordHoists(root, { vitest: ['4.x', '4.1.12'] });
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  expect(stderr.join('')).toContain(`Vitest is not installed in ${app}.`);
});

it('stops at a malformed child manifest rather than executing the parent project', async () => {
  const { root, app, run, stderr } = workspace({ vitest: '*' });
  install(root, 'vitest', '4.1.12');
  writeFileSync(join(app, 'package.json'), '{');
  expect(await run(['test'])).toBe(1);
  expect(stderr.join('')).toContain(join(app, 'package.json'));
});

it('checks the tsc package before starting Vite and never substitutes the CLI compiler', async () => {
  const { app, root, run, stderr, stdout } = workspace({ vite: '8.x', typescript: '^6.0.0' });
  install(app, 'vite', '8.2.4');
  expect(await run(['build'])).toBe(1);
  expect(stderr.join('')).toContain(`typescript is not installed in ${app}.`);
  expect(stdout).toEqual([]);

  install(root, 'typescript', '6.0.2');
  expect(await run(['build'])).toBe(1);
  expect(stdout).toEqual([]);
});

it('rejects a bin that points outside the installed package', async () => {
  const { app, run, stderr, stdout } = workspace({ vitest: '*' });
  install(app, 'vitest', '4.1.12');
  writeFileSync(join(app, 'node_modules/vitest/package.json'), '{"name":"vitest","bin":"../../other.mjs"}');
  writeFileSync(join(app, 'other.mjs'), 'console.log("unexpected");');
  expect(await run(['test'])).toBe(1);
  expect(stdout).toEqual([]);
  expect(stderr.join('')).toContain('vitest entry');
});

it('does not load a parent-only Vite module for React development', () => {
  const { app, root } = workspace({});
  install(root, 'vite', '8.2.4');
  writeFileSync(join(root, 'node_modules/vite/index.js'), '');
  expect(() => resolveViteModule(findProject(app, 'dev'))).toThrow('not declared');
  writeFileSync(join(app, 'package.json'), '{"devDependencies":{"vite":"8.x"}}');
  expect(() => resolveViteModule(findProject(app, 'dev'))).toThrow('not installed');
});

it.each(['oxlint', 'oxfmt'] as const)('only checks %s on explicit selection', (tool) => {
  const { app, root } = workspace({});
  const project = findProject(app, 'build');
  const entry = install(root, tool, '1.2.3');
  expect(resolveQualityTool(project, tool, undefined)).toEqual({ status: 'unmanaged' });
  expect(resolveQualityTool(project, tool, false)).toEqual({ status: 'disabled' });
  expect(() => resolveQualityTool(project, tool, true)).toThrow('not declared');
  writeFileSync(join(app, 'package.json'), JSON.stringify({ devDependencies: { [tool]: '1.2.3' } }));
  expect(() => resolveQualityTool(findProject(app, 'build'), tool, true)).toThrow('not installed');
  recordHoists(root, { [tool]: ['1.2.3', '1.2.3'] });
  expect(resolveQualityTool(findProject(app, 'build'), tool, true)).toMatchObject({
    entry,
    name: tool,
    version: '1.2.3',
    status: 'resolved',
  });
});
