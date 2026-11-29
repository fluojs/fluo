import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

export function biomeRunner() {
  const wrapper = realpathSync(new URL('../../../../node_modules/@biomejs/biome/package.json', import.meta.url));
  const wrapperManifest = JSON.parse(readFileSync(wrapper));
  const platform = `@biomejs/cli-${process.platform}-${process.arch}`;
  const native = realpathSync(createRequire(wrapper).resolve(`${platform}/package.json`));
  const manifest = JSON.parse(readFileSync(native));
  if (wrapperManifest.name !== '@biomejs/biome' || manifest.name !== platform
    || wrapperManifest.optionalDependencies?.[platform] !== manifest.version
    || wrapperManifest.version !== manifest.version) {
    throw new Error('inconsistent installed Biome package identity');
  }
  const executable = realpathSync(join(dirname(native), process.platform === 'win32' ? 'biome.exe' : 'biome'));
  if (dirname(executable) !== dirname(native)) throw new Error('Biome binary escaped its package');
  return { executable, version: manifest.version, sha256: createHash('sha256').update(readFileSync(executable)).digest('hex') };
}

export function captureBiomeDiagnostic(checkout, executable, args, failure, phase) {
  const started = performance.now();
  const result = spawnSync(executable, args, {
    cwd: checkout, env: {}, timeout: 30_000, maxBuffer: 256 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
  });
  const red = phase === 'RED';
  if (result.error || result.signal !== null || result.status !== (red ? 1 : 0)) {
    throw new Error(`${phase}: unexpected Biome execution result (exit=${result.status}, signal=${result.signal})`);
  }
  const report = JSON.parse(result.stdout);
  const { summary, diagnostics } = report;
  if (report.command !== 'lint' || summary?.unchanged !== 1 || summary.changed !== 0 || summary.skipped !== 0
    || summary.diagnosticsNotPrinted !== 0 || summary.errors !== (red ? 1 : 0)
    || !Array.isArray(diagnostics) || diagnostics.length !== (red ? 1 : 0)) {
    throw new Error(`${phase}: expected one linted file and ${red ? 'exactly one error' : 'no diagnostics'}`);
  }
  if (red) {
    const [error] = diagnostics;
    if (error.severity !== 'error' || error.category !== failure.rule
      || error.location?.path !== failure.file || error.location.start?.line !== failure.line) {
      throw new Error('RED: diagnostic does not match the reported rule and source location');
    }
  }
  return { exit_code: result.status, signal: result.signal, duration_ms: performance.now() - started,
    stdout: result.stdout, stderr: result.stderr };
}
