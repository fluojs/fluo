import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, matchesGlob, relative, resolve, sep } from 'node:path';

type Manifest = Record<string, unknown>;

/** The selected project root, its absolute package.json path, and the parsed manifest. */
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

/**
 * Finds the nearest package.json without skipping an invalid manifest.
 *
 * @param start Directory where the upward search begins.
 * @param command CLI command to identify if no project is found.
 * @returns The project rooted at the directory containing the manifest.
 * @throws If no manifest is found or the nearest one cannot be read or parsed.
 */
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

/**
 * Looks up a direct dependency, applying optionalDependencies overrides before dependencies and devDependencies.
 *
 * @param manifest Project manifest to inspect.
 * @param name Package name, not the executable name.
 * @returns The effective specifier, including an explicit empty range, or `undefined` if undeclared.
 */
export function dependencySpec(manifest: Manifest, name: string): string | undefined {
  for (const field of ['optionalDependencies', 'dependencies', 'devDependencies']) {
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

  // A plain package between the app and its workspace does not define membership.
  // The first workspace declaration does, even when it excludes the app.
  let directory = dirname(project.directory);
  while (directory !== dirname(directory)) {
    const path = join(directory, 'package.json');
    const manifest = existsSync(path) ? readManifest(path) : {};
    if ('workspaces' in manifest || existsSync(join(directory, 'pnpm-workspace.yaml'))) {
      const patterns = workspacePatterns(directory, manifest);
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

function matchesSharedSource(
  project: Project,
  name: string,
  spec: string,
  directory: string,
  version?: string,
): boolean {
  const source = /^(?:file|link):(.+)$/u.exec(spec)?.[1];
  const target = source && resolve(project.directory, source);
  if (target && existsSync(target) && realpathSync(target) === realpathSync(directory)) return true;

  // A copied archive or registry tag has no link to follow. Check npm's installed
  // tree, not a requested lockfile that may not have been installed yet.
  const modules = dirname(directory);
  const workspace = dirname(modules);
  const installed = join(modules, '.package-lock.json');
  if (!existsSync(installed)) return false;
  const { packages } = readManifest(installed);
  if (!isRecord(packages)) return false;
  const child = relative(workspace, project.directory).split(sep).join('/');
  const issuer = packages[child];
  const shared = packages[`node_modules/${name}`];
  if (!isRecord(issuer) || dependencySpec(issuer, name) !== spec || packages[`${child}/node_modules/${name}`]) {
    return false;
  }
  if (!isRecord(shared) || !version || shared.version !== version || typeof shared.resolved !== 'string') return false;
  return !target || (shared.resolved.startsWith('file:') && resolve(workspace, shared.resolved.slice(5)) === target);
}

function resolvePackage(project: Project, name: string, legacyModule = false) {
  const spec = dependencySpec(project.manifest, name);
  const declared = spec !== undefined;
  const label = name === 'vitest' ? 'Vitest' : name;
  const missing = `${label} is not installed in ${project.directory}.`;
  const local = join(project.directory, 'node_modules', name);
  // Older React apps can have a directly installed module without a managed tool declaration.
  if (!declared && !(legacyModule && !process.versions.pnp && existsSync(local))) {
    throw new Error(`${missing} ${name} is not declared in ${project.path}.`);
  }
  const directory = declared ? installedPackage(project, name) : local;
  if (!directory || !existsSync(join(directory, 'package.json'))) {
    throw new Error(`${missing} Install the project's dev dependencies.`);
  }
  const root = realpathSync(directory);
  const path = join(root, 'package.json');
  const manifest = readManifest(path);
  if (manifest.name !== name) throw new Error(`Expected ${name} in ${path}.`);
  const version = typeof manifest.version === 'string' ? manifest.version : undefined;
  if (declared && spec !== '*') {
    const semver: { validRange(range: string): string | null; satisfies(value: string, range: string): boolean } =
      cliRequire('semver');
    const range = semver.validRange(spec);
    if (range && (!version || !semver.satisfies(version, spec))) {
      throw new Error(
        `${name} version mismatch: expected ${spec} in ${project.path}, found ${version ?? 'unknown'} in ${path}.`,
      );
    }
    const shared = !process.versions.pnp && directory !== local;
    if (!range && shared && !matchesSharedSource(project, name, spec, directory, version)) {
      throw new Error(`${missing} Install the project's dev dependencies.`);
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

/**
 * Resolves a declared tool's executable within its installed package without searching PATH.
 *
 * @param project Project whose dependency declarations and installation select the package.
 * @param tool Executable name; `tsc` selects the `typescript` package.
 * @returns The package name, manifest path, version if present, and absolute executable path.
 * @throws If the declaration, installation, version, or executable fails validation.
 */
export function resolveProjectTool(project: Project, tool: Tool) {
  const name = tool === 'tsc' ? 'typescript' : tool;
  const { root, path, manifest, version } = resolvePackage(project, name);
  const { bin } = manifest;
  const target = isRecord(bin) ? bin[tool] : bin;
  if (typeof target !== 'string') throw new Error(`Missing ${tool} bin in ${path}.`);
  return { name, path, version, entry: checkedEntry(root, resolve(root, target), tool) };
}

/**
 * Resolves an explicitly enabled quality tool. The manifest alone cannot distinguish
 * an explicit opt-out from an older project that never selected the tool.
 *
 * @param project Project that owns the tool when enabled.
 * @param tool Linter or formatter to resolve.
 * @param enabled `true` to resolve, `false` to disable, or `undefined` for an unmanaged tool.
 * @returns The resolved tool or a disabled or unmanaged status without an installation lookup.
 * @throws If an enabled tool fails project tool validation.
 */
export function resolveQualityTool(project: Project, tool: 'oxlint' | 'oxfmt', enabled: boolean | undefined) {
  if (enabled === undefined) return { status: 'unmanaged' } as const;
  if (!enabled) return { status: 'disabled' } as const;
  return { status: 'resolved', ...resolveProjectTool(project, tool) } as const;
}

/**
 * Resolves the Vite module for React development, allowing an undeclared local
 * installation in the project's own node_modules outside PnP.
 *
 * @param project React application requesting Vite.
 * @returns The absolute path of the Vite module entry within the selected package.
 * @throws If the package or its module entry cannot be resolved or validated.
 */
export function resolveViteModule(project: Project): string {
  const { root } = resolvePackage(project, 'vite', true);
  return checkedEntry(root, createRequire(project.path).resolve('vite'), 'vite');
}
