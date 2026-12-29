import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export const preparedRoot = '/prepared';

export function buildOutputs(root, directories = null) {
  root = realpathSync(root);
  const files = [];
  const bins = new Set();
  const visit = (path, output) => {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name), output);
    } else {
      const link = stat.isSymbolicLink() ? readlinkSync(path) : null;
      if (
        link !== null
          ? isAbsolute(link) || !realpathSync(path).startsWith(`${output}/`)
          : !stat.isFile() || stat.nlink !== 1
      ) {
        throw new Error(`invalid prepared build output: ${path}`);
      }
      files.push({
        path: relative(root, path),
        mode: stat.mode & 0o777,
        link,
        bin: bins.has(path),
        digest: createHash('sha256')
          .update(link ?? readFileSync(path))
          .digest('hex'),
      });
    }
  };
  for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) continue;
    const directory = join(root, 'packages', entry.name);
    if (directories !== null && !directories.includes(`packages/${entry.name}`)) continue;
    const manifestPath = join(directory, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!manifest.scripts?.build) continue;
    const output = join(directory, 'dist');
    if (!existsSync(output) || !lstatSync(output).isDirectory() || !readdirSync(output).length) {
      throw new Error(`prepared build output missing: ${entry.name}`);
    }
    const commands = typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {});
    for (const bin of commands) bins.add(resolve(directory, bin));
    for (const target of [manifest.main, manifest.types, ...commands]) {
      if (target && !existsSync(resolve(directory, target)))
        throw new Error(`prepared build output missing: ${target}`);
    }
    visit(output, output);
  }
  if (!files.length) throw new Error('prepared build output inventory is empty');
  if (directories?.some((directory) => !files.some((file) => file.path.startsWith(`${directory}/dist/`)))) {
    throw new Error('prepared build scoped output missing');
  }
  return files;
}

export function checkInstalledOutputs(root, directories, expected) {
  const actual = buildOutputs(root, directories);
  assertInstalledOutputs(actual, expected);
}

function assertInstalledOutputs(actual, expected) {
  const normalized = actual.map((file, index) => {
    const before = expected[index];
    // pnpm makes declared bin targets executable while linking the workspace.
    if (before?.bin && file.mode === (before.mode | 0o111)) return { ...file, mode: before.mode };
    return file;
  });
  if (JSON.stringify(normalized) !== JSON.stringify(expected)) {
    throw new Error('prepared build output changed during installation');
  }
}

function buildState(root, directories) {
  const git = (...args) =>
    execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--untracked-files=all')) throw new Error('prepared build requires clean source');
  return {
    root: realpathSync(root),
    head: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    files: buildOutputs(root, directories),
  };
}

export function recordPreparedBuild(
  root,
  imageKey,
  directories = null,
  planDigest = null,
  runtime = process.versions.node,
  restored,
  launchDigest,
) {
  const path = join(root, '.omo/verification/prepared-build.json');
  const state = buildState(root, directories);
  if (restored) assertInstalledOutputs(state.files, restored);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ version: 1, imageKey, directories, planDigest, launchDigest, runtime, state }));
  return path;
}

export function verifyBuildInventory(
  root,
  path,
  expectedDirectories = process.env.FLUO_VERIFIED_BUILD_DIRECTORIES
    ? JSON.parse(process.env.FLUO_VERIFIED_BUILD_DIRECTORIES)
    : undefined,
  expectedPlanDigest = process.env.FLUO_VERIFIED_BUILD_PLAN,
) {
  if (!path) return false;
  const recorded = JSON.parse(readFileSync(path, 'utf8'));
  if (
    recorded.version !== 1 ||
    typeof recorded.imageKey !== 'string' ||
    (expectedDirectories !== undefined &&
      JSON.stringify(recorded.directories) !== JSON.stringify(expectedDirectories)) ||
    (expectedPlanDigest !== undefined && recorded.planDigest !== expectedPlanDigest) ||
    JSON.stringify(recorded.state) !== JSON.stringify(buildState(root, recorded.directories ?? null))
  ) {
    throw new Error('prepared build source or output inventory changed');
  }
  return true;
}

// The runner mounts the completed volume in a new container only after the
// producer container has exited. A receipt in a mutable checkout is not a grant.
export function verifyPreparedBuild(root, path) {
  if (!path) return false;
  const mounted =
    process.platform === 'linux' &&
    path === preparedRoot &&
    ['/workspace', preparedRoot].includes(realpathSync(root)) &&
    readFileSync('/proc/self/mountinfo', 'utf8')
      .split('\n')
      .some((line) => {
        const fields = line.split(' ');
        return fields[4] === preparedRoot && fields[5].split(',').includes('ro');
      });
  if (!mounted) throw new Error('prepared build requires the runner read-only mount');
  const plan = JSON.parse(readFileSync('/tmp/plan.json', 'utf8'));
  const receipt = join(preparedRoot, '.omo/verification/prepared-build.json');
  const recorded = JSON.parse(readFileSync(receipt, 'utf8'));
  const directories = plan.mode === 'full' ? null : plan.selection.buildDirectories;
  if (
    recorded.imageKey !== plan.environment.imageKey ||
    recorded.launchDigest !== plan.launchDigest ||
    recorded.state.head !== plan.source.headSha ||
    recorded.state.tree !== plan.source.treeSha ||
    process.versions.node !== recorded.runtime ||
    process.env.FLUO_VERIFIED_BUILD_PLAN !== plan.semanticDigest ||
    process.env.FLUO_VERIFIED_BUILD_DIRECTORIES !== JSON.stringify(directories)
  ) {
    throw new Error('prepared build identity mismatch');
  }
  return verifyBuildInventory(preparedRoot, receipt, directories, plan.semanticDigest);
}

export function consumerRoot(root) {
  return verifyPreparedBuild(root, process.env.FLUO_VERIFIED_BUILD) ? preparedRoot : root;
}
