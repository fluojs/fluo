import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempDisposableSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { git } from '../issue-ownership-git.mjs';
import { inScope, isSha } from './contract.mjs';
import { requireEvidence } from './evidence.mjs';
import { watchVisibility } from './git-exclusions.mjs';
import { directoryIdentity, evidenceDiff, gitLayout, gitlinkPath } from './git-layout.mjs';
import { gitFileVersion, watchDirectory, watchInput } from './inputs.mjs';

function records(checkout, ...args) {
  const { stdout } = git(checkout, args);
  requireEvidence(!stdout || stdout.endsWith('\0'), 'incomplete Git response');
  return stdout.split('\0').filter(Boolean);
}

function capture(checkout, path) {
  requireEvidence(!path.includes('\ufffd'), 'unrepresentable path');
  requireEvidence(!path.endsWith('/'), 'unsupported untracked entry');
  const file = join(checkout, path);
  requireEvidence(realpathSync(dirname(file)) === dirname(file), 'redirected work');
  watchInput(file);
  const stat = lstatSync(file);
  if (stat.isSymbolicLink()) {
    const link = readlinkSync(file, 'buffer');
    return isUtf8(link) ? { path, link: link.toString() } : { path, linkBytes: link.toString('base64') };
  }
  requireEvidence(stat.isFile(), 'unsupported worktree entry');
  return { path, mode: stat.mode, bytes: readFileSync(file, 'base64') };
}

function visible(checkout, paths) {
  const result = [];
  for (let offset = 0; offset < paths.length; offset += 128) {
    const batch = paths.slice(offset, offset + 128);
    // NUL framing preserves whitespace but does not disable leading ':' magic.
    const literal = batch.map(path => `./${path}`);
    const { stdout } = git(checkout, ['check-ignore', '-z', '--stdin'], {
      input: `${literal.join('\0')}\0`, allow: [0, 1],
    });
    requireEvidence(!stdout || stdout.endsWith('\0'), 'incomplete ignore response');
    const ignored = new Set(stdout.split('\0'));
    result.push(...batch.filter((_, index) => !ignored.has(literal[index])));
  }
  return result;
}

// A directory name is not evidence of work. Descend where Git can
// re-include files; only the repository's visible leaves count as work.
function watchDirectories(checkout, links, classify) {
  let level = [''];
  while (level.length) {
    const children = [];
    for (const dir of level) {
      const path = join(checkout, dir);
      watchDirectory(path, classify);
      requireEvidence(lstatSync(path).isDirectory(), 'redirected work');
      watchInput(join(path, '.gitignore'));
      watchInput(join(path, '.gitattributes'));
      for (const entry of readdirSync(path, { withFileTypes: true, encoding: 'buffer' })) {
        if (!entry.isDirectory()) { continue; }
        requireEvidence(isUtf8(entry.name), 'unrepresentable directory');
        const name = entry.name.toString();
        if (name === '.git') { continue; }
        const child = join(dir, name);
        if (!links.has(child)) { children.push(child); }
      }
    }
    level = visible(checkout, children);
  }
}

// Git freshens the shared part of a split index even on read-only status.
// Its timestamps are not a version; bind its identity and immutable bytes.
function sharedIndexVersion(path) {
  const file = lstatSync(path, { bigint: true });
  requireEvidence(file.isFile(), 'invalid shared index');
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
  return `${file.dev}:${file.ino}:${file.mode}:${hash}`;
}

function watchRefs(checkout, roots) {
  for (const root of roots) {
    const table = join(root, 'reftable');
    const list = join(table, 'tables.list');
    watchInput(list, 'checkout', gitFileVersion);
    if (lstatSync(list, { throwIfNoEntry: false })) {
      for (const file of readdirSync(table)) { watchInput(join(table, file), 'checkout', gitFileVersion); }
    }
  }
  const seen = new Set();
  let ref = 'HEAD';
  while (true) {
    requireEvidence(!seen.has(ref), 'circular Git reference');
    seen.add(ref);
    const target = git(checkout, ['symbolic-ref', '--quiet', '--no-recurse', ref], { allow: [0, 1] });
    if (target.status === 1) { break; }
    ref = target.stdout.trimEnd();
    requireEvidence(ref.startsWith('refs/') && !ref.includes('\ufffd') && !ref.includes('..'), 'invalid Git reference');
    for (const root of roots) { watchInput(join(root, ref), 'checkout', gitFileVersion); }
  }
}

function watchRepository(checkout, layout) {
  const { dir, common } = layout;
  // --git-path can canonicalize a symlink. Keep both names under observation.
  for (const name of ['HEAD', 'index']) { watchInput(join(dir, name), 'checkout', gitFileVersion); }
  for (const name of ['packed-refs', 'info/exclude', 'info/attributes']) {
    watchInput(join(common, name), 'checkout', gitFileVersion);
  }
  watchRefs(checkout, new Set([dir, common]));
  const names = ['HEAD', 'index', 'packed-refs', 'info/exclude', 'info/attributes'];
  const paths = git(checkout, ['rev-parse', '--path-format=absolute',
    ...names.flatMap(name => ['--git-path', name]), '--shared-index-path']).stdout.split('\n');
  // --shared-index-path contributes a line only for a split index.
  requireEvidence(paths.pop() === '', 'checkout identity');
  if (paths.at(-1) === '') { paths.pop(); }
  requireEvidence(paths.length === names.length || paths.length === names.length + 1, 'invalid Git paths');
  requireEvidence(paths.every(path => isAbsolute(path) && !path.includes('\ufffd')), 'invalid Git path');
  if (paths.length > names.length) { watchInput(paths.pop(), 'checkout', sharedIndexVersion); }
  for (const path of paths) { watchInput(path, 'checkout', gitFileVersion); }
  watchVisibility(checkout);
  return git(checkout, ['branch', '--show-current']).stdout.trimEnd();
}

// The index cannot name a removed gitlink. Git's staged deletion records
// identify its former checkout without treating arbitrary directories as repos.
function* checkoutEntries(checkout) {
  for (const entry of records(checkout, 'ls-files', '-v', '--stage', '-z')) {
    requireEvidence(entry.startsWith('H ') || entry.startsWith('M '), 'unobservable index');
    const match = /^. (\d{6}) ([a-f0-9]+) ([0-3])\t(.+)$/su.exec(entry);
    requireEvidence(match, 'invalid index entry');
    const [, mode, oid, stage, name] = match;
    yield { mode, oid, name, stage: Number(stage), removed: false };
  }
  const deleted = records(checkout, 'diff', ...evidenceDiff, '--cached', '--raw', '--no-abbrev', '--diff-filter=D', '-z');
  for (let i = 0; i < deleted.length; i += 2) {
    const match = /^:160000 000000 ([a-f0-9]+) 0+ D$/u.exec(deleted[i]);
    if (match) { yield { mode: '160000', oid: match[1], name: deleted[i + 1], removed: true }; }
  }
}

function watchIndex(checkout) {
  const links = new Map();
  const unmerged = [];
  const parents = new Map();
  const trackedDirectories = new Set();
  watchInput(join(checkout, '.gitattributes'));
  for (const { mode, oid, name, stage, removed } of checkoutEntries(checkout)) {
    requireEvidence(!name.includes('\ufffd'), 'invalid index entry');
    const parts = name.split('/');
    requireEvidence(!parts.includes('..'), 'invalid index path');
    if (stage) { unmerged.push({ path: name, stage, mode, oid }); }
    let path = checkout;
    // An index prefix can be absent or a file in the worktree. Bind the
    // obstruction itself; never descend through it or follow a symlink.
    for (const [i, part] of parts.entries()) {
      path = join(path, part);
      watchInput(path);
      if (i === parts.length - 1) {
        // Index entries precede deletions. A former gitlink can now be a
        // tracked directory, but a retained checkout still owns its work.
        if (mode !== '160000') { break; }
        const identity = directoryIdentity(path);
        if (removed && trackedDirectories.has(identity)) {
          const marker = join(path, '.git');
          watchInput(marker, 'origin marker', gitFileVersion);
          if (!lstatSync(marker, { throwIfNoEntry: false })) { break; }
        }
        const physical = gitlinkPath(checkout, name, identity);
        if (!links.has(physical)) { links.set(physical, { expected: oid, removed, identity }); }
        break;
      }
      if (!parents.has(path)) {
        const directory = directoryIdentity(path);
        parents.set(path, directory);
        if (directory && !removed) { trackedDirectories.add(directory); }
        if (directory) { watchInput(join(path, '.gitattributes')); }
      }
      if (!parents.get(path)) { break; }
    }
  }
  return { links, unmerged };
}

// An unpopulated gitlink is an empty directory, not a checkout. Never let
// Git discover the parent by walking up from a missing or redirected child.
function inspectLink(repository, path, { expected, removed }) {
  const checkout = join(repository.checkout, path);
  const entry = lstatSync(checkout, { throwIfNoEntry: false });
  requireEvidence(!entry?.isSymbolicLink(), 'redirected work');
  if (!entry?.isDirectory()) { return { path, expected, head: null, tree: null }; }
  requireEvidence(realpathSync(checkout) === checkout, 'redirected work');
  if (readdirSync(checkout).length === 0) { return null; }
  const child = inspectRepository({ checkout, cleanOnly: repository.cleanOnly });
  return removed || child.head !== expected || child.dirty ? { path, expected, ...child } : null;
}

// With rename detection off, porcelain v2 gives one NUL-framed record
// per path. Only a real worktree file or symlink has bytes to preserve.
function trackedOriginals(checkout, status) {
  const originals = [];
  for (const line of status) {
    if (line.startsWith('? ') || line.startsWith('# ')) { continue; }
    const fields = line.split(' ');
    const unmerged = fields[0] === 'u';
    requireEvidence(unmerged || fields[0] === '1', 'invalid worktree status');
    const mode = fields[unmerged ? 6 : 5];
    if (mode === '000000' || mode === '160000') { continue; }
    originals.push(capture(checkout, fields.slice(unmerged ? 10 : 8).join(' ')));
  }
  return originals;
}

function captureWork(checkout, gitlinks, { files, status, unmerged, dir }) {
  // Git's text output can contain arbitrary bytes even with --binary.
  // Keep patches outside its UTF-8 stdout adapter and the observed checkout.
  using scratch = mkdtempDisposableSync(join(tmpdir(), 'v5-diff-'));
  function diff(...args) {
    const output = join(scratch.path, 'patch');
    // An unstaged diff can rewrite the index stat cache even with optional locks disabled.
    const config = args.includes('--cached') ? [] : ['-c', 'diff.autoRefreshIndex=false'];
    git(checkout, [...config, 'diff', ...evidenceDiff, ...args, '--binary', `--output=${output}`]);
    const patch = readFileSync(output);
    return isUtf8(patch) ? patch.toString() : { bytes: patch.toString('base64') };
  }
  const repositories = new Set(gitlinks.filter(link => link.head).map(link => `${link.path}/`));
  const untracked = files.filter(path => !repositories.has(path)).map(path => capture(checkout, path));
  const tracked = trackedOriginals(checkout, status);
  // Unmerged patches can be identical across different stage contents.
  // Gitlinks reference commits in another repository, not local blobs.
  const stages = unmerged.map(entry => {
    if (entry.mode === '160000') { return entry; }
    const { stdout } = git(scratch.path, [`--git-dir=${dir}`, `--work-tree=${scratch.path}`, 'unpack-file', entry.oid]);
    return { ...entry, bytes: readFileSync(join(scratch.path, stdout.trimEnd()), 'base64') };
  });
  return { staged: diff('--cached'), unstaged: diff(), untracked, ...(tracked.length && { tracked }),
    ...(stages.length && { unmerged: stages }),
    ...(gitlinks.length && { gitlinks }) };
}

export function inspectRepository(repository) {
  const { checkout, layout = gitLayout(checkout), cleanOnly } = repository;
  const branch = watchRepository(checkout, layout);
  const { links, unmerged } = watchIndex(checkout);
  const untracked = () => records(checkout, 'ls-files', '--others', '--exclude-standard', '-z');
  function sameWork() {
    if ([...links].some(([name, link]) => gitlinkPath(checkout, name, link.identity) !== name)) { return false; }
    watchDirectories(checkout, links, sameWork);
    return isDeepStrictEqual(untracked(), files);
  }
  watchDirectories(checkout, links, sameWork);
  const gitlinks = [];
  for (const [name, link] of links) {
    const child = inspectLink(repository, name, link);
    if (child) { gitlinks.push(child); }
  }
  const [oid, ref, ...status] = records(checkout, 'status', '--porcelain=v2', '--branch', '-z', '-uall',
    '--no-renames', '--ignore-submodules=none');
  // A repository's status can hide its descendants even with
  // --ignore-submodules=none. Only their own observations can clear them.
  const changed = status.some(line => !line.startsWith('# '));
  const dirty = changed || gitlinks.length !== 0;
  const files = dirty && !cleanOnly ? untracked() : [];
  if (cleanOnly) {
    requireEvidence(!dirty, 'dirty checkout');
    // Newly cloned empty repositories are legitimate ownership targets.
    if (oid === '# branch.oid (initial)') { return { branch, head: null, tree: null }; }
  }
  const [head, tree, parents] = git(checkout, ['show', '-s', '--format=%H%n%T%n%P', 'HEAD']).stdout.split('\n');
  requireEvidence(isSha(head) && isSha(tree) && oid === `# branch.oid ${head}`
    && ref === `# branch.head ${branch || '(detached)'}`, 'checkout changed during inspection');
  return { head, tree, parents, branch,
    ...(dirty && { dirty: captureWork(checkout, gitlinks, { files, status, unmerged, dir: layout.dir }) }) };
}

export function inspectCheckout({ checkout, issue, layout }, contract, base) {
  const { head, tree, parents, branch, dirty } = inspectRepository({ checkout, layout });
  requireEvidence(isSha(base) && new RegExp(`^(?:isolated/)?issue-${issue}(?:-[a-zA-Z0-9._-]+)?$`, 'u').test(branch),
    'checkout identity');
  const changedFiles = records(checkout, 'diff', ...evidenceDiff, '--name-only', '-z', base, head, '--');
  const target = { head, tree, parents, branch, changedFiles };
  if (dirty) { return { ...target, dirty }; }
  requireEvidence(changedFiles.every(path => inScope(contract, path)), 'scope drift');
  return target;
}
