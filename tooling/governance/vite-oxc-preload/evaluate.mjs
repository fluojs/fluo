import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

assert.equal(Symbol.metadata, undefined);
let loads = 0;
registerHooks({
  load(url, context, next) {
    if (url.endsWith('/core/dist/metadata-preload.js')) loads++;
    return next(url, context);
  },
});
const { default: result } = await import('./built.mjs');
assert.equal(loads, Number(process.argv[3]));
console.error('preload loads:', loads);
console.log(JSON.stringify(result));
if (process.argv[2] === 'dto') {
  assert.deepEqual(result, [
    { propertyKey: 'name', metadata: { source: 'body', key: 'display_name', optional: undefined } },
  ]);
} else {
  assert.equal(result.calls, 1);
  assert.equal(result.atDecoration, true, 'missing Symbol.metadata at decoration');
  assert.equal(result.own, true);
  assert.equal(result.sameBag, true);
  assert.equal(result.value, 'name');
}
