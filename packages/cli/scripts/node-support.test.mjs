import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('CLI rejects unsupported releases before loading compiler dependencies', () => {
  const bin = new URL('../bin/fluo.mjs', import.meta.url);
  for (const version of ['22.18.0', '23.0.0', '24.0.0', '24.10.99', '25.0.0', '25.9.0', '26.1.0-rc.1', '27.0.0']) {
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `Object.defineProperty(process.versions, 'node', { value: '${version}' }); await import(${JSON.stringify(bin.href)});`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1, version);
    assert.ok(result.stderr.includes(version), result.stderr);
    assert.ok(result.stderr.includes('^24.11.0 || ^26.0.0'), result.stderr);
  }
});
