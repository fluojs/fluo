import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Run outside Vitest so its own imports cannot satisfy a missing peer.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^(?:vitest(?:\/|$)|@fluojs\/platform-nodejs(?:\/|$)|(?:node:)?(?:http|https|http2|net)$)/.test(specifier)) {
      throw new Error(`Unexpected base helper dependency: ${specifier}`);
    }
    return nextResolve(specifier, context);
  },
});

const { Test } = await import('@fluojs/testing');
const { Test: ModuleTest } = await import('@fluojs/testing/module');
const { makeRequest } = await import('@fluojs/testing/http');
await import('@fluojs/testing/types');
assert.equal(ModuleTest, Test);
assert.equal(typeof makeRequest, 'function');

const { Module } = await import('@fluojs/core');
class RootModule {}
Module()(RootModule);

const compiled = await Test.createTestingModule({ rootModule: RootModule }).compile();
await compiled.container.dispose();

const app = await Test.createApp({ rootModule: RootModule });
try {
  const response = await app.request('GET', '/missing').send();
  assert.equal(response.status, 404);
} finally {
  await app.close();
}
