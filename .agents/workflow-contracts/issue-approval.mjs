import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Only the trusted lead records an explicit owner decision. Both registration
// and execution use the same evidence, never an approval from the issue body.
export function checkRegistration(root, repository, issue, original, digest) {
  if (!original || original === digest) { return; }
  const path = resolve(root, `.omo/approvals/issue-${issue}-${digest}.json`);
  if (lstatSync(path, { throwIfNoEntry: false })?.isFile() && realpathSync(path) === path) {
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    const id = receipt?.approval_id;
    if (typeof id === 'string' && id.trim() && isDeepStrictEqual(receipt, {
      repository, issue, original, digest, approved: true, approval_id: id,
    })) { return; }
  }
  throw new TypeError('issue registration mismatch');
}
