import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Arm only the last handoff. The real query has returned its bytes but
// the lead cannot consume them until an independent SQLite writer commits.
export function barrier(lane, target, query) {
  const { path, replacement } = typeof target === 'string' ? { path: target } : target;
  const { root } = lane;
  const original = process.env.PATH;
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', timeout: 5000 }).trim();
  execFileSync('mkfifo', [join(root, 'entered'), join(root, 'resume')], { timeout: 5000 });
  writeFileSync(join(root, 'git'), `#!/bin/sh
set -eu
root=$(dirname "$0")
for arg do
  if [ "$arg" = "${query}" ] && [ -f "$root/armed" ]; then
    mv "$root/armed" "$root/used"
    "${git}" "$@"
    echo "$arg" > "$root/entered"
    read -r result < "$root/resume"
    test "$result" = resume
    exit 0
  fi
done
exec "${git}" "$@"
`, { mode: 0o700 });
  const peer = fork(new URL('./handoff-peer.fixture.mjs', import.meta.url),
    [JSON.stringify({ root, path, replacement, dirty: path.endsWith('/answer') || !existsSync(path), query })],
    { timeout: 15000 });
  const closed = once(peer, 'close');
  return {
    arm() {
      writeFileSync(join(root, 'armed'), '', { flag: 'wx' });
      process.env.PATH = `${root}:${original}`;
    },
    async finish() {
      process.env.PATH = original;
      assert.deepEqual(await closed, [0, null]);
      assert.deepEqual(JSON.parse(readFileSync(join(root, 'peer.json'))), { pid: peer.pid, entered: query, path });
    },
  };
}
