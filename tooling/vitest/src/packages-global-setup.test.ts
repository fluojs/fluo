import { execFileSync } from 'node:child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOutputs } from '../../ci/prepared-build.mjs';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(),
}));
vi.mock('../../ci/prepared-build.mjs', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../ci/prepared-build.mjs')>(),
  buildOutputs: vi.fn(),
}));

import packagesGlobalSetup from './packages-global-setup.js';

describe('packages project emitted artifact setup', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('bounds the single workspace build and does not publish a failed build to workers', () => {
    vi.stubEnv('FLUO_VERIFIED_BUILD', undefined);
    const provide = vi.fn();
    const failure = new Error('compiler failed');
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw failure; });
    const project = { config: { root: process.cwd() }, provide };

    expect(() => packagesGlobalSetup(project)).toThrow(failure);

    expect(execFileSync).toHaveBeenCalledTimes(1);
    expect(execFileSync).toHaveBeenCalledWith(
      process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
      ['build'],
      expect.objectContaining({ killSignal: 'SIGTERM', timeout: 60_000 }),
    );
    expect(buildOutputs).not.toHaveBeenCalled();
    expect(provide).not.toHaveBeenCalled();
  });
});
