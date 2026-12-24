import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readParts } from './review-native-delivery.mjs';
import { pinPageGrant, shortPageName } from './review-binding.mjs';
import { readPreparationArtifact, readReviewTransfer } from './workflow-preparation.mjs';

const check = (condition, reason) => {
  if (!condition) throw new Error(reason);
};

function canonical(path) {
  check(realpathSync(path) === path, 'redirected review path');
  return path;
}

function privateDirectory(path) {
  try { mkdirSync(path, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(canonical(path));
  check(stat.isDirectory() && stat.uid === process.geteuid() && !(stat.mode & 0o077), 'unsafe review directory');
  return path;
}

export function prepareReviewFiles(grant, short) {
  check(/^[a-f0-9]{64}$/u.test(grant), 'expected one review grant');
  const state = canonical(resolve('.omo'));
  const path = canonical(resolve(state, 'review-read-grants', grant));
  const bytes = readFileSync(path);
  check(createHash('sha256').update(bytes).digest('hex') === grant, 'changed review grant');
  const { status, kind, artifact_root, transfer } = JSON.parse(bytes);
  check(status === 'prepared' && kind === 'review-transfer' &&
    canonical(artifact_root).startsWith(state + sep), 'untrusted review transfer');
  const read = reference => {
    canonical(resolve(artifact_root, reference.path));
    return readPreparationArtifact(artifact_root, reference, 'review file').toString('utf8');
  };
  const manifest = JSON.parse(read(transfer.manifest));
  for (const { reference } of manifest.units) canonical(resolve(artifact_root, reference.path));
  readReviewTransfer(artifact_root, transfer);
  const parent = privateDirectory(resolve(state, 'review-read-pages'));
  const directory = privateDirectory(resolve(parent, short ? shortPageName(grant) : grant));
  if (short) pinPageGrant(directory, grant);
  // A retained grant may already have raw display files from an older lead.
  const first = resolve(directory, '0.txt');
  const existing = lstatSync(first, { throwIfNoEntry: false });
  const framed = short && (!existing || (existing.isFile() && existing.nlink === 1 &&
    readFileSync(canonical(first), 'utf8').startsWith('[manifest part ')));
  let count = 0;
  const ends = [];
  for (const reference of [transfer.manifest, ...manifest.units.map(unit => unit.reference)]) {
    const text = read(reference);
    check(!/[\r\n]/u.test(text), 'expected compact review JSON');
    for (const part of readParts(text, framed ? ends.length : undefined)) {
      const file = resolve(directory, `${count++}.txt`);
      try { writeFileSync(file, part, { flag: 'wx', mode: 0o400 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      const stat = lstatSync(canonical(file));
      check(stat.isFile() && stat.nlink === 1 && stat.uid === process.geteuid() &&
        !(stat.mode & 0o377) && readFileSync(file).equals(Buffer.from(part)), 'unsafe or changed review file');
    }
    ends.push(count - 1);
  }
  check(readFileSync(canonical(path)).equals(bytes), 'revoked review grant');
  return { directory, count, ends, ...(framed ? { format: 'framed-v1' } : {}) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const short = process.argv.length === 4 && process.argv[3] === '--short-paths';
    check(process.argv.length === 3 || short, 'expected one review grant');
    process.stdout.write(`${JSON.stringify(prepareReviewFiles(process.argv[2], short))}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ kind: 'input-preparation', fix_back_eligible: false, reason: error.message })}\n`);
    process.exitCode = 1;
  }
}
