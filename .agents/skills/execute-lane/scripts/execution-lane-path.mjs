import { lstatSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  executionLaneDirectory,
  legacyExecutionLaneDirectory,
} from '../../../workflow-contracts/lane-storage.mjs';

const ensureDirectory = (path) => {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry === undefined) {
    mkdirSync(path, { recursive: true });
  } else if (!entry.isDirectory()) {
    throw new TypeError(`Lane state directory must be a real directory: ${path}`);
  }
};

export const initialLanePath = (root, laneId, sourcePath) => {
  const filename = `${laneId}.json`;
  const currentDirectory = resolve(root, executionLaneDirectory);
  const current = resolve(currentDirectory, filename);
  const legacyDirectory = resolve(root, legacyExecutionLaneDirectory);
  const legacy = resolve(legacyDirectory, filename);
  ensureDirectory(resolve(root, '.omo'));
  if (lstatSync(legacy, { throwIfNoEntry: false })) {
    throw new TypeError(`Lane already exists; resume with --lane ${legacy}`);
  }
  // A validated old planning ledger can occupy the new execution filename.
  if (sourcePath !== null && resolve(root, sourcePath) === current) {
    ensureDirectory(legacyDirectory);
    return legacy;
  }
  ensureDirectory(currentDirectory);
  return current;
};
