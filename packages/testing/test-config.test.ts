import { describe, expect, it } from 'vitest';

import config from './vitest.config.js';

describe('@fluojs/testing Vitest config', () => {
  it('requires serial file execution for the package-local suite that rebuilds dist', () => {
    expect(config.test?.fileParallelism).toBe(false);
  });
});
