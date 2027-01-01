import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { parseSync, rolldownVersion, transformWithOxc, version } from 'vite';

export const { mode } = process.env;
assert.equal(version, process.env.vite);
assert.equal(rolldownVersion, process.env.rolldown);
if (mode !== 'babel') {
  registerHooks({
    resolve(specifier, context, next) {
      assert.doesNotMatch(specifier, /^@babel\/(?:core|plugin-proposal-decorators|preset-typescript)\b/u);
      return next(specifier, context);
    },
  });
}

export const preload = '@fluojs/core/metadata-preload';

function decorated(node) {
  return (
    node !== null && typeof node === 'object' && (node.type === 'Decorator' || Object.values(node).some(decorated))
  );
}

export function inspect(code, path) {
  const { errors, program } = parseSync(path, code);
  assert.deepEqual(errors, []);
  return {
    syntax: decorated(program),
    imports: program.body.filter(
      (item) => item.type === 'ImportDeclaration' && item.source.value === preload && item.importKind !== 'type',
    ).length,
  };
}

// Experiment only: lower before the normal hook, independently toggling the side effect.
export async function plugin(options = {}) {
  if (mode === 'babel') return (await import('@fluojs/vite')).fluoDecoratorsPlugin(options);
  if (mode === 'native') return null;
  assert.ok(!options.babelConfigFile, 'Custom Babel configurations require the existing plugin');
  let maps = false;
  return {
    name: 'probe-oxc',
    enforce: 'pre',
    configResolved(config) {
      maps = config.command === 'serve' || Boolean(config.build.sourcemap);
    },
    async transform(source, id) {
      const path = id.split(/[?#]/u)[0].replaceAll('\\', '/');
      if (!/\.(?:[cm]?ts|tsx)$/u.test(path) || /(?:^|\/)node_modules\/|\.d\.[cm]?ts$/u.test(path)) return null;
      if (options.transformBoundary !== 'test' && /\.(?:test|spec)\.[^.]+$/u.test(path)) return null;
      const { code, map } = await transformWithOxc(source, path, {
        target: 'node24',
        jsx: 'preserve',
        sourcemap: options.sourceMaps ?? maps,
      });
      if (mode === 'on' && inspect(source, path).syntax && !inspect(code, path).imports) {
        // The prepended import has no original source position.
        return { code: `import '${preload}';\n${code}`, map: map && { ...map, mappings: `;${map.mappings}` } };
      }
      return { code, map };
    },
  };
}

export function observer(record) {
  return {
    name: 'normal-stage',
    transform(code, id) {
      if (/\/(?:app|dto|app\.test)\.ts$/u.test(id)) record(inspect(code, id));
    },
  };
}

export default async () => ({
  plugins: [
    observer((result) => console.log('normal:test', JSON.stringify(result))),
    await plugin({ transformBoundary: 'test', sourceMaps: true }),
  ],
  test: { globals: true, maxWorkers: 1 },
});
