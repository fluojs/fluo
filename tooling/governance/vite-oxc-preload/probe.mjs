import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build, createServer, transformWithOxc, version } from 'vite';
import { inspect, mode, observer, plugin, preload } from './plugins.mjs';

for (const name of ['vite', 'rolldown', 'vitest']) {
  const url = import.meta.resolve(name);
  assert.ok(url.startsWith(new URL(`./node_modules/${name}/`, import.meta.url).href));
  console.log(url);
}
assert.equal(
  createRequire(import.meta.resolve('vitest')).resolve('vite'),
  createRequire(import.meta.url).resolve('vite'),
);
const source = `
globalThis.calls ??= 0;
let atDecoration = false;
let bag;
function mark(_value: undefined, context: ClassFieldDecoratorContext) {
  globalThis.calls++;
  atDecoration = Symbol.metadata === Symbol.for('fluo.symbol.metadata');
  bag = context.metadata;
  if (bag) bag.mark = context.name;
}
class Sample { @mark name = ''; }
const own = !!Symbol.metadata && Object.hasOwn(Sample, Symbol.metadata);
const result = { calls: globalThis.calls, atDecoration, own, sameBag: own && Sample[Symbol.metadata] === bag,
  value: Sample[Symbol.metadata]?.mark ?? null };
export default result;
`;
const ok = { calls: 1, atDecoration: true, own: true, sameBag: true, value: 'name' };
const missing = { calls: 1, atDecoration: false, own: false, sameBag: false, value: null };
const inject = mode === 'babel' || mode === 'on';
const old = version === '8.2.4' && mode !== 'babel';
const stage = { syntax: old, imports: Number(inject) };
const options = { configFile: false, logLevel: 'silent' };

function checkMap(map, original) {
  const decoded = typeof map === 'string' ? JSON.parse(map) : map;
  assert.equal(decoded.version, 3);
  assert.ok(decoded.mappings.length > 0 && decoded.sourcesContent.includes(original));
}

async function boundaries() {
  for (const transformBoundary of ['application', 'test']) {
    const hook = await plugin({ transformBoundary, sourceMaps: true });
    if (!hook) return;
    for (const id of ['a.ts', 'a.tsx?import', 'a.mts#hash', 'a.cts', 'a.test.ts?x', 'a.spec.tsx']) {
      const input = id.includes('tsx') ? `${source}export const view: unknown = <div />;` : source;
      const result = await hook.transform(input, resolve(id));
      if (transformBoundary === 'application' && /\.(?:test|spec)\./u.test(id)) {
        assert.equal(result, null);
        continue;
      }
      checkMap(result.map, input);
      const cjs = id === 'a.cts' && mode === 'babel';
      if (cjs) assert.equal(result.code.split(`require("${preload}")`).length, 2);
      assert.deepEqual(inspect(result.code, id.split(/[?#]/u)[0]), { syntax: old, imports: Number(inject && !cjs) });
    }
    for (const id of ['a.d.ts?x', 'a.d.mts', 'a.d.cts', 'node_modules/a.ts', 'a.js']) {
      assert.equal(await hook.transform(source, resolve(id)), null);
    }
    // Check before Vite or ESM caching can hide duplicate imports.
    const explicit = await hook.transform(`import '${preload}';\n${source}`, resolve('explicit.ts'));
    assert.equal(inspect(explicit.code, 'explicit.ts').imports, 1);
  }
  for (const [command, sourcemap, sourceMaps, expected] of [
    ['build', false, undefined, false],
    ['build', true, undefined, true],
    ['serve', false, undefined, true],
    ['serve', true, false, false],
  ]) {
    const hook = await plugin({ sourceMaps });
    hook.configResolved({ command, build: { sourcemap } });
    const input = `// @mark\nexport const text = '@mark';`;
    const result = await hook.transform(input, resolve('plain.ts'));
    assert.equal(Boolean(result.map), expected);
    assert.equal(inspect(result.code, 'plain.ts').imports, 0);
  }
  if (mode !== 'babel') {
    await assert.rejects(plugin({ babelConfigFile: 'custom.cjs' }), /Custom Babel configurations/u);
  }
  console.log('boundaries: pass');
}

function run(...args) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  console.log(args[0], result.status, result.stdout.trim(), result.stderr.trim());
  return result;
}

async function ssr(name, prefix) {
  const dto = name === 'dto';
  const entry = resolve(dto ? 'dto.ts' : 'app.ts');
  if (!dto) writeFileSync(entry, prefix + source);
  const normal = [];
  const { output } = await build({
    ...options,
    plugins: [observer((stage) => normal.push(stage)), await plugin()],
    ssr: { external: ['@fluojs/core', '@fluojs/http'] },
    build: { ssr: entry, target: 'node24', minify: false, sourcemap: true, write: false },
  });
  const chunk = output.find((item) => item.isEntry);
  checkMap(chunk.map, readFileSync(entry, 'utf8'));
  const emitted = inspect(chunk.code, 'built.mjs');
  console.log(name, { normal, emitted });
  const imports = Number(inject || name === 'runtime');
  assert.deepEqual(normal, [{ syntax: old || mode === 'native', imports }]);
  assert.deepEqual(emitted, { syntax: old, imports });
  if (name === 'root') assert.match(chunk.code, /import\s*['"]@fluojs\/core['"]/u);
  writeFileSync('built.mjs', chunk.code);
  const { status, stdout, stderr } = run('evaluate.mjs', name, String(imports));
  if (old) {
    assert.equal(status, 1);
    assert.match(stderr, /@(mark|FromBody)[^\n]*\n\s*\^[\s\S]*SyntaxError: Invalid or unexpected token/u);
  } else if (!inject && !dto && name !== 'runtime') {
    assert.equal(status, 1);
    assert.match(stderr, /AssertionError.*missing Symbol.metadata at decoration/u);
    assert.deepEqual(JSON.parse(stdout), missing);
  } else {
    assert.equal(status, 0);
  }
}

async function dev() {
  writeFileSync('app.ts', source);
  const normal = [];
  const server = await createServer({
    ...options,
    plugins: [observer((stage) => normal.push(stage)), await plugin()],
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    assert.equal(Symbol.metadata, undefined);
    const client = await server.transformRequest('/app.ts');
    const syntax = inspect(client.code, 'app.js').syntax;
    assert.equal(syntax, old);
    const load = server.ssrLoadModule('/app.ts');
    if (old) {
      await assert.rejects(load, { name: 'SyntaxError', message: 'Invalid or unexpected token' });
    } else {
      const loaded = await load;
      console.log('dev SSR', loaded.default);
      assert.deepEqual(loaded.default, inject ? ok : missing);
    }
    console.log('dev', { normal, syntax });
    assert.deepEqual(normal, [stage, stage]);
  } finally {
    await server.close();
  }
}

if (mode === 'native' && old) {
  const { code } = await transformWithOxc(source, 'app.ts', {
    target: 'node24',
    tsconfig: { compilerOptions: { useDefineForClassFields: false } },
  });
  const { default: result } = await import(`data:text/javascript,${encodeURIComponent(code)}`);
  console.log('useDefineForClassFields=false', result);
  assert.equal(result.calls, 0);
}
await boundaries();
for (const [name, prefix] of Object.entries({
  bare: '',
  type: `import type * as Types from '${preload}';\n`,
  root: `import '@fluojs/core';\n`,
  runtime: `import '${preload}';\n`,
  dto: '',
})) {
  await ssr(name, prefix);
}
writeFileSync(
  'app.test.ts',
  `${source}
import { writeFileSync } from 'node:fs';
test('metadata', () => {
  writeFileSync('${mode}.json', JSON.stringify(result));
  expect(result).toEqual(${JSON.stringify(ok)});
});`,
);
const test = run('node_modules/vitest/vitest.mjs', 'run', '--config', 'plugins.mjs', '--configLoader', 'native');
assert.ok(test.stdout.includes(`normal:test ${JSON.stringify(stage)}`));
assert.equal(test.status, old || !inject ? 1 : 0);
if (old) {
  assert.match(test.stderr, /SyntaxError: Invalid or unexpected token/u);
} else {
  const snapshot = JSON.parse(readFileSync(`${mode}.json`, 'utf8'));
  console.log('Vitest', snapshot);
  assert.deepEqual(snapshot, inject ? ok : missing);
  if (!inject) assert.match(test.stderr, /AssertionError/u);
}
await dev();
