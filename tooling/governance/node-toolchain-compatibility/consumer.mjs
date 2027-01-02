// Invoked by linux.sh with the actual Node binary under test.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [, , directory, mode] = process.argv;
/** @param {string} name */
const tarball = (name) => `file:${resolve(directory, `${name}.tgz`)}`;
const portable = Object.fromEntries(
  readdirSync(directory)
    .map((file) => file.replace(/\.tgz$/u, ''))
    .filter((name) => !['vite', 'platform-nodejs'].includes(name))
    .map((name) => [`@fluojs/${name}`, tarball(name)]),
);
const compiler = {
  '@fluojs/vite': tarball('vite'),
  '@babel/core': '8.0.6',
  '@babel/plugin-proposal-decorators': '8.0.2',
  '@babel/preset-typescript': '8.0.1',
};
const oxc = { 'oxc-transform': '0.165.1', '@oxc-project/runtime': '0.165.1' };
const helper = '@oxc-project/runtime/helpers/applyDecs2311';
/** @param {string} vitest */
const runner = (vitest) => ({ vitest, '@vitest/coverage-v8': vitest });
const v4 = '4.1.12';
const v5 = '5.1.2';
const locked = '8.2.4';
console.log(process.platform, process.arch, process.version, process.execPath, directory, mode);

/**
 * @typedef {{owner: string, patterns: RegExp[], status?: number, finding?: boolean}} Rejection
 * @param {string} cwd
 * @param {string} stage
 * @param {string} command
 * @param {string[]} args
 * @param {Rejection} [rejection]
 */
function check(cwd, stage, command, args, rejection) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 180_000 });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  console.log(stage, result.status, output.trim());
  if (!rejection) {
    assert.equal(result.status, 0, stage);
    return;
  }
  assert.equal(result.status, rejection.status ?? 1, stage);
  for (const pattern of rejection.patterns) assert.match(output, pattern);
  if (stage === 'tsc') assert.equal(output.match(/error TS\d+/gu)?.length, rejection.patterns.length);
  console.log(rejection.finding ? 'observed incompatibility:' : 'negative control:', stage, rejection.owner);
}

/**
 * @param {string} label
 * @param {Record<string, string>} input
 * @param {Rejection} [rejection]
 */
function fixture(label, input, rejection) {
  const cwd = mkdtempSync(resolve('consumer-'));
  const dependencies = { ...input, typescript: '6.0.2', '@types/node': '24.19.1' };
  console.log(label, cwd, JSON.stringify(dependencies));
  try {
    writeFileSync(`${cwd}/package.json`, JSON.stringify({ private: true, type: 'module', dependencies }));
    check(
      cwd,
      'install',
      'npm',
      [
        'install',
        '--engine-strict',
        '--strict-peer-deps',
        '--ignore-scripts',
        '--prefer-offline',
        '--before=2027-01-01T00:00:00Z',
        '--no-audit',
        '--no-fund',
      ],
      rejection,
    );
    if (rejection) return;
    for (const [name, version] of Object.entries(dependencies)) {
      const actual = JSON.parse(readFileSync(`${cwd}/node_modules/${name}/package.json`, 'utf8'));
      if (!version.startsWith('file:')) assert.equal(actual.version, version);
      console.log(actual.name, actual.version, actual.engines?.node);
    }
    for (const bin of ['vite', 'vitest', 'tsc']) {
      if (bin !== 'tsc' && !input[bin]) continue;
      const path = realpathSync(`${cwd}/node_modules/.bin/${bin}`);
      check(cwd, path, process.execPath, [path, '--version']);
    }
    const entries = ['vite'];
    if (input['@fluojs/vite']) entries.push('@fluojs/vite');
    if (input['@fluojs/platform-nodejs']) entries.push('@fluojs/platform-nodejs');
    if (input['@fluojs/testing']) {
      entries.push('@fluojs/testing', '@fluojs/testing/module', '@fluojs/testing/http', '@fluojs/testing/types');
    }
    if (input['@vitejs/plugin-react']) entries.push('@vitejs/plugin-react');
    if (input['oxc-transform']) entries.push('oxc-transform');
    if (input.vitest) {
      entries.push('vitest/config', 'vitest/node');
      if (input['@vitest/coverage-v8']) entries.push('@vitest/coverage-v8');
      if (input['@fluojs/testing']) entries.push('@fluojs/testing/mock');
    }
    /** @type {(modules: string[], failure?: Rejection) => void} */
    const run = (modules, failure) =>
      check(
        cwd,
        'import',
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `for (const id of ${JSON.stringify(modules)}) {
            console.log(id, import.meta.resolve(id));
            await import(id);
          }
          console.log(process.report.getReport().sharedObjects.filter(path => path.endsWith('.node')));`,
        ],
        failure,
      );
    /** @type {(modules: string[], failure?: Rejection) => void} */
    const typecheck = (modules, failure) => {
      writeFileSync(`${cwd}/index.mts`, modules.map((id, i) => `import * as m${i} from '${id}';`).join('\n'));
      const checkMocks = input['@fluojs/testing'] && input.vitest && input.vite === locked;
      if (checkMocks) copyFileSync(new URL('./mock.mts', import.meta.url), `${cwd}/mock.mts`);
      check(
        cwd,
        'tsc',
        process.execPath,
        [
          'node_modules/typescript/bin/tsc',
          '--strict',
          '--module',
          'nodenext',
          '--target',
          'esnext',
          '--types',
          'node',
          '--noEmit',
          'index.mts',
          ...(checkMocks ? ['mock.mts'] : []),
        ],
        failure,
      );
      if (checkMocks) check(cwd, 'mock', process.execPath, ['mock.mts']);
    };
    run(input['oxc-transform'] ? [...entries, helper] : entries);
    if (label === 'React 5') {
      typecheck(entries, {
        owner: '@vitejs/plugin-react@5.1.4 + Babel 8',
        finding: true,
        status: 2,
        patterns: [
          /@babel\/core.*TS7016.*convert-source-map/u,
          /plugin-react.*TS2459.*ParserOptions/u,
          /plugin-react.*TS2305.*TransformOptions/u,
        ],
      });
    } else {
      typecheck(entries);
    }
    if (input['@fluojs/testing'] && !input.vitest) {
      run(['@fluojs/testing/mock'], { owner: 'mock', patterns: [/ERR_MODULE_NOT_FOUND/u, /package 'vitest'/u] });
      typecheck(['@fluojs/testing/mock'], { owner: 'mock', status: 2, patterns: [/mock.d.ts.*TS2307.*'vitest'/u] });
    }
    if (label === 'candidate' && input.vite === locked) {
      typecheck([helper], { owner: helper, finding: true, status: 2, patterns: [/TS7016.*applyDecs2311/u] });
      if (directory === 'primary-packs') {
        for (const version of ['27.0.0', '26.1.0-rc.1']) {
          check(
            cwd,
            `synthetic engine only ${version}`,
            process.execPath,
            [
              '-e',
              `require('/usr/local/lib/node_modules/npm/node_modules/npm-install-checks')
                .checkEngine(require('./node_modules/@fluojs/vite/package.json'), '11.19.0', '${version}')`,
            ],
            version === '27.0.0' ? { owner: '@fluojs/vite', patterns: [/EBADENGINE/u] } : undefined,
          );
        }
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const oldVite = {
  owner: 'vitest',
  patterns: [/code ERESOLVE/u, /Found: vite@6\.2\.0/u, /peer vite@.*from vitest@5\.1\.2/u],
};

function testingPeers() {
  const testing = { vite: locked, ...portable };
  fixture(
    'testing peer below minimum',
    { ...testing, vitest: '4.1.10' },
    {
      owner: '@fluojs/testing',
      patterns: [/code ERESOLVE/u, /Found: vitest@4\.1\.10/u, /peerOptional vitest@.*from @fluojs\/testing@/u],
    },
  );
  fixture('testing peer 4 minimum', { ...testing, vitest: '4.1.11' });
  fixture('testing peer 5', { ...testing, vitest: v5 });
}

if (mode === 'testing') {
  fixture('absent', { vite: locked, ...portable });
  fixture('locked', { vite: locked, ...portable, vitest: v4 });
  fixture('old Vite', { vite: '6.2.0', ...portable, vitest: v5 }, oldVite);
  testingPeers();
} else if (mode === 'control') {
  fixture('standalone', { vite: locked, ...oxc, ...runner(v4) });
  fixture(
    'node listener',
    { ...portable, '@fluojs/platform-nodejs': tarball('platform-nodejs') },
    {
      owner: '@fluojs/platform-nodejs',
      patterns: [/code EBADENGINE/u, /@fluojs\/platform-nodejs@/u],
    },
  );
  if (process.versions.node.startsWith('25.')) {
    fixture(
      'Vitest 5 engine',
      { vite: locked, vitest: v5 },
      {
        owner: 'vitest',
        patterns: [/code EBADENGINE/u, /vitest@5\.1\.2/u],
      },
    );
  }
} else {
  assert.equal(mode, 'supported');
  for (const vite of ['6.2.0', '6.4.0', '7.0.0', locked, '8.4.6']) {
    const tools = { vite, ...compiler, ...(vite.startsWith('8.') ? { '@vitejs/plugin-react': '6.1.2' } : {}) };
    const packed = { ...tools, ...portable, '@fluojs/platform-nodejs': tarball('platform-nodejs') };
    fixture('absent', packed);
    fixture(vite === locked ? 'locked' : 'v4', { ...packed, ...runner(v4) });
    fixture('candidate', { ...tools, ...oxc, ...runner(v5) }, vite === '6.2.0' ? oldVite : undefined);
    if (vite === '6.2.0') fixture('React 5', { ...packed, '@vitejs/plugin-react': '5.1.4' });
  }
  testingPeers();
  fixture(
    'React peer',
    { vite: '7.0.0', '@vitejs/plugin-react': '6.1.2' },
    {
      owner: '@vitejs/plugin-react',
      patterns: [/code ERESOLVE/u, /peer vite@.*from @vitejs\/plugin-react@/u],
    },
  );
}
