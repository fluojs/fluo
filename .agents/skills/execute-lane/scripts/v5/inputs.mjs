import { AsyncLocalStorage } from 'node:async_hooks';
import { lstatSync, statSync } from 'node:fs';

// Scope the read set to one synchronous preparation, including nested reads
// of receipts and streams. Never inherit observations from a previous grant.
const inputs = new AsyncLocalStorage();

export class UnverifiedInput extends TypeError {}

const options = { bigint: true, throwIfNoEntry: false };

function stamp(stat) {
  return stat && `${stat.dev}:${stat.ino}:${stat.mode}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}`;
}

function workEntry(path) {
  try { return lstatSync(path, options); }
  catch (error) {
    // A file now occupies an observed parent. Its former children are
    // absent, not unchanged: a previously present input must still fail.
    if (error.code !== 'ENOTDIR') { throw error; }
    return undefined;
  }
}

const version = path => stamp(lstatSync(path, options));
const workVersion = path => stamp(workEntry(path));

// Parents are enrolled before descendants. Stop at a redirect before
// sampling any former child through the new link.
function directoryVersion(path) {
  const file = workEntry(path);
  if (file?.isSymbolicLink()) { throw new UnverifiedInput('v5 attempt: redirected work'); }
  return stamp(file);
}

// Git follows configuration and exclusion file links, unlike worktree
// entries. Neither a path nor its contents belong in an admission error.
export function gitFileVersion(path) {
  try {
    const file = lstatSync(path, options);
    // A directory identifies a repository, not the contents of every
    // unrelated lockfile or reflog Git may create inside it.
    if (file?.isDirectory()) { return `${file.dev}:${file.ino}:${file.mode}`; }
    return file?.isSymbolicLink() ? `${stamp(file)}:${stamp(statSync(path, options))}` : stamp(file);
  } catch (error) {
    if (!error.code) { throw error; }
    throw new UnverifiedInput('v5 attempt: Git input unavailable');
  }
}

export function watchInput(path, kind = 'checkout', read = kind === 'checkout' ? workVersion : version) {
  const seen = inputs.getStore();
  if (seen && !seen.has(path)) { seen.set(path, { kind, read, stamp: read(path) }); }
  return seen?.get(path);
}

export function watchDirectory(path, classify) {
  const entry = watchInput(path, 'checkout', directoryVersion);
  if (!entry) { return; }
  entry.read = directoryVersion;
  entry.classify = classify;
}

// The issue lock serializes participating writers through the final effect.
// This detects external changes across slow reads, not a filesystem lock
// against arbitrary writers racing the last stat or the notification itself.
export function inspectInputs(prepare, current) {
  const parent = inputs.getStore();
  const seen = new Map();
  const result = inputs.run(seen, prepare);
  function confirm(allowClassification = true) {
    const changed = new Set();
    for (const [path, entry] of seen) {
      const now = entry.read(path);
      if (now === entry.stamp) { continue; }
      if (!allowClassification || !entry.classify) {
        throw new UnverifiedInput(`v5 attempt: ${entry.kind} changed during inspection`);
      }
      entry.stamp = now;
      changed.add(entry.classify);
    }
    // Classify once per repository, enrolling newly reachable directories
    // before Git samples them. No retry if a later read sees another change.
    if (changed.size) {
      for (const classify of changed) {
        if (!inputs.run(seen, classify)) { throw new UnverifiedInput('v5 attempt: checkout changed during inspection'); }
      }
      if (current && !current()) { throw new UnverifiedInput('v5 attempt: authority changed during inspection'); }
      confirm(false);
    }
  }
  confirm();
  // A short ownership fence may also be part of a longer handoff. Keep
  // its first observations through current(), without moving the full read
  // set (including hashes and directory walks) into the SQLite writer.
  if (parent) {
    for (const [path, entry] of seen) {
      if (!parent.has(path)) { parent.set(path, entry); }
    }
  }
  return { result, confirm };
}
