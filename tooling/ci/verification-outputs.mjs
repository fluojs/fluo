import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { RUNTIME_FLOOR_PLAN } from '../testing/node-runtime-floor.mjs';

const mismatch = (detail) => new TypeError(`verification execution mismatch: build artifact ${detail}`);
const floorScript = 'tooling/testing/node-runtime-floor.mjs';
const bundleCommand = ({ command }) =>
  command.executable === 'node' && command.argv[0] === floorScript && command.argv[1] === '--bundle';

export function checkFloorOutput(command, runtime, text) {
  if (command.executable !== 'node' || command.argv[0] !== floorScript) return;
  if (command.argv[1] === '--bundle') {
    const directory = command.argv[command.argv.indexOf('--output') + 1];
    if (text.trim() !== join(directory, 'runtime-floor-exercise.mjs')) throw mismatch('runtime bundle path');
    return;
  }
  const lines = text.split('\n').filter((line) => line.startsWith('{"nodeVersion":'));
  if (lines.length !== 1) throw mismatch('runtime report');
  const report = JSON.parse(lines[0]);
  if (
    `v${report.nodeVersion}` !== runtime ||
    report.passed !== true ||
    !Array.isArray(report.behaviors) ||
    report.behaviors.some((item) => item.passed !== true) ||
    !isDeepStrictEqual(report.behaviors.map((item) => item.name).sort(), RUNTIME_FLOOR_PLAN.behaviors.toSorted())
  ) {
    throw mismatch('runtime report');
  }
}

export function checkFloorBundle(root, version) {
  checkArtifactDirectory(root, ['manifest.json', 'runtime-floor-exercise.mjs']);
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json')));
  if (
    !isDeepStrictEqual(manifest.plan, RUNTIME_FLOOR_PLAN) ||
    manifest.bundledWithNode !== version ||
    manifest.distMode !== true ||
    manifest.exerciseEntry !== 'tooling/testing/runtime-floor/exercise.ts'
  ) {
    throw mismatch('runtime manifest');
  }
}

export function checkTaskOutputs(result, expected) {
  const build = result.taskId === 'build';
  const files = !result.taskId || result.taskId === 'host' ? (result.artifacts ?? []) : result.artifacts;
  if (!Array.isArray(files) || (!build && (files.length || result.buildMetadata !== undefined)))
    throw mismatch('owner');
  if (!build) return;
  const paths = files.map((file) => file.path).sort();
  const required = ['build.json', 'build.tar'];
  if (result.commands.some(bundleCommand)) required.push('runtime-floor.tar');
  if (
    !isDeepStrictEqual(paths, required) ||
    (expected && !isDeepStrictEqual(paths, expected.toSorted())) ||
    files.some((file) => !Number.isSafeInteger(file.size) || file.size <= 0 || !/^[a-f0-9]{64}$/u.test(file.digest))
  ) {
    throw mismatch('inventory');
  }
}

export function acquiredZip(artifacts, name) {
  const directory = join(artifacts, '..');
  const archives = readdirSync(directory).filter((entry) => entry.startsWith('ci-build-') && entry.endsWith('.zip'));
  if (!isDeepStrictEqual(archives, name ? [name] : [])) throw mismatch('acquired ZIP inventory');
  if (!name) return;
  const path = join(directory, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1) throw mismatch('acquired ZIP alias');
  return path;
}

// The retained workflow ZIP is a sibling of this directory. No nested or
// incidental files belong to the extracted (or locally published) output set.
export function checkArtifactDirectory(root, expected) {
  if (!expected.length && !existsSync(root)) return;
  if (!lstatSync(root).isDirectory() || !isDeepStrictEqual(readdirSync(root).sort(), expected.toSorted())) {
    throw mismatch('directory inventory');
  }
  for (const name of expected) {
    const stat = lstatSync(join(root, name));
    if (!stat.isFile() || stat.nlink !== 1) throw mismatch(`alias ${name}`);
  }
}

// A separate raw report preserves the producer's publication boundary.
// Unlike an archive reference in the result, it also binds the invocation
// responsible for dist, the floor bundle, and the final metadata publication.
export function buildSource(result) {
  const { headSha, treeSha, planDigest, attempt, commands, artifacts } = result;
  const bundle = commands.findIndex(bundleCommand);
  const rows = artifacts
    .map(({ path, size, digest }) => {
      const index = path === 'build.tar' ? 1 : path === 'runtime-floor.tar' ? bundle : commands.length - 1;
      const { command, startedAt, finishedAt } = commands[index];
      return { path, size, digest, index, command, startedAt, finishedAt };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  const bytes = JSON.stringify({ headSha, treeSha, planDigest, attempt, launchDigest: result.launchDigest, rows });
  return { bytes, reference: { path: 'build-outputs.json', digest: createHash('sha256').update(bytes).digest('hex') } };
}
