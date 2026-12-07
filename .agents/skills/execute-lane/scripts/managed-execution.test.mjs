import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { managedCalls } from './managed-execution.mjs';

// Controlled legacy fixture universe: report the real kernel process table
// under the test runner, regardless of cwd, uid or permission to read cwd.
// The separate managed/legacy protected-process integration uses the host ps.
export function fixtureProcessTable(bin) {
  if (process.platform !== 'linux') return;
  writeFileSync(join(bin, 'ps'), `#!/bin/sh
if [ "$*" != '-axo pid=,ppid=,uid=,stat=,command=' ]; then exec /bin/ps "$@"; fi
rows=$(/bin/ps "$@") || exit $?
printf '%s\\n' "$rows" | awk -v root=${process.pid} '
  { parent[$1]=$2; row[$1]=$0 }
  END { for (id in row) { p=id; while (p in parent && p!=root && p!=parent[p]) p=parent[p];
    if (p==root) print row[id] } }'
`, { mode: 0o755 });
}

if (import.meta.main) test('native coverage rejects injections, duplicate requests, unknown tools and missing delivery', () => {
  const b = { node: process.execPath, state_root: '/state root', key: '0'.repeat(64), id: '2'.repeat(32) };
  const path = fileURLToPath(new URL('./managed-execution.mjs', import.meta.url));
  const token = '3'.repeat(32);
  const command = `'${b.node}' '${path}' wait '/state root' ${b.key} ${b.id} ${token} 'printf "$HOME" && false'`;
  const call = { type: 'toolCall', id: 'one', name: 'bash', arguments: { command } };
  const event = c => ({ message: { role: 'assistant', content: [c] } });
  const result = { message: { role: 'toolResult', toolCallId: 'one', toolName: 'bash', isError: false } };
  assert.equal(managedCalls([event(call), result], b, true)[0].command, 'printf "$HOME" && false');
  for (const altered of ['pwd', `${command}; pwd`, `${command}\ntrue`, `cd /; ${command}`, `${command} > /dev/null`]) {
    assert.throws(() => managedCalls([event({ ...call, arguments: { command: altered } }), result], b, true),
      /unmatched bash transport/u);
  }
  assert.throws(() => managedCalls([event({ ...call, name: 'eval' })], b, true), /unknown execution tool/u);
  assert.throws(() => managedCalls([event(call)], b, true), /missing native result/u);
  assert.throws(() => managedCalls([event(call), result, result], b, true), /unmatched native result/u);
  assert.throws(() => managedCalls([event(call), result, event({ ...call, id: 'two' })], b, true),
    /unmatched bash transport/u);
});

if (import.meta.main) test('supervisor distinguishes root exit and closed stdio from detached descendant settlement',
  { skip: process.platform !== 'linux', timeout: 15000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'managed-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binary = join(dir, 'supervisor');
    const cc = spawnSync('cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-o', binary,
      fileURLToPath(new URL('./managed-execution-supervisor.c', import.meta.url))]);
    assert.equal(cc.status, 0, cc.stderr.toString());
    const server = createServer();
    server.listen(join(dir, 'gate'));
    await once(server, 'listening');
    t.after(() => server.close());
    const connection = once(server, 'connection');
    const child = spawn(binary, ['/bin/sh', '-c', `setsid ${process.execPath} -e '
      process.chdir("/");
      const s = require("node:net").connect(process.argv[1]);
      s.setTimeout(5000, () => s.destroy());
      s.resume();' "$1" </dev/null >/dev/null 2>&1 & exit 7`, 'fixture', join(dir, 'gate')],
    { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdio[3] })[Symbol.asyncIterator]();
    assert.match((await lines.next()).value, /^start [1-9]\d* \d+$/u);
    assert.equal((await lines.next()).value, 'exit 7');
    const [gate] = await connection;
    await Promise.all([child.stdout, child.stderr].map(stream =>
      stream.readableEnded ? undefined : once(stream.resume(), 'end')));
    assert.equal(child.exitCode, null);
    gate.end();
    assert.equal((await lines.next()).value, 'settled');
    assert.deepEqual(await closed, [0, null]);
  });
