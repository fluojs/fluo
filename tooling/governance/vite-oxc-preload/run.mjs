import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..');
const scratch = join(repo, '.omo');
mkdirSync(scratch, { recursive: true });
console.log({
  head: execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version,
  executable: process.execPath,
  npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
});

for (const [vite, rolldown] of [
  ['8.2.4', '1.2.7'],
  ['8.4.6', '1.6.0'],
]) {
  const cwd = mkdtempSync(join(scratch, `preload-${vite}-`));
  try {
    const dependencies = { vite, rolldown, vitest: '4.1.12' };
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies }));
    writeFileSync(join(cwd, 'tsconfig.json'), '{"compilerOptions":{"target":"ES2022","experimentalDecorators":false}}');
    execFileSync(
      'npm',
      ['install', '--prefix', cwd, '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-offline'],
      {
        cwd,
        stdio: 'inherit',
      },
    );
    mkdirSync(join(cwd, 'node_modules/@fluojs'), { recursive: true });
    for (const name of ['core', 'http', 'vite']) {
      symlinkSync(join(repo, 'packages', name), join(cwd, 'node_modules/@fluojs', name), 'dir');
    }
    copyFileSync(join(repo, 'packages/vite/test-fixtures/vite8-field-decorator.ts'), join(cwd, 'dto.ts'));
    for (const file of ['probe.mjs', 'plugins.mjs', 'evaluate.mjs']) {
      copyFileSync(join(import.meta.dirname, file), join(cwd, file));
    }
    for (const mode of ['babel', 'native', 'off', 'on']) {
      console.log(vite, rolldown, mode);
      const check = spawnSync(process.execPath, ['probe.mjs'], {
        cwd,
        env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', mode, vite, rolldown },
        stdio: 'inherit',
      });
      if (check.error) throw check.error;
      console.log('probe exit', check.status);
      if (check.status !== 0) process.exitCode = 1;
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
