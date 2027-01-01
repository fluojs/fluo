// Copied beside the isolated dependencies by run.mjs. Each invocation owns a fresh realm.
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const [, , compiler, target, mode, root] = process.argv;
const preload = mode === 'preload';
const babel = compiler === 'babel';
const engine = await import(babel ? '@babel/core' : 'oxc-transform');
const helpers = new Set();

async function transform(filename, source, jsx = false) {
  if (babel) {
    // The workspace config has no target preset. Keep it fixed for both target comparisons.
    return engine.transformAsync(source, {
      filename,
      babelrc: false,
      configFile: join(root, 'tooling/babel/babel.config.cjs'),
      sourceMaps: true,
      plugins: jsx ? [() => ({ manipulateOptions: (_, parser) => parser.plugins.push('jsx') })] : [],
    });
  }
  const output = engine.transformSync(filename, source, {
    sourceType: 'module',
    decorator: { legacy: false, lower: true },
    target,
    sourcemap: true,
    jsx: 'preserve',
  });
  for (const specifier of Object.values(output.helpersUsed)) helpers.add(specifier);
  return output;
}

async function parseError(filename, source) {
  if (babel) {
    try {
      await transform(filename, source);
    } catch (error) {
      if (error.code !== 'BABEL_PARSE_ERROR') throw error;
      return [error.message.split('\n')[0], error.loc.line, error.loc.column + 1];
    }
    throw new Error(`Unexpected Babel acceptance: ${filename}`);
  }
  const { errors } = await transform(filename, source);
  assert.equal(errors[0]?.severity, 'Error');
  return errors[0].codeframe;
}

async function load(file) {
  const source = readFileSync(file, 'utf8');
  const jsx = file.endsWith('.tsx');
  const { code, map, errors = [] } = await transform(file, source, jsx);
  assert.deepEqual(errors, []);
  assert.ok(code && map.mappings);
  assert.equal(map.sourcesContent[0], source);
  const output = `./${file}.mjs`;
  if (jsx) {
    // Same JSX-only finish for both compilers; do not let TypeScript lower decorators.
    assert.ok(code.includes('<Label'));
    assert.ok(!code.includes('@format'));
    const { outputText, diagnostics } = ts.transpileModule(code, {
      fileName: 'view.jsx',
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        jsxFactory: 'h',
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
      },
      reportDiagnostics: true,
    });
    assert.deepEqual(diagnostics, []);
    writeFileSync(output, outputText);
  } else {
    writeFileSync(`${output}.map`, JSON.stringify(map));
    writeFileSync(output, `${code}\n//# sourceMappingURL=${output}.map\n`);
  }
  return import(output);
}

const bad = 'class Broken { @field name = ; }';
const invalid = await parseError('broken.ts', bad);
const rawTsx = babel ? await parseError('view.tsx', readFileSync('view.tsx', 'utf8')) : 'preserved';
assert.equal(Symbol.metadata, undefined);
await import('@fluojs/core');
assert.equal(Symbol.metadata, undefined);
if (preload) await import('@fluojs/core/metadata-preload');

const { getFrameworkServiceIdentity, getOwnStandardConstructorMetadataBag, getStandardMetadataBag } =
  await import('@fluojs/core/internal');
const { FieldProbe, events } = await load('field.ts');
// Resolve the very same emitted file outside the temporary runtime's node_modules tree.
copyFileSync('field.ts.mjs', '../bare.mjs');
if (babel) {
  const bare = await import('../bare.mjs');
  assert.equal(new bare.FieldProbe().label, 'seed!');
} else {
  await assert.rejects(import('../bare.mjs'), { code: 'ERR_MODULE_NOT_FOUND', message: /@oxc-project\/runtime/u });
}
const { Parent, Child, Plain, Service, order } = await load('members.ts');
const { Input, materialize } = await load('validation.ts');
const { result } = await load('view.tsx');
const fluo = Symbol.for('fluo.symbol.metadata');
const fallback = Symbol.for('Symbol.metadata');
const key = preload ? fluo : fallback;
const classes = [FieldProbe, Service, Parent, Child, Plain, Input];
const own = (symbol) => classes.map((type) => Object.hasOwn(type, symbol));
const child = new Child();
const first = child.read();
child.count = 5;
let frame;
try {
  child.fail();
} catch (error) {
  if (error.message !== 'mapped probe') throw error;
  frame = error.stack.split('\n')[1];
}

// Snapshot before @fluojs/http installs the symbol as an import side effect.
const field = new FieldProbe();
const observed = {
  identity: getFrameworkServiceIdentity(Service),
  symbol: Symbol.metadata ? Symbol.keyFor(Symbol.metadata) : null,
  ownFluo: own(fluo),
  ownFallback: own(fallback),
  coreOwn: classes.map((type) => Boolean(getOwnStandardConstructorMetadataBag(type))),
  coreInherited: getStandardMetadataBag(Plain)?.Parent ?? null,
  field: [field.label, events, FieldProbe[key]?.packProbe],
  order,
  reads: [first, child.read()],
  declaration: Object.hasOwn(new Input(), 'name'),
  validation: [await materialize({ name: 'Ada' }), await materialize({}), await materialize({ name: 42 })],
  tsx: result,
};
assert.equal(Symbol.metadata, preload ? fluo : undefined);
const { dispatch } = await load('http.ts');
const http = await dispatch();
console.log(JSON.stringify({ compiler, target, mode, invalid, rawTsx, helpers: [...helpers], frame, observed, http }));

assert.equal(Symbol.metadata, fluo);
assert.deepEqual(http, { token: true, status: [201, 400, 404], body: { greeting: 'hi Ada', dto: true } });
assert.equal(helpers.size > 0, !babel);
assert.ok(helpers.size === 0 || helpers.has('@oxc-project/runtime/helpers/decorateElement'));
const line =
  readFileSync('members.ts', 'utf8')
    .split('\n')
    .findIndex((text) => text.includes('mapped probe')) + 1;
assert.ok(frame?.includes(`members.ts:${line}:11`), frame);
assert.ok(Object.hasOwn(FieldProbe[key], 'packProbe'));
assert.equal(Parent[key].Parent, 'class');
assert.ok(Object.hasOwn(Child[key], 'Child'));
assert.equal(Child[key].Child, 'class');
assert.equal(Object.getPrototypeOf(Child[key]), Parent[key]);
assert.equal(Object.hasOwn(Child[key], 'Parent'), false);
assert.equal(Child[key].Parent, 'class');
assert.equal(Parent[key].Child, undefined);
assert.equal(Plain[key], Parent[key]);
const decorated = [true, true, true, true, false, true];
const absent = classes.map(() => false);
assert.deepEqual(observed, {
  identity: { id: '@fluojs/probe/Service', version: 1 },
  symbol: preload ? 'fluo.symbol.metadata' : null,
  ownFluo: preload ? decorated : absent,
  ownFallback: preload ? absent : decorated,
  coreOwn: preload ? decorated : absent,
  coreInherited: preload ? 'class' : null,
  field: ['seed!', ['init:seed', 'extra:seed!', 'next:seed!'], 'label'],
  order: ['class:Parent', 'class:Child', 'method', 'method', 'accessor:12'],
  reads: [24, 34],
  declaration: true,
  validation: [
    { instance: true, name: 'Ada' },
    preload ? [{ field: 'name', code: 'REQUIRED' }] : { instance: true, name: null },
    preload ? [{ field: 'name', code: 'STRING' }] : { instance: true, name: 42 },
  ],
  tsx: 'label:ADA',
});
