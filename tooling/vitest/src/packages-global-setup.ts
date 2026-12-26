import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOutputs, verifyPreparedBuild } from '../../ci/prepared-build.mjs';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

// The runner also executes this file directly as ESM, without a Vitest project.
export default function preparePackagesProjectEmittedArtifacts(project = { config: { root: repoRoot } }) {
  function prepare() {
    if (verifyPreparedBuild(repoRoot, process.env.FLUO_VERIFIED_BUILD)) return;
    const options = Object.freeze({ cwd: repoRoot, timeout: 60_000, killSignal: 'SIGTERM' });
    const filters = [];
    let directories = null;
    if (dirname(project.config.root) === join(repoRoot, 'packages')) {
      filters.push('--filter', `{./${relative(repoRoot, project.config.root)}}...`);
      const selected = execFileSync(pnpm, [...filters, 'list', '--depth', '-1', '--json'], { ...options, encoding: 'utf8' });
      directories = [];
      for (const entry of JSON.parse(selected)) {
        if (dirname(entry.path) === join(repoRoot, 'packages')) directories.push(relative(repoRoot, entry.path));
      }
    }
    // No worker may clean outputs while other workers copy, import or typecheck them.
    execFileSync(pnpm, [...filters, 'build'], { ...options, stdio: 'inherit' });
    const files = buildOutputs(repoRoot, directories);
    if ('provide' in project && typeof project.provide === 'function') {
      project.provide('fluoPackageOutputs', files);
    }
  }
  prepare();
  if ('onTestsRerun' in project && typeof project.onTestsRerun === 'function') project.onTestsRerun(prepare);
}
