import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { executionLaneDirectory, legacyExecutionLaneDirectory } from '../../../workflow-contracts/lane-storage.mjs';
import { contractDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { validateReviewFact } from '../../review-head/scripts/contracts.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, reason) => {
  if (!ok) throw new TypeError(reason);
};
const shape = (item, keys) => item && isDeepStrictEqual(Object.keys(item).sort(), keys.split(' ').sort());

// Only append complete top-level declarations. A line-only diff also allows
// commenting out old tests, inserting returns, changing hooks or filtering suites.
function addedTitles(file, before, after) {
  const ts = createRequire(import.meta.url)('typescript');
  const parse = bytes => {
    const source = ts.createSourceFile(file, bytes.toString(), ts.ScriptTarget.Latest, true);
    check(!source.parseDiagnostics.length && Buffer.from(source.text).equals(bytes), 'invalid test source');
    return source;
  };
  const old = parse(before);
  const current = parse(after);
  const offset = old.statements.length;
  if (!old.text.endsWith('\n') || current.statements.length <= offset ||
    !old.statements.every((statement, i) => statement.end === current.statements[i].end)) return;
  const direct = node => ts.isIdentifier(node) && ['test', 'it'].includes(node.text);
  const additions = current.statements.slice(offset);
  if (!additions.every(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
    const callee = statement.expression.expression;
    return direct(callee) || (ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression) &&
      direct(callee.expression.expression) && callee.expression.name.text === 'each');
  })) return;
  const titles = additions.flatMap(statement => {
    const call = statement.expression;
    check(!call.questionDotToken && call.arguments.length === 2 && ts.isStringLiteral(call.arguments[0]) &&
      (ts.isArrowFunction(call.arguments[1]) || ts.isFunctionExpression(call.arguments[1])),
    'expected a literal test title and callback');
    const title = call.arguments[0].text;
    const each = call.expression;
    if (direct(each)) return [title];
    check(!each.questionDotToken && each.arguments.length === 1 &&
      !each.expression.questionDotToken && /^[^%]*%s[^%]*$/u.test(title),
    'expected a direct test or literal each table with one %s');
    const [arg] = each.arguments;
    const rows = ts.isAsExpression(arg) && arg.type.getText(current) === 'const' ? arg.expression : arg;
    check(ts.isArrayLiteralExpression(rows) && rows.elements.length &&
      rows.elements.every(row => ts.isStringLiteral(row) && row.text.trim()), 'expected literal string rows');
    return rows.elements.map(row => title.replace('%s', () => row.text));
  });
  check(titles.every(name => !old.text.includes(name)), 'expected new test names');
  return titles;
}

function* executionEntries(root, issue, id) {
  for (const storage of [executionLaneDirectory, legacyExecutionLaneDirectory]) {
    const directory = resolve(realpathSync(root), storage);
    if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() || realpathSync(directory) !== directory) continue;
    for (const name of id ? [`${id}.json`] : readdirSync(directory)) {
      if (!/^[\w.-]+\.json$/u.test(name)) continue;
      const path = resolve(directory, name);
      let lane;
      try {
        if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
        lane = JSON.parse(readFileSync(path));
      } catch (error) {
        if (id) throw error;
        continue; // Unrelated unreadable snapshots cannot identify this issue.
      }
      if (lane?.version === 4 && `${lane.lane_id}.json` === name && lane.issues?.[issue]?.issue === issue) {
        yield lane.issues[issue];
      }
    }
  }
}

const packageTest = /^packages\/[\w-]+\/src\/(?:[\w-]+\/)*[\w.-]+\.test\.ts$/u;

function appendedTest(root, previous, head, git) {
  const [change, file, ...rest] = git(root, 'diff', '--raw', '--no-renames', '--no-abbrev',
    '--ignore-submodules=none', '-z', previous, head).toString().split('\0');
  if (rest.length !== 1 || !/^:100644 100644 [a-f0-9]{40} [a-f0-9]{40} M$/u.test(change) ||
    !packageTest.test(file)) return;
  const before = git(root, 'cat-file', 'blob', `${previous}:${file}`);
  const after = git(root, 'cat-file', 'blob', `${head}:${file}`);
  if (!after.subarray(0, before.length).equals(before)) return;
  const titles = addedTitles(file, before, after);
  if (titles) return { file, titles };
}

// The submitted mode, previous head and proof keys cannot select the obligation.
export function requiresVerificationOnly(root, issue, obs, git) {
  if (!obs.preflight?.predicted_files?.some(file => packageTest.test(file))) return false;
  const parent = git(root, 'show', '-s', '--format=%P', obs.headSha).toString().trim();
  if (!/^[a-f0-9]{40}$/u.test(parent)) return false;
  for (const { facts } of executionEntries(root, issue)) {
    const fact = facts?.review;
    if (fact?.head === parent && fact.value?.verdict === 'block' &&
      isDeepStrictEqual(facts.preflight?.value, obs.preflight) && Array.isArray(fact.value.blockers) &&
      fact.value.blockers.length && fact.value.blockers.every(row => row?.reviewer === 'verification' && row.status === 'unresolved' &&
        row.fix_back_eligible === true)) return Boolean(appendedTest(root, parent, obs.headSha, git));
  }
  return false;
}

export function verificationOnlyPlan(input, obs, request, git) {
  const root = realpathSync(input.root);
  const path = process.env.FLUO_VERIFICATION_AUTHORITY;
  check(shape(request, 'authority_sha256') && path?.startsWith(`${root}/.omo/`) && realpathSync(path) === path,
    'missing independent lead authority');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.nlink === 1 && stat.uid === process.geteuid() && !(stat.mode & 0o077) &&
    stat.size <= 65536, 'unsafe lead authority');
  const bytes = readFileSync(path);
  check(hash(bytes) === request.authority_sha256, 'changed authority');
  const authority = JSON.parse(bytes);
  const { file, selections, lane_id: id } = authority;
  const { previous_head_sha: previous, head_sha: head } = input.implementation;
  check(shape(authority, 'version decision lane_id issue implementation file patch_sha256 review_sha256 selections') &&
    authority.version === 1 && authority.decision === 'working-product-missing-tests' &&
    typeof id === 'string' && /^[\w.-]+$/u.test(id) && id === obs.laneId && authority.issue === input.issue &&
    isDeepStrictEqual(authority.implementation, input.implementation) && input.implementation.mode === 'fix-back' &&
    !obs.reviewRetention && ['verification', 'code'].every(axis => input.policy.active_axes.includes(axis)),
  'unexpected assignment or policy');
  const [entry] = executionEntries(root, input.issue, id);
  const fact = entry?.facts?.review;
  check(fact && entry.issue === input.issue && entry.branch === obs.branch &&
    isDeepStrictEqual(entry.facts.preflight.value, input.contract) && isDeepStrictEqual(fact, obs.facts?.review) &&
    fact.head === previous && Number.isFinite(Date.parse(fact.accepted_at)) &&
    contractDigest(fact) === authority.review_sha256 && !fact.value.retention &&
    validateReviewFact(fact.value, previous, input.policy).verdict === 'block' &&
    fact.value.reviews.every(row => row.agent === `fluo-${row.reviewer}-reviewer` &&
      row.verdict_signal === (row.reviewer === 'verification' ? 'BLOCK' : 'PASS')),
  'expected the stored verification BLOCK');
  const blockers = fact.value.blockers;
  check(Array.isArray(selections) && selections.length && blockers.every(blocker =>
    blocker.reviewer === 'verification' && blocker.status === 'unresolved' && blocker.fix_back_eligible === true &&
    selections.some(item => item.signature === blocker.signature)) &&
    new Set(blockers.map(item => item.signature)).size === blockers.length &&
    new Set(selections.map(item => item.test)).size === selections.length &&
    new Set(selections.map(item => item.checkout)).size === selections.length &&
    selections.every(item => shape(item, 'signature test checkout') &&
      blockers.some(blocker => blocker.signature === item.signature) &&
      typeof item.test === 'string' && item.test.trim() && !/[\0\r\n]/u.test(item.test) &&
      item.checkout.startsWith(`${root}/.worktrees/`) && realpathSync(item.checkout) === item.checkout &&
      item.checkout !== realpathSync(input.checkout) && item.checkout !== obs.worktree),
  'require distinct cases and checkouts covering every unresolved finding');
  const checks = input.contract.validation_requirements?.filter(item => item.kind === 'local');
  check(checks?.length && checks.every(item => input.required_checks.includes(item.command)), 'missing local checks');
  const read = (...args) => git(root, ...args);
  const delta = appendedTest(root, previous, head, git);
  check(read('show', '-s', '--format=%P', head).toString().trim() === previous &&
    read('rev-parse', '--verify', `refs/heads/${entry.branch}`).toString().trim() === head &&
    delta && delta.file === file && input.changed_paths.includes(file) && input.contract.predicted_files.includes(file),
  'expected one approved regular package test file on the reviewed parent');
  const patch = read('diff', '--binary', '--full-index', '--no-renames', '--no-ext-diff', '--no-textconv', previous, head);
  check(hash(patch) === authority.patch_sha256, 'unapproved test delta');
  check(isDeepStrictEqual(delta.titles, selections.map(item => item.test)), 'expected every selection in order');
  return { authority, blockers };
}
