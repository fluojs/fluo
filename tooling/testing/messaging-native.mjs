import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBroker } from './messaging-native-brokers.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(root);
const fixture = 'tooling/testing/fixtures/messaging-native';
const args = process.argv.slice(2);
const requested = args
  .find((arg) => arg.startsWith('--case='))
  ?.slice(7)
  ?.split(',') ?? ['redis', 'streams', 'event-bus', 'nats', 'rabbitmq', 'kafka', 'mqtt', 'grpc'];
const grpcCases = [
  'unary',
  'server-end',
  'server-error',
  'client-end',
  'client-error',
  'bidi-end',
  'bidi-error',
  'client-writer-error',
  'bidi-writer-error',
].map((mode) => `grpc-${mode}`);
const allowed = ['redis', 'streams', 'event-bus', 'nats', 'rabbitmq', 'kafka', 'mqtt', ...grpcCases];
const selected = requested.flatMap((name) => (name === 'grpc' ? grpcCases : [name]));
if (
  new Set(selected).size !== selected.length ||
  selected.some((name) => !allowed.includes(name)) ||
  args.some((arg) => !arg.startsWith('--case=') && !['--prepared', '--prepare-only', '--build'].includes(arg))
) {
  throw new Error(
    'Usage: node tooling/testing/messaging-native.mjs [--case=redis,streams,event-bus,nats,rabbitmq,kafka,mqtt,grpc] [--prepared|--prepare-only] [--build]',
  );
}
const directory = resolve('.omo/messaging-native', `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}`);
mkdirSync(directory, { recursive: true });
const receipt = {
  version: 1,
  purpose: '#4557 manual native integration (not a CI/lane gate)',
  mode: args.includes('--prepare-only') ? 'prepare' : 'native',
  directory,
  started: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  argv: process.argv,
  selected,
  commands: [],
  scenarios: [],
  cleanup: [],
};
const save = () => writeFileSync(resolve(directory, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);

async function execute(command, argv, options = {}) {
  const index = receipt.commands.length;
  const record = {
    command,
    argv,
    started: new Date().toISOString(),
    timeout: options.timeout ?? 120_000,
    endpoints: Object.fromEntries(
      Object.entries(options.env ?? {}).filter(([name]) =>
        ['REDIS_PORT', 'NATS_PORT', 'RABBITMQ_PORT', 'KAFKA_PORT', 'MQTT_PORT'].includes(name),
      ),
    ),
  };
  receipt.commands.push(record);
  save();
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(command, argv, {
      cwd: root,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeout ?? 120_000,
      killSignal: 'SIGKILL',
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.once('error', (error) => {
      record.spawnError = String(error);
      save();
      reject(error);
    });
    child.once('close', (code, signal) => {
      Object.assign(record, { ended: new Date().toISOString(), code, signal });
      writeFileSync(resolve(directory, `${index}.stdout.log`), stdout);
      writeFileSync(resolve(directory, `${index}.stderr.log`), stderr);
      save();
      if (code === 0) resolvePromise({ code, stdout, stderr });
      else reject(new Error(`${command} ${argv.join(' ')} failed: ${code} ${signal ?? ''}`));
    });
  });
}

function hashes(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.generated'].includes(entry.name)) return [];
    const file = resolve(path, entry.name);
    return entry.isDirectory()
      ? hashes(file)
      : [
          {
            path: relative(root, file),
            sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
          },
        ];
  });
}

const failures = [];
try {
  receipt.head = (await execute('git', ['rev-parse', 'HEAD'])).stdout.trim();
  receipt.worktree = (await execute('git', ['status', '--short'])).stdout;
  receipt.fixture = hashes(resolve(fixture));
  receipt.runner = ['tooling/testing/messaging-native.mjs', 'tooling/testing/messaging-native-brokers.mjs'].map(
    (path) => ({
      path,
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    }),
  );
  if (args.includes('--build')) {
    await execute('pnpm', [
      '--filter',
      '@fluojs/microservices...',
      '--filter',
      '@fluojs/event-bus...',
      '--filter',
      '@fluojs/runtime...',
      'build',
    ]);
  }
  if (!args.includes('--prepared')) {
    await execute('pnpm', ['exec', 'tsc', '-p', `${fixture}/tsconfig.json`, '--noEmit']);
    const sources = readdirSync(fixture)
      .filter((name) => name.endsWith('.mts'))
      .map((name) => `${fixture}/${name}`);
    rmSync(resolve(fixture, '.generated'), { recursive: true, force: true });
    await execute('pnpm', [
      'exec',
      'babel',
      ...sources,
      '--extensions',
      '.mts',
      '--out-file-extension',
      '.mjs',
      '--out-dir',
      `${fixture}/.generated`,
      '--config-file',
      './tooling/babel/babel.config.cjs',
    ]);
  }
  receipt.runtime = ['microservices', 'event-bus', 'runtime'].flatMap((name) =>
    hashes(resolve(`packages/${name}/dist`)),
  );
  receipt.compiled = hashes(resolve(`${fixture}/.generated`));
  if (!args.includes('--prepare-only')) {
    for (const name of selected) {
      const acquired = [];
      const defer = (resource, close) => acquired.push({ resource, close });
      try {
        const env = { ...process.env };
        const broker = ['redis', 'streams', 'event-bus'].includes(name) ? 'redis' : name;
        if (!name.startsWith('grpc-')) {
          const port = await startBroker(broker, { execute, defer, directory });
          env[`${broker.toUpperCase()}_PORT`] = String(port);
        }
        const path = resolve(directory, `${name}.json`);
        await execute(process.execPath, [`${fixture}/.generated/main.mjs`, name, path], { env, timeout: 90_000 });
        const result = JSON.parse(readFileSync(path, 'utf8'));
        if (result.status !== 'passed') throw new Error(`Missing passed scenario ${name}`);
        receipt.scenarios.push(result);
      } catch (error) {
        failures.push(error);
        receipt.scenarios.push({ scenario: name, status: 'failed', error: String(error) });
      } finally {
        for (const { resource, close } of acquired.reverse()) {
          try {
            await close();
            receipt.cleanup.push({ resource, status: 'closed' });
          } catch (error) {
            failures.push(error);
            receipt.cleanup.push({ resource, status: 'failed', error: String(error) });
          }
        }
        save();
      }
    }
  }
} catch (error) {
  failures.push(error);
} finally {
  receipt.ended = new Date().toISOString();
  receipt.status = failures.length ? 'failed' : 'passed';
  receipt.errors = failures.map(String);
  save();
  console.log(`Native receipt: ${directory}/receipt.json (${receipt.status})`);
}
if (failures.length) process.exitCode = 1;
