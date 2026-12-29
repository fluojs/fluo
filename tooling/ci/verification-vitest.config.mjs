import { join } from 'node:path';
import { createFluoVitestWorkspaceConfig } from '../vitest/src/index.ts';

// Only the shared transformer, metadata setup and source aliases. Selection
// comes from the plan; collecting must never run a second global build.
export default createFluoVitestWorkspaceConfig(new URL('../../', import.meta.url), {
  resolve: {
    alias: [
      {
        find: '@fluojs/testing/http-adapter-portability',
        replacement: join(process.cwd(), 'packages/testing/src/portability/http-adapter-portability.ts'),
      },
      {
        find: '@fluojs/testing/fetch-style-websocket-conformance',
        replacement: join(process.cwd(), 'packages/testing/src/conformance/fetch-style-websocket-conformance.ts'),
      },
    ],
  },
});
