import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, matchesGlob, relative, resolve, sep } from 'node:path';

type Manifest = Record<string, unknown>;
export type Project = { directory: string; manifest: Manifest; path: string };
type Tool = 'vite' | 'vitest' | 'oxlint' | 'oxfmt' | 'tsc';
type PnpLocator = { name: string; reference: string };
type PnpApi = {
  findPackageLocator(issuer: string): PnpLocator | null;
  getPackageInformation(locator: PnpLocator): {
    packageDependencies: ReadonlyMap<string, string | [string, string] | null>;
    packageLocation: string;
  } | null;
};

const cliRequire = createRequire(import.meta.url);

function isRecord(value: unknown): value is Manifest {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readManifest(path: string): Manifest {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (isRecord(parsed)) return parsed;
  } catch (cause) {
    throw new Error(`Unable to read ${path}.`, { cause });
  }
  throw new Error(`Invalid manifest: ${path}.`);
}

export function findProject(start: string, command: string): Project {
  let directory = resolve(start);
  while (true) {
    const path = join(directory, 'package.json');
    if (existsSync(path)) return { directory, path, manifest: readManifest(path) };
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`Unable to find package.json for fluo ${command}.`);
    directory = parent;
  }
}

export function dependencySpec(manifest: Manifest, name: string): string | undefined {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const entries = manifest[field];
    if (isRecord(entries) && typeof entries[name] === 'string') return entries[name];
  }
  return undefined;
}

function pnpPackage(project: Project, name: string): string | undefined {
  const pnp: PnpApi = createRequire(project.path)('pnpapi');
  const locator = pnp.findPackageLocator(project.path);
  const info = locator && pnp.getPackageInformation(locator);
  if (!info || resolve(info.packageLocation) !== project.directory) return undefined;
  // Follow the issuer's own edge. PnP resolveRequest can also return a fallback dependency.
  const reference = info.packageDependencies.get(name);
  if (reference == null) return undefined;
  const target = typeof reference === 'string' ? { name, reference } : { name: reference[0], reference: reference[1] };
  return pnp.getPackageInformation(target)?.packageLocation;
}

function workspacePatterns(directory: string, manifest: Manifest): unknown {
  const yaml = join(directory, 'pnpm-workspace.yaml');
  if (existsSync(yaml)) {
    const parser: { load(text: string): unknown } = cliRequire('js-yaml');
    const config = parser.load(readFileSync(yaml, 'utf8'));
    if (isRecord(config) && config.packages !== undefined) return config.packages;
  }
  const { workspaces } = manifest;
  return isRecord(workspaces) ? workspaces.packages : workspaces;
}

function installedPackage(project: Project, name: string): string | undefined {
  if (process.versions.pnp) return pnpPackage(project, name);
  const local = join(project.directory, 'node_modules', name);
  if (existsSync(local)) return local;

  // A child declaration alone is not proof that another app owns a shared install.
  let directory = dirname(project.directory);
  while (directory !== dirname(directory)) {
    const path = join(directory, 'package.json');
    if (existsSync(path) || existsSync(join(directory, 'pnpm-workspace.yaml'))) {
      const patterns = workspacePatterns(directory, existsSync(path) ? readManifest(path) : {});
      if (!Array.isArray(patterns)) return undefined;
      const child = relative(directory, project.directory).split(sep).join('/');
      let member = false;
      for (const pattern of patterns) {
        if (typeof pattern !== 'string') continue;
        const exclude = pattern.startsWith('!');
        const glob = (exclude ? pattern.slice(1) : pattern).replace(/^\.\//u, '').replace(/\/$/u, '');
        if (matchesGlob(child, glob)) member = !exclude;
      }
      return member ? join(directory, 'node_modules', name) : undefined;
    }
    directory = dirname(directory);
  }
  return undefined;
}

function resolvePackage(project: Project, name: string, legacyModule = false) {
  const spec = dependencySpec(project.manifest, name);
  const label = name === 'vitest' ? 'Vitest' : name;
  const missing = `${label} is not installed in ${project.directory}.`;
  const local = join(project.directory, 'node_modules', name);
  // Older React apps can have a directly installed module without a managed tool declaration.
  if (!spec && !(legacyModule && !process.versions.pnp && existsSync(local))) {
    throw new Error(`${missing} ${name} is not declared in ${project.path}.`);
  }
  const directory = spec ? installedPackage(project, name) : local;
  if (!directory || !existsSync(join(directory, 'package.json'))) {
    throw new Error(`${missing} Install the project's dev dependencies.`);
  }
  const root = realpathSync(directory);
  const path = join(root, 'package.json');
  const manifest = readManifest(path);
  if (manifest.name !== name) throw new Error(`Expected ${name} in ${path}.`);
  const version = typeof manifest.version === 'string' ? manifest.version : undefined;
  if (spec && spec !== '*') {
    const semver: { validRange(range: string): string | null; satisfies(value: string, range: string): boolean } =
      cliRequire('semver');
    // Catalogs, file references and tags are resolved by the installer, not semver ranges.
    if (semver.validRange(spec) && (!version || !semver.satisfies(version, spec))) {
      throw new Error(
        `${name} version mismatch: expected ${spec} in ${project.path}, found ${version ?? 'unknown'} in ${path}.`,
      );
    }
  }
  return { root, path, manifest, version };
}

function checkedEntry(root: string, entry: string, name: string): string {
  if (statSync(entry, { throwIfNoEntry: false })?.isFile()) {
    const file = realpathSync(entry);
    if (file.startsWith(root + sep)) return file;
  }
  throw new Error(`Invalid or missing ${name} entry in ${root}. Install the project's dev dependencies.`);
}

export function resolveProjectTool(project: Project, tool: Tool) {
  const name = tool === 'tsc' ? 'typescript' : tool;
  const { root, path, manifest, version } = resolvePackage(project, name);
  const { bin } = manifest;
  const target = isRecord(bin) ? bin[tool] : bin;
  if (typeof target !== 'string') throw new Error(`Missing ${tool} bin in ${path}.`);
  return { name, path, version, entry: checkedEntry(root, resolve(root, target), tool) };
}

// Omitting a tool from a generated manifest leaves no persistent opt-out marker.
// Only the caller with the actual selection can distinguish that from an older app.
export function resolveQualityTool(project: Project, tool: 'oxlint' | 'oxfmt', enabled: boolean | undefined) {
  if (enabled === undefined) return { status: 'unmanaged' } as const;
  if (!enabled) return { status: 'disabled' } as const;
  return { status: 'resolved', ...resolveProjectTool(project, tool) } as const;
}

export function resolveViteModule(project: Project): string {
  const { root } = resolvePackage(project, 'vite', true);
  return checkedEntry(root, createRequire(project.path).resolve('vite'), 'vite');
}
