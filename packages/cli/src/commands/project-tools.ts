import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, matchesGlob, relative, resolve, sep } from 'node:path';

type Manifest = Record<string, unknown>;

/** The selected project root, its absolute package.json path, and the parsed manifest. */
export type Project = { directory: string; manifest: Manifest; path: string };

type Tool = 'vite' | 'vitest' | 'oxlint' | 'oxfmt' | 'tsc';
type Workspace = { directory: string; importer: string; pnpm?: Manifest };
type Installation = { directory: string; workspace?: Workspace; pnpReference?: string };
type ToolSource = { name: string; spec: string; version?: string; target?: string };
type PnpLocator = { name: string; reference: string };
type PnpApi = {
  findPackageLocator(issuer: string): PnpLocator | null;
  getPackageInformation(locator: PnpLocator): {
    packageDependencies: ReadonlyMap<string, string | [string, string] | null>;
    packageLocation: string;
  } | null;
};

const cliRequire = createRequire(import.meta.url);
const dependencyFields = ['optionalDependencies', 'dependencies', 'devDependencies'];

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
  for (const field of dependencyFields) {
    const entries = manifest[field];
    if (isRecord(entries) && typeof entries[name] === 'string') return entries[name];
  }
  return undefined;
}

function pnpPackage(project: Project, name: string): Installation | undefined {
  const pnp: PnpApi = createRequire(project.path)('pnpapi');
  const locator = pnp.findPackageLocator(project.path);
  const info = locator && pnp.getPackageInformation(locator);
  if (!info || resolve(info.packageLocation) !== project.directory) return undefined;
  // Follow the issuer's own edge. PnP resolveRequest can also return a fallback dependency.
  const reference = info.packageDependencies.get(name);
  if (reference == null) return undefined;
  const target = typeof reference === 'string' ? { name, reference } : { name: reference[0], reference: reference[1] };
  const directory = pnp.getPackageInformation(target)?.packageLocation;
  return directory ? { directory, pnpReference: target.reference } : undefined;
}

function readYaml(path: string): Manifest | undefined {
  if (!existsSync(path)) return undefined;
  const parser: { load(text: string): unknown } = cliRequire('js-yaml');
  const value = parser.load(readFileSync(path, 'utf8'));
  return isRecord(value) ? value : {};
}

function findWorkspace(project: Project): Workspace | undefined {
  // A plain package between the app and its workspace does not define membership.
  // The first workspace declaration does, even when it excludes the app.
  let directory = dirname(project.directory);
  while (directory !== dirname(directory)) {
    const path = join(directory, 'package.json');
    const manifest = existsSync(path) ? readManifest(path) : {};
    const pnpm = readYaml(join(directory, 'pnpm-workspace.yaml'));
    if ('workspaces' in manifest || pnpm) {
      const { workspaces } = manifest;
      const patterns =
        pnpm?.packages !== undefined ? pnpm.packages : isRecord(workspaces) ? workspaces.packages : workspaces;
      if (!Array.isArray(patterns)) return undefined;
      const child = relative(directory, project.directory).split(sep).join('/');
      let member = false;
      for (const pattern of patterns) {
        if (typeof pattern !== 'string') continue;
        const exclude = pattern.startsWith('!');
        const glob = (exclude ? pattern.slice(1) : pattern).replace(/^\.\//u, '').replace(/\/$/u, '');
        if (matchesGlob(child, glob)) member = !exclude;
      }
      return member ? { directory, importer: child, pnpm } : undefined;
    }
    directory = dirname(directory);
  }
  return undefined;
}

function installedPackage(project: Project, name: string, local: string): Installation | undefined {
  if (process.versions.pnp) return pnpPackage(project, name);
  if (existsSync(local)) return { directory: local };
  const workspace = findWorkspace(project);
  return workspace && { directory: join(workspace.directory, 'node_modules', name), workspace };
}

function field(record: unknown, key: string): unknown {
  return isRecord(record) ? record[key] : undefined;
}

function pnpmDependency(lock: Manifest, importerId: string, name: string) {
  const importer = field(lock.importers, importerId);
  return dependencyFields.map((key) => field(field(importer, key), name)).find(isRecord);
}

function matchesPnpmRootInstance(workspace: Workspace, lock: Manifest, name: string, reference: string): boolean {
  // Compare the whole reference, including nested peers, before checking the release version.
  const modules = readYaml(join(workspace.directory, 'node_modules/.modules.yaml'));
  const id = `${name}@${reference}`;
  if (modules?.nodeLinker === 'hoisted') {
    const locations = field(modules.hoistedLocations, id);
    return Array.isArray(locations) && locations.includes(`node_modules/${name}`);
  }

  // An isolated root link belongs to the root importer or to an explicit public hoist.
  const root = pnpmDependency(lock, '.', name);
  if (root) return root.version === reference;
  return field(field(modules?.hoistedDependencies, id), name) === 'public';
}

function matchesPnpmSource(workspace: Workspace, lock: Manifest, source: ToolSource, shared: boolean): boolean {
  const { name, spec, version, target } = source;
  const edge = pnpmDependency(lock, workspace.importer, name);
  if (edge?.specifier !== spec || typeof edge.version !== 'string') return false;
  if (shared && !matchesPnpmRootInstance(workspace, lock, name, edge.version)) return false;
  // pnpm appends peer context to the installed version, e.g. 8.2.4(@types/node@...).
  const installed = edge.version.replace(/\([^()]*@.*$/u, '');
  if (target) {
    if (!installed.startsWith('file:') || resolve(workspace.directory, installed.slice(5)) !== target) return false;
    const pkg = field(lock.packages, `${name}@${installed}`);
    return isRecord(pkg) && (pkg.version === undefined || pkg.version === version);
  }

  if (installed !== version) return false;
  if (!spec.startsWith('catalog:')) return true;
  const catalog = spec.slice('catalog:'.length) || 'default';
  const configured =
    field(workspace.pnpm?.catalogs, catalog) ?? (catalog === 'default' ? workspace.pnpm?.catalog : undefined);
  const range = field(configured, name);
  const locked = field(field(lock.catalogs, catalog), name);
  return typeof range === 'string' && isRecord(locked) && locked.specifier === range && locked.version === version;
}

function matchesNpmSource(workspace: Workspace, installation: Installation, source: ToolSource): boolean | undefined {
  const { name, spec, version, target } = source;
  const installed = join(workspace.directory, 'node_modules/.package-lock.json');
  if (!existsSync(installed)) return undefined;
  const { packages } = readManifest(installed);
  if (!isRecord(packages)) return false;
  // Standalone npm installs have no root issuer in the hidden lock.
  if (workspace.importer !== '.') {
    const issuer = packages[workspace.importer];
    if (!isRecord(issuer) || dependencySpec(issuer, name) !== spec) return false;
    if (installation.workspace && packages[`${workspace.importer}/node_modules/${name}`]) return false;
  }
  const key = relative(workspace.directory, installation.directory).split(sep).join('/');
  const entry = packages[key];
  if (!isRecord(entry) || typeof entry.resolved !== 'string') return false;
  if (entry.link) {
    return (
      !!target &&
      resolve(workspace.directory, entry.resolved) === target &&
      existsSync(target) &&
      realpathSync(target) === realpathSync(installation.directory)
    );
  }
  if (!version || entry.version !== version) return false;
  return target
    ? entry.resolved.startsWith('file:') && resolve(workspace.directory, entry.resolved.slice(5)) === target
    : !entry.resolved.startsWith('file:');
}

function matchesBunSource(workspace: Workspace, source: ToolSource): boolean {
  const path = join(workspace.directory, 'bun.lock');
  if (!existsSync(path)) return false;
  // Bun's text lock is JSONC. Only load the CLI's TypeScript parser for this layout.
  const ts: typeof import('typescript') = cliRequire('typescript');
  const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(path, 'utf8'));
  if (error || !isRecord(config)) return false;
  const issuer = field(config.workspaces, workspace.importer);
  if (!isRecord(issuer) || dependencySpec(issuer, source.name) !== source.spec) return false;
  if (typeof issuer.name === 'string' && field(config.packages, `${issuer.name}/${source.name}`)) return false;
  const record = field(config.packages, source.name);
  return !!source.version && Array.isArray(record) && record[0] === `${source.name}@${source.version}`;
}

function installationOwner(project: Project, installation: Installation): Workspace {
  if (installation.workspace) return installation.workspace;
  const local = join(project.directory, 'node_modules');
  if (!existsSync(join(local, '.package-lock.json')) && !existsSync(join(local, '.pnpm/lock.yaml'))) {
    const workspace = findWorkspace(project);
    if (workspace) return workspace;
  }
  return {
    directory: project.directory,
    importer: '.',
    pnpm: readYaml(join(project.directory, 'pnpm-workspace.yaml')),
  };
}

function matchesSource(project: Project, installation: Installation, source: ToolSource): boolean {
  const { spec, target } = source;
  const linked = !!target && existsSync(target) && realpathSync(target) === realpathSync(installation.directory);
  if (installation.pnpReference) {
    if (!target || linked) return true;
    const reference = installation.pnpReference.replace(/^virtual:[^#]+#/u, '').split(/#|::/u)[0];
    return reference.startsWith('file:') && resolve(project.directory, reference.slice(5)) === target;
  }

  const catalog = spec.startsWith('catalog:');
  if (!installation.workspace && (linked || (!target && !catalog))) return true;

  // A compatible version alone does not connect a shared registry install to this member.
  const owner = installationOwner(project, installation);
  const lock = readYaml(join(owner.directory, 'node_modules/.pnpm/lock.yaml'));
  if (lock) return matchesPnpmSource(owner, lock, source, installation.workspace !== undefined);
  if (catalog) return !installation.workspace && !owner.pnpm;
  const npm = matchesNpmSource(owner, installation, source);
  if (npm !== undefined) return npm;
  if (target) return linked;
  return matchesBunSource(owner, source);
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
  const installation = declared ? installedPackage(project, name, local) : { directory: local };
  if (!installation || !existsSync(join(installation.directory, 'package.json'))) {
    throw new Error(`${missing} Install the project's dev dependencies.`);
  }
  const root = realpathSync(installation.directory);
  const path = join(root, 'package.json');
  const manifest = readManifest(path);
  if (manifest.name !== name) throw new Error(`Expected ${name} in ${path}.`);
  const version = typeof manifest.version === 'string' ? manifest.version : undefined;
  if (declared) {
    const semver: { validRange(range: string): string | null; satisfies(value: string, range: string): boolean } =
      cliRequire('semver');
    const range = semver.validRange(spec);
    if (spec !== '*' && range && (!version || !semver.satisfies(version, spec))) {
      throw new Error(
        `${name} version mismatch: expected ${spec} in ${project.path}, found ${version ?? 'unknown'} in ${path}.`,
      );
    }
    const file = /^(?:file|link):(.+)$/u.exec(spec)?.[1];
    const source = { name, spec, version, target: file && resolve(project.directory, file) };
    if (!matchesSource(project, installation, source)) {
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
