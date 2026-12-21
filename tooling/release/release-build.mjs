import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Only the build outputs of this checkout may cross the release job boundary.
function outputDirectories() {
  const directories = [];
  for (const entry of readdirSync('packages', { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const root = join('packages', entry.name);
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (manifest.scripts?.build) directories.push(join(root, 'dist'));
  }
  if (!directories.length) throw new Error('No release build targets');
  return directories.sort();
}

function checkOutput(directory) {
  if (!lstatSync(directory).isDirectory()) throw new Error(`Invalid build directory: ${directory}`);
  const files = readdirSync(directory, { recursive: true, withFileTypes: true });
  if (!files.some(file => file.isFile()) || files.some(file => !file.isDirectory() && !file.isFile())) {
    throw new Error(`Empty or unsupported release output: ${directory}`);
  }
}

const [operation, archive, sha, expected] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
if (git('rev-parse', 'HEAD') !== sha || git('status', '--porcelain', '--untracked-files=all')) {
  throw new Error('Release requires a clean checkout at the exact push SHA');
}
const directories = outputDirectories();
const digest = () => createHash('sha256').update(sha).update('\0').update(readFileSync(archive)).digest('hex');
if (operation === 'pack') {
  for (const directory of directories) checkOutput(directory);
  execFileSync('tar', ['-cf', archive, '--', ...directories]);
  console.log(digest());
} else if (operation === 'restore') {
  // acquire-build-artifact already authenticated the outer ZIP and its run.
  // Check the original pre-test bytes before tar writes anything to the checkout.
  if (!expected || digest() !== expected) throw new Error('Release build digest mismatch');
  for (const directory of directories) {
    if (lstatSync(directory, { throwIfNoEntry: false })) throw new Error(`Existing output: ${directory}`);
  }
  execFileSync('tar', ['-xf', archive, '--', ...directories]);
  for (const directory of directories) checkOutput(directory);
} else {
  throw new Error('Expected release build operation pack or restore');
}
