#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { observeState } from './observe-state.mjs';
import { nodeFailureLocations } from './node-failure-locations.mjs';
import { createRequire } from 'node:module';
import { basename, delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import { publicWorkspacePackageNames } from '../../../../tooling/release/release-intents.mjs';
import { verifyChangesetReleaseLane } from '../../../../tooling/release/verify-changeset-release-lane.mjs';
import { contractDigest, createPreflight, evaluatePreflight, validatePreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { assertIssueImplementIdentity, assertIssueImplementInput, assertIssueImplementResult } from '../../issue-implement/scripts/contracts.mjs';
import { dispatchFor, DispatchPreparationError, readRegisteredAgents, reviewerTargets, validateDispatchTarget } from './dispatch-targets.mjs';
import { observeReviewRetention } from './lane-v4-cli.mjs';
import { assertReview, retentionFreshAxes, validateReviewFact } from '../../review-head/scripts/contracts.mjs';
import { reportPath, reporterHash, reporterPath, validateVitestProof, vitestBodyPreload, vitestBodyRunner,
  vitestBodyRunnerHash } from './fix-back-vitest-reporter.mjs';
import { biomeRunner, captureBiomeDiagnostic } from './fix-back-biome.mjs';
import { authenticateMigrationFixBack } from './fix-back-migration-receipt.mjs';
import { sensitivityAuthority, sensitivityPlan } from './test-sensitivity.mjs';
import { runSensitivityMatrix } from './test-sensitivity-runner.mjs';
import { requiresVerificationOnly, verificationOnlyPlan } from './verification-only.mjs';
import { native, nativePages } from './review-native-delivery.mjs';
import { matchesCheckpoint, verifyAdoption } from './lane-checkpoint.mjs';
import { executionPrefix } from './lane-environment.mjs';
import { sameTerminalTask } from './independent-attempt.mjs';
import { historicalProducer, nativeFinalAnswer, reservedArchive, sealedFailureSource, sealedLossSource,
  settledLossSession, unstartedArchive, verifyUnreleasedWait } from './managed-execution.mjs';
import { selectFocusedCompanions, selectNodeImpact } from './focused-companions.mjs';
import { bindManaged, completedNativeResults, interruptedFixBack, launchManaged, managedBinding, managedMarker, managedRoots, reconcileManaged,
  pendingManagedDispatch, requireManagedDispatch, superviseRecovery, verifyManagedReturn } from './managed-execution.mjs';

export class WorkflowPreparationError extends TypeError {
  constructor(reason) {
    super(`workflow-preparation: ${reason}`);
    this.name = 'WorkflowPreparationError';
    this.kind = 'input-preparation';
    this.fix_back_eligible = false;
  }
}
const requireInput = (condition, reason) => {
  if (!condition) throw new WorkflowPreparationError(reason);
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (root, ...args) => {
  try { return execFileSync('git', args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) { throw new WorkflowPreparationError(`git ${args.join(' ')}: ${error.stderr?.toString() ?? error.message}`); }
};
const text = (root, ...args) => git(root, ...args).toString().trim();
const exact = (value, keys, name) => requireInput(value && typeof value === 'object'
  && !Array.isArray(value) && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort()), `${name}: non-canonical keys`);
const pathSafe = (path) => typeof path === 'string' && path.length > 0 && !isAbsolute(path)
  && !path.includes('\\') && !/[\x00-\x1f]/u.test(path)
  && path.split('/').every((part) => part && part !== '.' && part !== '..');
const list = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim())
  && new Set(value).size === value.length;
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const commit = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
const registeredDispatch = (root, dispatch) => {
  validateDispatchTarget(dispatch, readRegisteredAgents(root));
  return dispatch;
};

export const sourceFootprintCategories = Object.freeze([
  'direct_callers', 'reflective_integration', 'governance',
  'en_ko_owners', 'context', 'generated_consumers', 'existing_tests',
]);

/** Existing sidecars retain their exact digest when caller_searches is absent. */
export function prepareSourceFootprint(root, input) {
  exact(input, ['version', 'issue', 'issue_sha256', 'base_sha', 'categories',
    ...(Object.hasOwn(input ?? {}, 'caller_searches') ? ['caller_searches'] : [])], 'source footprint');
  requireInput(input.version === 1 && Number.isSafeInteger(input.issue) && input.issue > 0
    && digest(input.issue_sha256) && commit(input.base_sha), 'source footprint: invalid issue/base binding');
  requireInput(text(root, 'rev-parse', `${input.base_sha}^{commit}`) === input.base_sha,
    'source footprint: pinned base is not a commit');
  exact(input.categories, sourceFootprintCategories, 'source footprint categories');
  for (const name of sourceFootprintCategories) {
    const category = input.categories[name];
    exact(category, ['affected', 'reason', 'sources', 'searches'], `source footprint ${name}`);
    requireInput(typeof category.affected === 'boolean' && typeof category.reason === 'string'
      && category.reason.trim() && list(category.searches) && category.searches.length > 0
      && Array.isArray(category.sources) && (!category.affected || category.sources.length > 0),
    `source footprint ${name}: missing impact, selection rationale or investigation`);
    const paths = new Set();
    for (const source of category.sources) {
      exact(source, ['path', 'sha256'], `source footprint ${name} source`);
      requireInput(pathSafe(source.path) && digest(source.sha256) && !paths.has(source.path),
        `source footprint ${name}: invalid/duplicate source`);
      paths.add(source.path);
      requireInput(sha256(git(root, 'show', `${input.base_sha}:${source.path}`)) === source.sha256,
        `source footprint ${name}: source digest mismatch ${source.path}`);
    }
  }
  if (Object.hasOwn(input, 'caller_searches')) {
    requireInput(Array.isArray(input.caller_searches) && input.caller_searches.length > 0,
      'caller_searches: complete symbol searches required');
    const symbols = new Set();
    for (const search of input.caller_searches) {
      exact(search, ['symbol', 'command', 'matches'], 'caller search');
      requireInput(typeof search.symbol === 'string' && search.symbol.trim()
        && !/[\x00-\x1f]/u.test(search.symbol) && !symbols.has(search.symbol), 'caller search: invalid/duplicate symbol');
      symbols.add(search.symbol);
      const quoted = /^[a-zA-Z0-9_.-]+$/u.test(search.symbol) ? search.symbol
        : `'${search.symbol.replaceAll("'", "'\\''")}'`;
      requireInput(search.command === `git grep -n -w -F -e ${quoted} ${input.base_sha} --`,
        'caller search: command must search the complete pinned repository');
      requireInput(Array.isArray(search.matches), 'caller search: matches must be complete');
      for (const match of search.matches) {
        exact(match, ['path', 'line', 'text'], 'caller match');
        requireInput(pathSafe(match.path) && Number.isSafeInteger(match.line) && match.line > 0
          && typeof match.text === 'string', 'caller search: invalid match');
      }
      let output;
      try {
        output = execFileSync('git', ['grep', '-n', '-z', '-w', '-F', '-e', search.symbol, input.base_sha, '--'],
          { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        requireInput(error.status === 1 && error.signal === null && !error.stdout?.length
          && !error.stderr?.length, `caller search: incomplete search for ${search.symbol}: ${error.message}`);
        output = '';
      }
      // NUL delimiters preserve Git paths independently of quoting and colons.
      const matches = [];
      const record = /([^\0]+)\0([1-9][0-9]*)\0([^\n]*)\n/guy;
      let offset = 0;
      while (offset < output.length) {
        const match = record.exec(output);
        requireInput(match !== null && match[1].startsWith(`${input.base_sha}:`),
          'caller search: incomplete Git output');
        matches.push({ path: match[1].slice(input.base_sha.length + 1), line: Number(match[2]), text: match[3] });
        offset = record.lastIndex;
      }
      requireInput(isDeepStrictEqual(matches, search.matches), `caller search: incomplete or altered matches for ${search.symbol}`);
    }
  }
  return { ...input, sha256: contractDigest(input) };
}

function authenticatedFootprint(root, value) {
  const keys = ['version', 'issue', 'issue_sha256', 'base_sha', 'categories', 'sha256'];
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'caller_searches')) keys.push('caller_searches');
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !isDeepStrictEqual(Object.keys(value).sort(), keys.sort())) {
    const error = new WorkflowPreparationError('invalid source footprint: supply the raw footprint object from prepared.footprint, not the preparation wrapper');
    error.code = 'invalid-source-footprint';
    throw error;
  }
  const { sha256: expected, ...input } = value;
  const footprint = prepareSourceFootprint(root, input);
  requireInput(footprint.sha256 === expected, 'review preparation: stale source footprint binding');
  return footprint;
}

function finalizePreflight(input) {
  exact(input, ['version', 'stage', 'root', 'footprint', 'contract_input'], 'preflight finalization');
  requireInput(input.version === 1 && input.stage === 'finalize-preflight'
    && typeof input.root === 'string' && isAbsolute(input.root), 'preflight finalization: invalid stage/root');
  const footprint = authenticatedFootprint(input.root, input.footprint);
  requireInput(Object.hasOwn(footprint, 'caller_searches'), 'preflight finalization: caller_searches required');
  const contractInput = input.contract_input;
  requireInput(contractInput && typeof contractInput === 'object' && !Array.isArray(contractInput)
    && ['sha256', 'dispatch', 'agent'].every((key) => !Object.hasOwn(contractInput, key))
    && Object.hasOwn(contractInput, 'validation_requirements'), 'preflight finalization: digest-free contract_input and complete validation_requirements required');
  requireInput(contractInput.issue === footprint.issue && contractInput.issue_sha256 === footprint.issue_sha256
    && contractInput.base_sha === footprint.base_sha, 'preflight finalization: issue/base binding mismatch');
  const contract = createPreflight(contractInput);
  validatePreflight(contract);
  return { status: 'prepared', kind: 'preflight-contract', contract };
}

// Classify literal shell words without evaluating assignments or substitutions.
function changesPath(source, simpleCommand = false) {
  let context = 'command';
  const words = /(?:'[^']*'|"(?:\\.|[^"\\])*"|\\[\s\S]|[^\s;&|(){}'"\\])+|[;&|(){}\n]/gu;
  for (const [raw] of source.matchAll(words)) {
    if (/^[;&|(){}\n]$/u.test(raw)) {
      if (simpleCommand) return true;
      context = 'command';
      continue;
    }
    const word = raw.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\([\s\S])/gu,
      (_match, single, double, escaped) => single ?? (double === undefined
        ? escaped : double.replace(/\\([$`"\\\n])/gu, '$1')));
    if (/^PATH(?:\+)?=/u.test(word)
      && (context !== 'arguments' || /^PATH(?:\+)?=/u.test(raw))) return true;
    if (context === 'environment') {
      if (['--ignore-environment', '-', '--unset=PATH'].includes(word)) return true;
      if (word === '--unset') {
        context = 'environment-unset';
        continue;
      }
      if (word.startsWith('--') && !word.startsWith('--unset=')) return true;
      if (/^-[^-]/u.test(word)) {
        for (let offset = 1; offset < word.length; offset += 1) {
          const option = word[offset];
          if (option === 'i') return true;
          if (option === 'u') {
            const target = word.slice(offset + 1);
            if (target === 'PATH') return true;
            if (!target) context = 'environment-unset';
            break;
          }
          if (option !== 'v' && option !== '0') return true;
        }
        continue;
      }
    }
    switch (context) {
      case 'arguments':
      case 'assignment':
        break;
      case 'unset':
        if (word === 'PATH') return true;
        break;
      case 'environment-unset':
        if (word === 'PATH') return true;
        context = 'environment';
        break;
      case 'shell':
        if (changesPath(word)) return true;
        break;
      case 'environment':
      case 'command':
        if (/^-|^[a-zA-Z_][a-zA-Z0-9_]*=/u.test(word)) break;
        switch (basename(word)) {
          case 'command': case 'builtin': case 'exec': case 'nohup':
            context = 'command'; break;
          case 'env':
            context = 'environment'; break;
          case 'export': case 'readonly': case 'declare': case 'typeset': case 'local':
            context = 'assignment'; break;
          case 'unset':
            context = 'unset'; break;
          case 'sh': case 'bash': case 'dash': case 'zsh': case 'ksh': case 'eval':
            context = 'shell'; break;
          default:
            context = 'arguments';
        }
        break;
    }
  }
  return false;
}

// Read only the supported leading PATH assignment, never evaluate shell code.
function commandPath(command, exactRemainder, inherited = process.env.PATH ?? '') {
  return parseCommandPath(command, exactRemainder, inherited).directories;
}

function parseCommandPath(command, exactRemainder, inherited = process.env.PATH ?? '') {
  const assignment = /^\s*(export[ \t]+)?PATH=/u.exec(command);
  const unsupported = () => {
    throw new WorkflowPreparationError(`implement preparation: unsupported command PATH: ${command}`);
  };
  if (!assignment) {
    if (changesPath(command)) unsupported();
    return { directories: null, payload: command.trim() };
  }
  let value = '';
  let quote = null;
  let offset = assignment[0].length;
  for (; offset < command.length; offset += 1) {
    const character = command[offset];
    if (quote === "'") {
      if (character === "'") quote = null;
      else value += character;
      continue;
    }
    if (character === quote) {
      quote = null;
      continue;
    }
    if (!quote && (character === "'" || character === '"')) {
      quote = character;
      continue;
    }
    if (!quote && /[\s;]/u.test(character)) break;
    if (character === '$') {
      const expansion = /^(?:\$PATH(?![a-zA-Z0-9_])|\$\{PATH\})/u.exec(command.slice(offset));
      if (!expansion) unsupported();
      value += inherited;
      offset += expansion[0].length - 1;
      continue;
    }
    if (character === '`' || character === '\\' || /[\x00-\x1f]/u.test(character)
      || (!quote && !/[a-zA-Z0-9_/:.,+@%=-]/u.test(character))) unsupported();
    value += character;
  }
  if (quote !== null) unsupported();
  const remainder = command.slice(offset);
  const next = assignment[1] ? /^[ \t]*;[ \t]*(\S[\s\S]*)$/u.exec(remainder)
    : /^[ \t]+([^;&|][\s\S]*)$/u.exec(remainder);
  if (!next || (exactRemainder !== undefined && next[1] !== exactRemainder)
    || changesPath(next[1], !assignment[1])) unsupported();
  return { directories: value.split(delimiter), payload: next[1].trim() };
}

function stagedRecoverySnapshot(worktree) {
  const paths = (...args) => git(worktree, ...args).toString().split('\0').filter(Boolean);
  const files = paths('diff', '--cached', '--name-only', '--no-renames', '-z');
  requireInput(files.length > 0 && paths('diff', '--name-only', '-z').length === 0
    && paths('ls-files', '--others', '--exclude-standard', '-z').length === 0,
  'recovery: expected staged-only changes');
  const patch = git(worktree, 'diff', '--cached', '--binary', '--full-index', '--no-renames');
  return { tree_sha: text(worktree, 'write-tree'), files,
    patch: patch.toString('utf8'), patch_sha256: sha256(patch), patch_bytes: patch.length };
}

function needsReleaseNpm(requirement) {
  return requirement.kind === 'local' && /\bpnpm\s+(?:run\s+)?verify:release-readiness(?=\s|$|[;&|])/u.test(requirement.command);
}

function requiredTools(requirement) {
  const { tools } = requirement.prerequisites;
  if (!needsReleaseNpm(requirement) || tools.some(tool => tool.name === 'npm')) return tools;
  return [...tools, { name: 'npm', path_dirs: [] }];
}

function executableOnPath(worktree, directories, name) {
  return directories.map(directory => {
    const base = isAbsolute(directory) ? directory : `${worktree}${sep}${directory}`;
    return `${base}${base.endsWith(sep) ? '' : sep}${name}`;
  }).find(candidate => {
    try { accessSync(candidate, constants.X_OK); return statSync(candidate).isFile(); }
    catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) return false;
      throw error;
    }
  });
}

export function checkReleaseHosts(root, worktree, contract) {
  const checks = contract.validation_requirements?.filter(needsReleaseNpm);
  if (!checks?.length) return;
  // The managed supervisor inherits the lead PATH; Darwin workers enter dev exec separately.
  const hosts = process.platform === 'darwin' ? [['worker', worktree], ['lead', root]] : [['managed worker', root]];
  for (const [host, cwd] of hosts) {
    const [dev, ...prefix] = executionPrefix(cwd, contract);
    const result = spawnSync(dev, [...prefix, process.execPath, '-p',
      'JSON.stringify({cwd:process.cwd(),path:process.env.PATH})'], { cwd, encoding: 'utf8', timeout: 10000 });
    const unavailable = `dev-env: cannot observe ${host} PATH; check dev exec --root ${cwd} --task release`;
    requireInput(result.status === 0 && !result.error, unavailable);
    let observed;
    try { observed = JSON.parse(result.stdout); }
    catch { throw new WorkflowPreparationError(unavailable); }
    requireInput(observed?.cwd === realpathSync(cwd) && typeof observed.path === 'string', unavailable);
    for (const { command } of checks) {
      const directories = commandPath(command, undefined, observed.path) ?? observed.path.split(delimiter);
      requireInput(executableOnPath(worktree, directories, 'npm'),
        `dev-env: ${host} missing npm on effective PATH for ${command}; check dev exec --root ${cwd} --task release and the command PATH`);
    }
  }
}

function generatedByPriorCheck(payloads, artifact) {
  if (artifact.kind === 'directory' ? artifact.path === 'packages/prisma/dist'
    : /^packages\/prisma\/dist\/index\.(?:js|d\.ts)$/u.test(artifact.path)) {
    return payloads.some(command =>
      /^pnpm (?:(?:--dir packages\/prisma|--filter (['"]?)@fluojs\/prisma(?:\.\.\.)?\1) )?(?:run )?build$/u.test(command));
  }
  return artifact.kind === 'file' &&
    /^examples\/react-vite-ssr\/(?:src|tests\/typegen-fixture)\/generated\/react-pages\.ts$/u.test(artifact.path) &&
    payloads.some(command => /^pnpm (?:run )?(?:prepare:react-typegen|typecheck)$/u.test(command));
}

function artifactStatus(worktree, artifact, prior = []) {
  const target = resolve(worktree, artifact.path);
  try {
    const path = realpathSync(target);
    const stat = statSync(path);
    return { available: path.startsWith(`${worktree}${sep}`) &&
      (artifact.kind === 'file' ? stat.isFile() : stat.isDirectory()) };
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    if (error.code !== 'ENOENT' || !generatedByPriorCheck(prior, artifact)) return { available: false };
    // A dangling link or escaping ancestor is not a missing build output.
    let parent = target;
    while (parent !== worktree && !lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
    const deferred = parent === worktree || (lstatSync(parent).isDirectory() && realpathSync(parent) === parent);
    return { available: false, deferred };
  }
}

function prepareImplement(input, stagedRecovery, adoption) {
  exact(input, ['version', 'stage', 'root', 'accepted_contract_path', 'contract', 'input'], 'implement preparation');
  requireInput(input.version === 1 && input.stage === 'implement'
    && typeof input.root === 'string' && isAbsolute(input.root)
    && typeof input.accepted_contract_path === 'string' && isAbsolute(input.accepted_contract_path),
  'implement preparation: invalid stage/root/accepted contract path');
  assertIssueImplementInput(input.input);
  validatePreflight(input.contract);
  const accepted = JSON.parse(readFileSync(input.accepted_contract_path, 'utf8'));
  requireInput(isDeepStrictEqual(accepted, input.contract), 'implement preparation: stale accepted contract');
  const assignment = input.input;
  requireInput(accepted.issue === assignment.issue_number && accepted.sha256 === assignment.preflight_sha256,
    'implement preparation: issue/preflight binding mismatch');
  const root = realpathSync(input.root);
  const worktree = realpathSync(resolve(root, assignment.worktree));
  requireInput(relative(root, worktree) === assignment.worktree, 'implement preparation: wrong worktree realpath');
  requireInput(realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
    === realpathSync(resolve(worktree, text(worktree, 'rev-parse', '--git-common-dir'))),
  'implement preparation: wrong repository checkout');
  const candidate = adoption && verifyAdoption(root, assignment, accepted, adoption);
  assertIssueImplementIdentity(candidate ? { ...assignment, starting_head_sha: candidate.head } : assignment, {
    branch: assignment.branch, worktree: relative(root, worktree),
    checked_out_branch: text(worktree, 'branch', '--show-current'),
    head_sha: text(worktree, 'rev-parse', 'HEAD'), pr: assignment.existing_pr,
  });
  if (stagedRecovery) requireInput(isDeepStrictEqual(stagedRecoverySnapshot(worktree), stagedRecovery),
    'recovery: staged implementation changed before preparation');
  else if (!candidate) requireInput(text(worktree, 'status', '--porcelain=v1') === '', 'implement preparation: dirty checkout');
  const prerequisites = { status: Object.hasOwn(accepted, 'validation_requirements') ? 'checked' : 'undeclared',
    local: [], ci_only: [] };
  const missing = [];
  const prior = [];
  for (const requirement of accepted.validation_requirements ?? []) {
    if (requirement.kind === 'ci-only') {
      prerequisites.ci_only.push(requirement);
      continue;
    }
    const { directories: commandDirectories, payload } = parseCommandPath(requirement.command);
    const tools = requiredTools(requirement).map((tool) => {
      const declared = tool.name === 'npm' && needsReleaseNpm(requirement) ? [] : tool.path_dirs;
      const directories = commandDirectories ?? [...declared, ...(process.env.PATH?.split(delimiter) ?? [])];
      const path = executableOnPath(worktree, directories, tool.name);
      if (!path) missing.push({ command: requirement.command, tool: tool.name });
      return { ...tool, path };
    });
    const artifacts = requirement.prerequisites.artifacts.map((artifact) => {
      const status = artifactStatus(worktree, artifact, prior);
      if (!status.available && !status.deferred) missing.push({ command: requirement.command, artifact });
      return { ...artifact, ...status };
    });
    if (candidate) prior.push(payload);
    prerequisites.local.push({ validation: requirement.validation, command: requirement.command, tools, artifacts });
  }
  requireInput(missing.length === 0, `implement preparation: missing prerequisites ${JSON.stringify(missing)}`);
  const target = dispatchFor(assignment.mode);
  const agents = readRegisteredAgents(root);
  validateDispatchTarget(target, agents);
  const route = agents[target.subagent_type];
  const models = route.models?.map(item => item.model).filter(name => typeof name === 'string' && name.trim());
  requireInput(models?.length && ['read', 'bash', 'apply_patch'].every(tool => route.tools?.[tool] === true),
    'implement preparation: missing implementer models or tools');
  if (process.env.FLUO_AVAILABLE_MODELS !== undefined) {
    const available = JSON.parse(process.env.FLUO_AVAILABLE_MODELS);
    requireInput(Array.isArray(available) && models.some(model => available.includes(model)),
      'implement preparation: no available implementer model');
  }
  if (prerequisites.local.some(check => check.tools.some(tool => tool.name === 'docker'))) {
    const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
      cwd: worktree, encoding: 'utf8', timeout: 5_000,
      env: { ...process.env, PATH: [...prerequisites.local.flatMap(check => check.tools
        .filter(tool => tool.name === 'docker').map(tool => dirname(tool.path))), process.env.PATH].join(delimiter) },
    });
    requireInput(result.status === 0 && result.stdout?.trim(), 'implement preparation: Docker server unavailable');
  }
  return { status: 'prepared', kind: 'implement-input',
    dispatch: target, input: assignment, contract: accepted, prerequisites };
}

export function verificationOrder(contract, paths, decision = {}) {
  validatePreflight(contract);
  requireInput(Array.isArray(paths) && paths.every(pathSafe), 'invalid verification paths');
  const focused = [];
  const concurrent = [];
  const remote = [];
  for (const check of contract.validation_requirements ?? []) {
    if (check.kind === 'ci-only') remote.push(check);
    else if (/(?:^|\s)pnpm\s+test:node(?:\s|$)/u.test(check.command)) concurrent.push(check);
    else focused.push(check);
  }
  const waiting = decision.action === 'wait-preflight-overlap';
  const generated = paths.some(path => /^(?:packages\/(?:react|cli|vite)\/|examples\/react-vite-ssr\/|pnpm-lock\.yaml$)/u.test(path));
  const phases = [
    { stage: 'toolchain', argv: ['node', '.agents/skills/execute-lane/scripts/toolchain-preflight.mjs', '--focused',
      ...(focused.some(needsReleaseNpm) ? ['--release'] : [])] },
    ...(paths.some(path => path.startsWith('packages/')) || generated ? [{ stage: 'build', argv: ['pnpm', 'build'] }] : []),
    { stage: 'verify-inputs', argv: ['node', '.agents/skills/execute-lane/scripts/verification-readiness.mjs',
      decision.head ?? '<exact-head>', ...(concurrent.length ? ['--node-suite'] : [])], paths },
  ];
  const impact = selectNodeImpact(paths);
  const hasOriginalSuite = concurrent.some(check =>
    check.kind === 'local' && parseCommandPath(check.command).payload === 'pnpm test:node');
  return { focused, companions: selectFocusedCompanions(paths), concurrent, hasOriginalSuite, remote, phases,
    nodeImpact: { ...impact, needsPreflight: impact.impacted && !hasOriginalSuite },
    finalVerification: waiting ? { status: 'defer', after: decision.siblings, files: decision.files,
      head: decision.head, replan: true } : { status: 'current-head' },
    undeclared: !contract.validation_requirements ? contract.validation : [] };
}

/** Fresh dispatch commits to its observation profile before the native task starts. */
export function prepareImplementDispatch(input) {
  const prepared = prepareImplement(input);
  try {
    if (prepared.input.mode === 'fix-back') {
      const directory = firstRedDirectory(input.root, prepared.input.issue_number, prepared.input.starting_head_sha);
      if (!absent(directory)) {
        requireInput(!absent(resolve(directory, 'receipt.json')), 'first RED: incomplete initial observation');
        readFirstRed(directory, input);
      }
    }
    const execution = process.platform === 'linux'
      ? { profile: 'managed-linux', marker: requireManagedDispatch(realpathSync(input.root), prepared.input) }
      : { profile: 'legacy' };
    return { ...prepared, execution };
  } catch (error) {
    throw new WorkflowPreparationError(error.message);
  }
}

// Cwd roots are observed for this effective user; the system-wide parent table
// also attributes their descendants, even after a descendant changes directory.
export function observeImplementProcesses(worktree, root) {
  requireInput(['darwin', 'linux'].includes(process.platform) && typeof process.geteuid === 'function',
    'process observation: unsupported platform');
  const run = (command, args, statuses = [0]) => {
    const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    requireInput(!result.error && statuses.includes(result.status) && result.signal === null && !result.stderr,
      `process observation: ${command} failed: exit=${result.status} ${result.error?.message ?? result.stderr}`);
    return result.stdout;
  };
  const table = () => run('ps', ['-axo', 'pid=,ppid=,uid=,stat=,command=']).trim().split('\n').map((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/u.exec(line);
    requireInput(match !== null, 'process observation: malformed ps output');
    return { pid: Number(match[1]), ppid: Number(match[2]), uid: Number(match[3]),
      state: match[4], command: match[5] };
  }).filter((entry) => !entry.state.startsWith('Z') && entry.pid !== process.pid);
  const entries = table();
  const owned = entries.filter((entry) => entry.uid === process.geteuid());
  const directories = new Map();
  if (process.platform === 'darwin' && owned.length) {
    // lsof returns 1 when any selected pid has exited. Missing cwd entries
    // still fail below unless the second ps observation confirms their exit.
    const output = run('lsof', ['-nP', '-a', '-p', owned.map((entry) => entry.pid).join(','), '-d', 'cwd', '-F0pn'], [0, 1]);
    let pid;
    for (const field of output.split('\0')) {
      const value = field.replace(/^\n/u, '');
      if (value.startsWith('p')) pid = Number(value.slice(1));
      if (value.startsWith('n')) {
        requireInput(Number.isSafeInteger(pid) && isAbsolute(value.slice(1)),
          'process observation: malformed lsof cwd');
        directories.set(pid, value.slice(1));
      }
    }
  }
  if (process.platform === 'linux') {
    const denied = [];
    const helper = '/usr/local/libexec/fluo-cwd-check';
    const enabled = process.env.FLUO_CWD_CHECK === '1' ||
      (process.env.FLUO_CWD_CHECK === undefined && existsSync(resolve(root, '.omo/fluo-cwd-check.enabled')));
    for (const entry of owned) {
      try { directories.set(entry.pid, readlinkSync(`/proc/${entry.pid}/cwd`)); }
      catch (error) {
        if (error.code === 'EACCES' && enabled && existsSync(helper)) {
          denied.push(entry.pid);
          continue;
        }
        // Disappearing processes are checked against a second live table below.
        requireInput(error.code === 'ENOENT' || error.code === 'ESRCH',
          `process observation: cwd ${entry.pid}: ${error.message}`);
      }
    }
    if (denied.length) {
      for (let path = helper; path !== '/'; path = dirname(path)) {
        const stat = lstatSync(path);
        requireInput(stat.uid === 0 && !(stat.mode & 0o022) && (path === helper ? stat.isFile() : stat.isDirectory()),
          'process observation: untrusted cwd helper');
      }
      const probe = spawnSync('/usr/bin/sudo', ['-n', '--', helper], {
        encoding: 'utf8', input: JSON.stringify({ worktree, pids: denied }), timeout: 10_000,
        env: { PATH: '/usr/bin:/bin' },
      });
      requireInput(probe.status === 0 && !probe.signal && !probe.error && !probe.stderr,
        `process observation: cwd observer unavailable for ${denied.length} protected processes`);
      const rows = JSON.parse(probe.stdout);
      requireInput(Array.isArray(rows) && rows.length === denied.length && rows.every((row, index) =>
        row?.pid === denied[index] && ['inside', 'outside', 'gone'].includes(row.state)),
      'process observation: incomplete cwd helper observation');
      for (const { pid, state } of rows) {
        if (state === 'inside') directories.set(pid, worktree);
        if (state === 'outside') directories.set(pid, null);
      }
    }
  }
  const missing = owned.filter((entry) => !directories.has(entry.pid));
  if (missing.length) {
    const alive = new Set(table().map((entry) => entry.pid));
    requireInput(missing.every((entry) => !alive.has(entry.pid)),
      `process observation: cwd unavailable for live pids ${missing.filter((entry) => alive.has(entry.pid)).map((entry) => entry.pid).join(',')}`);
  }
  const attributed = new Map();
  for (const entry of owned) {
    const cwd = directories.get(entry.pid);
    if (cwd == null) continue;
    const inside = relative(worktree, cwd);
    if (inside === '' || (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))) {
      attributed.set(entry.pid, { pid: entry.pid, ppid: entry.ppid, command: entry.command,
        attribution: { kind: 'cwd', path: cwd } });
    }
  }
  for (let added = true; added;) {
    added = false;
    for (const entry of entries) {
      if (!attributed.has(entry.pid) && attributed.has(entry.ppid)) {
        attributed.set(entry.pid, { pid: entry.pid, ppid: entry.ppid, command: entry.command,
          attribution: { kind: 'descendant', ancestor_pid: entry.ppid } });
        added = true;
      }
    }
  }
  return [...attributed.values()].sort((a, b) => a.pid - b.pid);
}

/** Read-only completion admission, separate from the exact version 1 Result. */
export function prepareImplementResult(input) {
  return observeImplementResult(input);
}

function observeImplementResult(input, resume, parseNativeResult = recoveryResult, baseline) {
  exact(input, ['version', 'stage', 'root', 'accepted_contract_path', 'contract', 'input', 'result'],
    'implement result');
  requireInput(input.version === 1 && input.stage === 'implement-result'
    && typeof input.root === 'string' && isAbsolute(input.root)
    && typeof input.accepted_contract_path === 'string' && isAbsolute(input.accepted_contract_path),
  'implement result: invalid stage/root/accepted contract path');
  try {
    assertIssueImplementInput(input.input);
    validatePreflight(input.contract);
    const accepted = JSON.parse(readFileSync(input.accepted_contract_path, 'utf8'));
    requireInput(isDeepStrictEqual(accepted, input.contract), 'implement result: stale accepted contract');
    const assignment = input.input;
    requireInput(accepted.issue === assignment.issue_number && accepted.sha256 === assignment.preflight_sha256,
      'implement result: issue/preflight binding mismatch');
    const root = realpathSync(input.root);
    const worktree = realpathSync(resolve(root, assignment.worktree));
    requireInput(relative(root, worktree) === assignment.worktree, 'implement result: wrong worktree realpath');
    requireInput(realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
      === realpathSync(resolve(worktree, text(worktree, 'rev-parse', '--git-common-dir'))),
    'implement result: wrong repository checkout');
    const branch = text(worktree, 'branch', '--show-current');
    const head = text(worktree, 'rev-parse', 'HEAD');
    requireInput(branch === assignment.branch, 'implement result: branch mismatch');
    git(worktree, 'merge-base', '--is-ancestor', assignment.starting_head_sha, head);
    const paths = (...args) => git(worktree, ...args).toString().split('\0').filter(Boolean);
    if (baseline) {
      // Compare the complete authored delta, including both blob IDs and modes.
      // Neither conflict resolutions nor extra edits can hide in upstream paths.
      const { failedHead, repair } = baseline;
      const delta = (from, to) => git(worktree, '--no-replace-objects', 'diff', '--raw',
        '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', from, to);
      requireInput(text(worktree, '--no-replace-objects', 'show', '-s', '--format=%P', head) === `${failedHead} ${repair}`
        && delta(assignment.starting_head_sha, failedHead).equals(delta(repair, head)),
      'adoption: expected only the exact upstream repair merge preserving all original changes');
    }
    const changedFiles = paths(...(baseline ? ['--no-replace-objects'] : []), 'diff', '--name-only', '--no-renames', '-z',
      assignment.starting_head_sha, baseline?.failedHead ?? head);
    requireInput(changedFiles.every((path) => pathSafe(path)
      && accepted.scope.some((scope) => path === scope || (scope.endsWith('/') && path.startsWith(scope)))
      && !accepted.non_scope.some((scope) => path === scope || (scope.endsWith('/') && path.startsWith(scope)))),
    'implement result: committed diff outside approved scope');
    const changes = {
      staged: paths('diff', '--cached', '--name-only', '-z'),
      unstaged: paths('diff', '--name-only', '-z'),
      untracked: paths('ls-files', '--others', '--exclude-standard', '-z'),
    };
    const result = { present: input.result !== null, valid: false, error: null };
    if (result.present) {
      if (input.result && typeof input.result === 'object' && !Array.isArray(input.result)) {
        const bindings = { mode: assignment.mode, lane_id: assignment.lane_id,
          issue_number: assignment.issue_number, branch: assignment.branch, worktree: assignment.worktree,
          preflight_sha256: assignment.preflight_sha256, previous_head_sha: assignment.starting_head_sha,
          pr: assignment.existing_pr };
        requireInput(Object.entries(bindings).every(([key, value]) => !Object.hasOwn(input.result, key)
          || isDeepStrictEqual(input.result[key], value)), 'implement result: result identity binding mismatch');
      }
      try { assertIssueImplementResult(assignment, input.result); result.valid = true; }
      catch (error) {
        if (!(error instanceof TypeError)) throw error;
        result.error = error.message;
      }
    }
    if (result.valid) {
      requireInput(input.result.head_sha === head && input.result.commit_sha === head,
        'implement result: reported HEAD mismatch');
      requireInput(isDeepStrictEqual([...input.result.changed_files].sort(), [...changedFiles].sort()),
        'implement result: reported changed_files mismatch');
    }
    const { processes, failed } = assignmentProcesses(root, assignment, worktree, input.result, resume, parseNativeResult);
    if (failed && result.valid) {
      result.valid = false;
      result.error = 'managed native task did not complete successfully';
    }
    requireInput(text(worktree, 'rev-parse', 'HEAD') === head
      && text(worktree, 'branch', '--show-current') === branch
      && isDeepStrictEqual(changes, {
        staged: paths('diff', '--cached', '--name-only', '-z'),
        unstaged: paths('diff', '--name-only', '-z'),
        untracked: paths('ls-files', '--others', '--exclude-standard', '-z'),
      })
      && isDeepStrictEqual(JSON.parse(readFileSync(input.accepted_contract_path, 'utf8')), accepted),
    'implement result: observation changed during admission');
    const reasons = [];
    if (!result.present) reasons.push('missing-result');
    else if (!result.valid) reasons.push('invalid-result');
    if (processes.length) reasons.push('running-processes');
    if (head === assignment.starting_head_sha) reasons.push('unchanged-head');
    else if (changedFiles.length === 0) reasons.push('empty-diff');
    if (Object.values(changes).some((paths) => paths.length)) reasons.push('dirty-worktree');
    if (reasons.length) {
      return { version: 1, status: 'incomplete', kind: 'incomplete-run',
        lane_id: assignment.lane_id, issue_number: assignment.issue_number, mode: assignment.mode,
        preflight_sha256: assignment.preflight_sha256, worktree, starting_head_sha: assignment.starting_head_sha,
        current_head_sha: head, branch, changes, result, processes, reasons };
    }
    return { status: 'accepted', kind: 'implement-result', result: input.result };
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`implement result: observation/binding failed: ${error.message}`);
  }
}

// Recovery is a prospective lead-owned evidence path, not a second
// implementer mode. Neither an imported receipt nor a supplied Result can
// establish any transition. The authenticated lead and owner filesystem
// are the existing trust boundary (.agents/THREAT_MODEL.md).
function recoveryDirectory(root, id, create = false) {
  requireInput(/^[a-f0-9]{32}$/u.test(id), 'recovery: invalid run identity');
  let dir = realpathSync(root);
  for (const part of ['.omo', 'implementation-recovery', id]) {
    dir = resolve(dir, part);
    if (create && (part === id || !existsSync(dir))) mkdirSync(dir, { mode: 0o700 });
    requireInput(lstatSync(dir).isDirectory() && realpathSync(dir) === dir,
      'recovery: owner storage escape');
  }
  return dir;
}

function recoveryStore(root, id) {
  const dir = recoveryDirectory(root, id);
  const path = (name) => {
    requireInput(/^[a-z0-9-]+\.(?:json|stdout|stderr)$/u.test(name), 'recovery: invalid artifact name');
    return resolve(dir, name);
  };
  const bytes = (name) => {
    const file = path(name);
    requireInput(lstatSync(file).isFile() && realpathSync(file) === file, 'recovery: artifact escape');
    return readFileSync(file);
  };
  const reference = (name) => {
    const value = bytes(name);
    return { path: name, sha256: sha256(value), bytes: value.length };
  };
  const put = (name, value) => {
    writeFileSync(path(name), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    return reference(name);
  };
  // A crash can leave an exclusive capture ahead of the lane write. Only
  // fresh authenticated evidence with identical bytes can complete that write.
  const retain = (name, value) => {
    if (!existsSync(path(name))) return put(name, value);
    const ref = reference(name);
    requireInput(ref.sha256 === sha256(JSON.stringify(value)), `recovery: conflicting retained artifact ${name}`);
    return ref;
  };
  const read = (ref) => {
    requireInput(ref && isDeepStrictEqual(reference(ref.path), ref), 'recovery: altered artifact');
    return bytes(ref.path);
  };
  return { dir, path, put, retain, read, reference, json: (ref) => JSON.parse(read(ref)) };
}

function recoveryHost(root, id, worker = false) {
  const agentDir = process.env.OMO_CODING_AGENT_DIR ?? process.env.SENPI_CODING_AGENT_DIR;
  const leadSession = process.env.PI_SESSION_FILE;
  requireInput(isAbsolute(agentDir ?? '') && isAbsolute(leadSession ?? '') && process.env.PI_SESSION_ID?.trim(),
    `recovery: native host observation unavailable; require OMO_CODING_AGENT_DIR or SENPI_CODING_AGENT_DIR, PI_SESSION_FILE and PI_SESSION_ID. Run from the actual native ${worker ? 'worker' : 'lead'} session, not a monitor without session metadata; never supply guessed or copied identities`);
  requireInput(realpathSync(leadSession) === leadSession
    && leadSession.startsWith(`${realpathSync(agentDir)}/${worker ? 'projects' : 'sessions'}/`),
  'recovery: lead session outside native custody');
  const lead = JSON.parse(readFileSync(leadSession, 'utf8').split('\n')[0]);
  requireInput(lead.type === 'session' && lead.id === process.env.PI_SESSION_ID
    && (worker ? lead.spawnedBy?.taskId === id
      && lead.spawnedBy.parentSessionId === lead.spawnedBy.rootSessionId : !lead.spawnedBy)
    && realpathSync(lead.cwd) === root, 'recovery: not the lead session');
  return { agentDir: realpathSync(agentDir), lead, leadSession };
}

export function assertRecoveryLead(root) {
  try {
    recoveryHost(root);
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`recovery: native lead observation failed: ${error.message}`);
  }
}

function recoveryNativeStore(agentDir, projectRoot) {
  const project = `${basename(projectRoot).replace(/[^\p{L}\p{N}._-]/gu, '_') || 'root'}-${sha256(projectRoot).slice(0, 12)}`;
  return resolve(agentDir, 'projects', project, 'senpi-task');
}

// Watch only the task store owned by the lead. No enrollment, command or lane
// lock is held while the host publishes child_session_id and host_session.
export async function awaitDispatchRegistration(root, id) {
  try { return await registeredDispatchObserver(root, id); }
  catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`recovery: native registration unavailable: ${error.message}`);
  }
}

async function registeredDispatchObserver(root, id) {
  requireInput(/^st_[a-f0-9]+$/u.test(id), 'recovery: invalid native task ID');
  const { agentDir, lead } = recoveryHost(root);
  const directory = resolve(recoveryNativeStore(agentDir, root), 'tasks');
  const file = resolve(directory, `${id}.json`);
  let pinned;
  let child;
  let session;
  const check = (task) => {
    const epoch = task.run_start_epoch;
    requireInput(task.task_id === id && task.agent_type === 'fluo-issue-implementer'
      && task.parent_session_id === lead.id && task.root_session_id === lead.id
      && task.background_mode === 'background' && ['running', 'pending'].includes(task.status)
      && typeof task.spawn_spec?.prompt === 'string' && realpathSync(task.spawn_spec.cwd) === root
      && Number.isSafeInteger(epoch) && epoch >= 0
      && (task.notification?.run_epoch == null || task.notification.run_epoch === epoch),
    'recovery: native dispatch binding mismatch');
    const identity = { epoch, prompt: sha256(task.spawn_spec.prompt) };
    pinned ??= identity;
    child ??= task.child_session_id;
    session ??= task.host_session?.session_path;
    requireInput(isDeepStrictEqual(pinned, identity) && child === task.child_session_id
      && session === task.host_session?.session_path,
      'recovery: changed native dispatch');
    return child != null && task.host_session?.session_path != null;
  };
  const inspect = () => {
    requireInput(realpathSync(file) === file, 'recovery: native task path mismatch');
    return check(JSON.parse(readFileSync(file, 'utf8')));
  };
  if (!inspect()) {
    await observeState(directory, {
      filename: basename(file),
      timeoutMs: 5000,
      inspect: () => inspect() ? true : undefined,
      onTimeout() { throw new WorkflowPreparationError('recovery: native child session unavailable'); },
    });
  }
  return (...args) => {
    const observed = observeRecoveryTask(...args);
    if (args[3] !== null) return observed;
    requireInput(check(observed.task), 'recovery: native child session unavailable');
    return observed;
  };
}

/** Read native custody from the owner runtime, not caller-selected task files. */
function observeRecoveryTask(root, id, marker, previous, worker = false, live = false, agent = 'fluo-issue-implementer') {
  requireInput(/^st_[a-f0-9]+$/u.test(id), 'recovery: invalid native task ID');
  const { agentDir, lead, leadSession } = recoveryHost(root, id, worker);
  // The standard OMO project store uses the real project path and its hash.
  // A runtime with another state directory must fail closed rather than
  // accept an arbitrary imported task/session pair.
  const store = recoveryNativeStore(agentDir, root);
  const path = resolve(store, 'tasks', `${id}.json`);
  requireInput(realpathSync(path) === path, 'recovery: native task path mismatch');
  const task = JSON.parse(readFileSync(path, 'utf8'));
  const parent = previous?.parent ?? (worker ? lead.spawnedBy.parentSessionId : lead.id);
  requireInput(task.task_id === id && task.agent_type === agent
    && task.parent_session_id === parent && task.root_session_id === parent
    && task.background_mode === 'background'
    && typeof task.child_session_id === 'string'
    && task.spawn_spec?.prompt?.split('\n').includes(marker)
    && realpathSync(task.spawn_spec.cwd) === root,
  'recovery: native dispatch binding mismatch');
  // In-process preflight has no host_session. Resolve only the single native
  // transcript in this task's own store, never a caller-supplied substitute.
  const inProcess = agent === 'fluo-issue-preflight' && task.execution_mode === 'in-process'
    && !Object.hasOwn(task, 'host_session');
  let sessionPath = task.host_session?.session_path;
  if (inProcess) {
    const directory = resolve(store, 'children', id, 'sessions', id);
    const files = readdirSync(directory, { withFileTypes: true }).filter(file => file.name.endsWith('.jsonl'));
    requireInput(files.length === 1 && files[0].isFile() && realpathSync(directory) === directory,
      'recovery: native child session unavailable');
    sessionPath = resolve(directory, files[0].name);
  }
  requireInput(isAbsolute(sessionPath ?? '') && realpathSync(sessionPath) === sessionPath
    && sessionPath.startsWith(`${store}/children/${id}/sessions/`),
  'recovery: native child session unavailable');
  const header = JSON.parse(readFileSync(sessionPath, 'utf8').split('\n')[0]);
  if (inProcess) {
    requireInput(header.cwd === root && header.spawnedBy?.rootSessionId === parent
      && typeof header.timestamp === 'string' && Number.isFinite(Date.parse(header.timestamp))
      && header.timestamp === new Date(header.timestamp).toISOString()
      && basename(sessionPath) === `${header.timestamp.replace(/[:.]/gu, '-')}_${task.child_session_id}.jsonl`
      && task.notification?.run_epoch === task.run_start_epoch,
    'recovery: native child session mismatch');
  }
  requireInput(header.type === 'session' && header.id === task.child_session_id
    && header.spawnedBy?.taskId === id && header.spawnedBy.parentSessionId === parent,
  'recovery: native child lineage mismatch');
  if (worker) requireInput(sessionPath === leadSession && header.id === lead.id
    && header.spawnedBy.rootSessionId === parent && task.status === 'running',
  'recovery: worker is not the live registered child');
  const identity = { id, parent, child: header.id, epoch: task.run_start_epoch,
    prompt_sha256: sha256(task.spawn_spec.prompt), sessionPath, ...(inProcess ? { inProcess: true } : {}) };
  requireInput(Number.isSafeInteger(identity.epoch) && identity.epoch >= 0
    && (!previous || isDeepStrictEqual(identity, previous)), 'recovery: changed native dispatch');
  if (worker) requireInput(task.notification?.run_epoch === identity.epoch,
    'recovery: worker execution epoch changed');
  // A receiver may see either side of task completion. Classify the same
  // authenticated snapshot, not a status read before opening the task.
  if (live === 'receiver') live = task.status === 'running';
  if (live !== 'retire' && (!previous || live)) requireInput(['running', 'pending'].includes(task.status) &&
    (!live || task.notification?.run_epoch === identity.epoch),
    'recovery: dispatch was not prospectively observed');
  else requireInput(['completed', 'error', 'interrupted', 'cancelled'].includes(task.status)
    && task.notification?.run_epoch === identity.epoch && typeof task.terminal_at === 'string',
  'recovery: native return unavailable');
  return { identity, task, header };
}

export function attemptPreflight(root, selected, footprint, taskId, binding, contract) {
  const prepared = authenticatedFootprint(root, footprint);
  requireInput(prepared.issue === selected.issue && prepared.base_sha === selected.base
    && Object.hasOwn(prepared, 'caller_searches'), 'independent preflight: wrong issue or base');
  const marker = `Fluo independent preflight: ${selected.id}:${contractDigest(prepared)}`;
  const dispatch = registeredDispatch(root, dispatchFor('preflight'));
  if (!taskId) return { marker, dispatch, footprint: prepared };
  const { identity, task } = observeRecoveryTask(root, taskId, marker, binding, false, false, dispatch.subagent_type);
  if (!binding) return { identity, marker };
  requireInput(task.status === 'completed' && !verifyManagedReturn({ native: identity }, task),
    'independent preflight: no completed native return');
  const response = JSON.parse(task.final_response.trim().replace(/^```json\s*\n([\s\S]*?)\n```$/u, '$1'));
  const finalized = finalizePreflight({ version: 1, stage: 'finalize-preflight', root, footprint,
    contract_input: response.contract_input });
  requireInput(isDeepStrictEqual(finalized.contract, contract), 'independent preflight: contract differs from native return');
  return { attempt_id: selected.id, contract_sha256: contract.sha256, task_id: identity.id };
}

export function observeInterruptedFixBack(root, wrapper, entry) {
  assertRecoveryLead(root);
  const { input, contract } = wrapper;
  assertIssueImplementInput(input);
  validatePreflight(contract);
  requireInput(wrapper.version === 1 && wrapper.stage === 'implement' && wrapper.root === root
    && input.mode === 'fix-back' && input.existing_pr === null && input.branch === `issue-${entry.issue}`
    && entry.branch === input.branch && input.issue_number === entry.issue
    && input.fix_back_attempt === entry.attempts['fix-back']
    && entry.blocker?.type === 'child-contract-error' && entry.blocker.phase === 'fix-back'
    && entry.facts['implementation-recovery']?.value?.stage === 'recorded'
    && isDeepStrictEqual(entry.facts.preflight.value, contract)
    && isDeepStrictEqual(JSON.parse(readFileSync(wrapper.accepted_contract_path)), contract)
    && contract.sha256 === input.preflight_sha256 && contract.issue === entry.issue,
  'independent fix-back requires the original blocked assignment');
  const worktree = resolve(root, input.worktree);
  requireInput(realpathSync(worktree) === worktree && text(worktree, 'branch', '--show-current') === input.branch &&
    text(worktree, 'rev-parse', 'HEAD') === input.starting_head_sha, 'changed original checkout');
  const failed = JSON.parse(entry.retry_telemetry['fix-back'].failure);
  const command = failed.incomplete_command;
  requireInput(failed.status === 'blocked' && failed.kind === 'input-preparation' &&
    failed.fix_back_eligible === false && failed.result === null && failed.commit_sha === null &&
    ['lane_id', 'issue_number', 'branch', 'worktree', 'starting_head_sha', 'preflight_sha256']
      .every(key => failed[key] === input[key]) && command?.producer_done_receipt === 'missing' &&
    command.settlement === 'unconfirmed' && command.status === 'incomplete', 'unrecognized interrupted local validation');
  const custody = interruptedFixBack(root, input, command.token);
  const checks = contract.validation_requirements.filter(r => r.kind === 'local').map(r => ({
    validation: r.validation, command: r.command, requests: custody.requests.filter(request => request.command === r.command),
  }));
  const missing = checks.flatMap(check => check.requests).filter(request => request.terminal === 'unknown');
  requireInput(missing.length === 1 && missing[0].token === command.token && missing[0].command === command.command,
    'expected one interrupted declared local request');
  const { task } = observeRecoveryTask(root, custody.native.id, managedMarker(input), custody.native);
  const raw = task.final_response;
  const fences = typeof raw === 'string' ? [...raw.matchAll(/```json\s*\n([\s\S]*?)\n```/gu)] : [];
  requireInput(task.status === 'completed' && !verifyManagedReturn(custody, task)
    && fences.length <= 1 && recoveryResult(raw) === null &&
    isDeepStrictEqual(JSON.parse(fences[0]?.[1] ?? raw), failed), 'terminal non-success return mismatch');
  return { ...custody, checks, review_concerns: input.blockers,
    task_sha256: contractDigest(task), assignment_sha256: contractDigest(wrapper),
    status: 'unadmitted', settlement: 'unknown' };
}

function assignmentProcesses(root, input, worktree, result, resume, parseNativeResult = recoveryResult) {
  const binding = managedBinding(root, input, resume);
  if (!binding) {
    requireInput(!resume || !managedBinding(root, input), 'managed: missing resume enrollment');
    return { processes: observeImplementProcesses(worktree, root), failed: false };
  }
  const { task } = observeRecoveryTask(root, binding.native.id, managedMarker(input), binding.native);
  const failed = verifyManagedReturn(binding, task);
  const block = nativeFinalAnswer(binding.native, task);
  requireInput(binding.worktree === worktree && (result === undefined ||
    isDeepStrictEqual(block === undefined ? parseNativeResult(task.final_response)
      : parseNativeResult === narratedRecoveryResult ? narratedRecoveryResult(block?.text) : answerResult(block), result)),
  'managed: native Result mismatch');
  const processes = reconcileManaged(root, binding);
  requireInput(!failed || !processes.length, 'managed: failed execution has unsettled commands');
  return { processes, failed };
}

const adoptionEpoch = state => state?.transportRestart ? `transport-restart:${sha256(state.id)}`
  : state?.unstartedRestart ? `unstarted:${sha256(state.id)}`
  : state?.adoption && process.platform === 'linux' ? `adoption:${sha256(state.id)}` : undefined;

export function recoveryProducer(root, state, captureReturn = false) {
  if (!state?.dispatch) return null;
  const store = recoveryStore(root, state.id);
  const originalInput = store.json(state.original).input;
  if (state.adoption || state.transportRestart || state.unstartedRestart) {
    const current = managedBinding(root, originalInput, adoptionEpoch(state));
    requireInput(!current || isDeepStrictEqual(current.native, store.json(state.dispatch).identity),
      'adoption: producer dispatch mismatch');
    return current;
  }
  if (captureReturn && pendingManagedDispatch(root, originalInput)) {
    requireInput(!state.followupDispatch, 'managed: follow-up before original enrollment');
    // Only the trusted state checkout can capture this unbound native
    // return; ordinary admission still requires the reserved binding.
    return null;
  }
  const original = managedBinding(root, originalInput, null);
  requireInput(!original || isDeepStrictEqual(original.native, store.json(state.dispatch).identity),
    'managed: original recovery dispatch mismatch');
  // Prior custody may authorize capture of a terminal native return, but
  // cannot authorize follow-up commands or admission without its own binding.
  if (!state.followupDispatch || (captureReturn && original)) return original;
  const followup = store.json(state.followup);
  const resumed = followup.relationship === 'unchanged-head-resume';
  const current = managedBinding(root, followup.input, resumed ? state.followup.sha256 : undefined);
  requireInput(!current || isDeepStrictEqual(current.native, store.json(state.followupDispatch).identity),
    'managed: follow-up recovery dispatch mismatch');
  return current ?? original;
}

/** Authenticate the lead source during a scope transition, not command settlement. */
export function recoveryLeadSource(root, state, captureReturn = false) {
  if (!state?.scopeRecovery) return recoveryProducer(root, state, captureReturn);
  const store = recoveryStore(root, state.id);
  const original = store.json(state.original);
  const proof = readScopeRecovery(root, store, state, original.contract, original);
  const priorStore = recoveryStore(root, proof.previous.id);
  const prior = managedBinding(root, priorStore.json(proof.previous.original).input, null);
  requireInput(!prior || isDeepStrictEqual(prior.native, priorStore.json(proof.previous.dispatch).identity),
    'managed: scope predecessor dispatch mismatch');
  if (prior && pendingManagedDispatch(root, original.input)) return prior;
  const current = recoveryProducer(root, state, captureReturn);
  requireInput(!prior || current, 'managed: scope continuation requires enrollment');
  return current;
}

function inheritedRecoveryExecution(root, state, input, resume = false) {
  if (!recoveryProducer(root, state)) return {};
  const marker = resume ? managedMarker(input) : requireManagedDispatch(root, input);
  return { execution: { profile: 'managed-linux', marker } };
}

export function managedStep(root, action, wrapper, value, recovery, withClaim) {
  try {
    root = realpathSync(root);
    requireInput(root === wrapper.root, 'managed: wrong state checkout');
    const { input, contract } = wrapper;
    assertIssueImplementInput(input);
    managedRoots(root, input);
    validatePreflight(contract);
    requireInput(isDeepStrictEqual(JSON.parse(readFileSync(wrapper.accepted_contract_path, 'utf8')), contract) &&
      input.preflight_sha256 === contract.sha256 && input.issue_number === contract.issue, 'managed: stale assignment');
    if (action === 'managed-marker') return { marker: managedMarker(input) };
    const store = recovery && recoveryStore(root, recovery.id);
    const followup = recovery?.followup && store.json(recovery.followup);
    const resume = followup?.relationship === 'unchanged-head-resume' ? recovery.followup.sha256 : adoptionEpoch(recovery);
    if (action === 'managed-bind' || action === 'managed-bind-serve') {
      const observed = observeRecoveryTask(root, value, managedMarker(input), null);
      if (recovery?.followup) {
        const original = store.json(recovery.original);
        requireInput(recovery.stage === 'followup-bound' && recovery.followupDispatch &&
          isDeepStrictEqual(store.json(recovery.followupDispatch).identity, observed.identity) &&
          isDeepStrictEqual(followup.input, input) && isDeepStrictEqual(followup.original, recovery.original),
        'managed: stale follow-up dispatch');
        const prior = managedBinding(root, original.input, null);
        requireInput(!prior || isDeepStrictEqual(prior.native, store.json(recovery.dispatch).identity),
          'managed: follow-up predecessor dispatch mismatch');
        if (resume) {
          const first = store.json(recovery.dispatch).identity;
          const returned = store.json(recovery.returned);
          requireInput(!recovery.correction && isDeepStrictEqual(original.contract, contract) &&
            isDeepStrictEqual(original.input, input) && isDeepStrictEqual(recovery.binding, input) &&
            isDeepStrictEqual(followup.dispatch, recovery.dispatch) && isDeepStrictEqual(followup.returned, recovery.returned) &&
            isDeepStrictEqual(followup.admission, recovery.incomplete) && isDeepStrictEqual(returned.observed.identity, first) &&
            returned.result === null && first.id !== observed.identity.id && first.child !== observed.identity.child &&
            first.parent === observed.identity.parent, 'managed: invalid unchanged-head relationship');
          recoveryProducer(root, recovery);
          const admission = observeImplementResult({ ...wrapper, stage: 'implement-result', result: null }, null);
          requireInput(isDeepStrictEqual(admission.reasons, ['missing-result', 'unchanged-head']) &&
            isDeepStrictEqual(admission, store.json(recovery.incomplete)), 'managed: original observation changed');
          prepareImplement(wrapper);
        } else requireInput(!isDeepStrictEqual(original.input, input) &&
          isDeepStrictEqual(store.json(recovery.correction).current, contract) &&
          isDeepStrictEqual(recoveryCandidate(root, original, contract, recovery.candidate), followup.candidate),
        'managed: new enrollment needs a distinct prepared correction, not a historical assignment');
      } else {
        let staged;
        if (recovery) {
          const store = recoveryStore(root, recovery.id);
          requireInput(recovery.stage === 'bound' && isDeepStrictEqual(recovery.binding, input) &&
            isDeepStrictEqual(store.json(recovery.dispatch).identity, observed.identity), 'managed: stale recovery dispatch');
          if (recovery.unstartedRestart) {
            checkUnstartedPredecessor(root, recovery, observed.identity);
          }
          if (recovery.scopeRecovery) {
            staged = readScopeRecovery(root, store, recovery, contract, store.json(recovery.original)).staged;
            recoveryLeadSource(root, recovery);
          }
        }
        prepareImplement(wrapper, staged, recovery?.adoption);
      }
      return bindManaged(root, input, observed.identity, resume, action === 'managed-bind-serve');
    }
    const b = managedBinding(root, input, resume);
    requireInput(b && ['managed-run', 'managed-seal', 'managed-serve'].includes(action), 'managed: missing binding or invalid action');
    if (recovery) requireInput(isDeepStrictEqual(b.native, store.json(recovery.followupDispatch ?? recovery.dispatch).identity),
      'managed: stale recovery execution');
    if (action === 'managed-serve') {
      const { lead } = recoveryHost(root);
      requireInput(!b.transport && !b.isolation && lead.id === b.native.parent &&
        b.id === value.execution_id && b.native.id === value.task_id && recovery &&
        ['bound', 'followup-bound'].includes(recovery.stage), 'managed: receiver requires the same live lead and auto execution');
      const observe = () => {
        const { task } = observeRecoveryTask(root, b.native.id, managedMarker(input), b.native, false, 'receiver');
        requireInput(process.env.PI_SESSION_ID === b.native.parent, 'managed: receiver lead changed');
        return task.status === 'running';
      };
      requireInput(observe(), 'managed: receiver cannot start after native return');
      return { binding: b, observe };
    }
    if (recovery?.unstartedRestart && action === 'managed-run') {
      requireInput(typeof withClaim === 'function', 'managed: unstarted restart is receiver only');
    }
    const { task } = observeRecoveryTask(root, b.native.id, managedMarker(input), b.native, false, action === 'managed-run');
    if (action === 'managed-run') return launchManaged(root, b, value, withClaim);
    const failed = verifyManagedReturn(b, task);
    const processes = reconcileManaged(root, b, true);
    requireInput(!failed || !processes.length, 'managed: failed execution has unsettled commands');
    return { status: 'sealed', execution_id: b.id };
  } catch (error) {
    throw new WorkflowPreparationError(`managed: ${error.message}`);
  }
}

// A task that was never bound cannot be admitted retroactively. Its terminal
// owner record is used only to retire the unbound attempt, never for a Result.
function observeUnboundTerminal(root, marker) {
  const { agentDir } = recoveryHost(root);
  const matches = [];
  // Older invocations could open recovery from the nested project directory.
  // Read its canonical task store only for terminal observations.
  for (const projectRoot of [root, resolve(root, '.omo')]) {
    const tasks = resolve(recoveryNativeStore(agentDir, projectRoot), 'tasks');
    if (!existsSync(tasks)) continue;
    requireInput(realpathSync(tasks) === tasks && lstatSync(tasks).isDirectory(),
      'recovery: unbound native store mismatch');
    for (const name of readdirSync(tasks).filter((name) => /^st_[a-f0-9]+\.json$/u.test(name))) {
      const path = resolve(tasks, name);
      requireInput(realpathSync(path) === path && lstatSync(path).isFile(),
        'recovery: unbound native task path mismatch');
      const bytes = readFileSync(path);
      const task = JSON.parse(bytes);
      if (!task.spawn_spec?.prompt?.split('\n').includes(marker)) continue;
      requireInput(task.task_id === name.slice(0, -5) && task.agent_type === 'fluo-issue-implementer'
        && task.parent_session_id === task.root_session_id && typeof task.parent_session_id === 'string'
        && task.background_mode === 'background'
        && realpathSync(task.spawn_spec.cwd) === projectRoot, 'recovery: unbound native dispatch mismatch');
      requireInput(['completed', 'error', 'interrupted', 'cancelled'].includes(task.status)
        && Number.isSafeInteger(task.run_start_epoch) && task.run_start_epoch >= 0
        && task.notification?.run_epoch === task.run_start_epoch && typeof task.terminal_at === 'string',
      'recovery: unbound dispatch is not settled');
      requireInput(recoveryResult(task.final_response) === null, 'recovery: unbound dispatch supplied a Result');
      matches.push({ path, sha256: sha256(bytes), bytes: bytes.length, task_id: task.task_id,
        parent_session_id: task.parent_session_id, epoch: task.run_start_epoch,
        terminal_at: task.terminal_at, status: task.status });
    }
  }
  requireInput(matches.length === 1, 'recovery: unique unbound terminal dispatch unavailable');
  return matches[0];
}

function readScopeRecovery(root, store, state, accepted, original) {
  const proof = store.json(state.scopeRecovery);
  const prior = state.history?.at(-1);
  requireInput(prior?.stage === 'scope-reconciled'
    && isDeepStrictEqual(proof.previous, { id: prior.id, original: prior.original, dispatch: prior.dispatch,
      returned: prior.returned, incomplete: prior.incomplete })
    && proof.contract_sha256 === accepted.sha256
    && isDeepStrictEqual(original.contract, accepted)
    && isDeepStrictEqual(original.input, state.binding), 'recovery: scope proof binding changed');
  const priorStore = recoveryStore(root, prior.id);
  const priorOriginal = priorStore.json(prior.original);
  for (const ref of [prior.dispatch, prior.returned, prior.incomplete]) priorStore.read(ref);
  requireInput(proof.previous_contract_sha256 === priorOriginal.contract.sha256
    && isDeepStrictEqual(original.input, { ...priorOriginal.input, preflight_sha256: accepted.sha256 }),
  'recovery: scope recovery changed original assignment');
  validateRecoveryScope(priorOriginal.contract, accepted, proof.approvedPaths, proof.reason);
  const staged = proof.staged;
  requireInput(commit(staged.tree_sha) && Buffer.byteLength(staged.patch, 'utf8') === staged.patch_bytes
    && sha256(staged.patch) === staged.patch_sha256
    && isDeepStrictEqual(git(root, 'diff', '--name-only', '--no-renames', '-z',
      original.input.starting_head_sha, staged.tree_sha).toString().split('\0').filter(Boolean), staged.files),
  'recovery: scope recovery staged evidence changed');
  return proof;
}

// The lane file, not the dispatch artifact, is the release authority. This
// reader neither locks nor writes the lane: the lead must be able to bind while
// the child waits outside the issue checkout.
export function observeResumeRelease(root, lane, issue, marker, previous, observeTask) {
  try {
    const entry = lane.issues?.[String(issue)];
    const state = entry?.facts?.['implementation-recovery']?.value;
    const accepted = entry?.facts?.preflight?.value;
    const adoption = process.platform === 'darwin' && state?.adoption && (state.verificationOnly || state.baseline);
    if (state?.scopeRecovery || adoption) {
      requireInput(lane.version === 4 && !entry.blocker && ['open', 'bound'].includes(state.stage),
        'recovery: scope worker is not awaiting release');
      const store = recoveryStore(root, state.id);
      const original = store.json(state.original);
      const proof = adoption ? null : readScopeRecovery(root, store, state, accepted, original);
      if (adoption) {
        const binding = store.json(state.verificationOnly ?? state.baseline);
        requireInput(isDeepStrictEqual(original.input, state.binding) && isDeepStrictEqual(original.contract, accepted)
          && entry.issue === issue && entry.branch === original.input.branch && entry.checkpoint?.dirty === false
          && entry.checkpoint.id === state.adoption && (binding.checkpoint ?? binding.adoption) === state.adoption,
        'recovery: changed adoption checkpoint');
      }
      requireInput(lane.lane_id === original.input.lane_id && issue === original.input.issue_number
        && lane.base_branch === original.input.base_branch
        && marker === `Fluo recovery dispatch: ${state.id}:${state.original.sha256}:${JSON.stringify(original)}`,
      'recovery: stale scope resume marker');
      const observed = observeTask(marker);
      const identity = observed.identity;
      requireInput(observed.task.status === 'running' && (!previous || isDeepStrictEqual(identity, previous)),
        'recovery: stale scope worker identity');
      if (state.stage === 'open') return { identity, released: false };
      requireInput(isDeepStrictEqual(store.json(state.dispatch).identity, identity)
        && (adoption ? matchesCheckpoint(root, lane, entry)
          : isDeepStrictEqual(stagedRecoverySnapshot(resolve(root, original.input.worktree)), proof.staged)),
      'recovery: persisted scope binding does not release this worker');
      return { identity, released: true };
    }
    requireInput(lane.version === 4 && state && !entry.blocker && !state.correction
      && ['prepared', 'followup-bound'].includes(state.stage),
      'recovery: resume is not awaiting release');
    const store = recoveryStore(root, state.id);
    const original = store.json(state.original);
    const followup = store.json(state.followup);
    validatePreflight(accepted);
    assertIssueImplementInput(original.input);
    requireInput(followup.relationship === 'unchanged-head-resume'
      && lane.lane_id === original.input.lane_id && issue === original.input.issue_number
      && lane.base_branch === original.input.base_branch
      && isDeepStrictEqual(accepted, original.contract)
      && isDeepStrictEqual(original.input, state.binding)
      && isDeepStrictEqual(followup.input, original.input)
      && isDeepStrictEqual(followup.original, state.original)
      && isDeepStrictEqual(followup.dispatch, state.dispatch)
      && isDeepStrictEqual(followup.returned, state.returned)
      && isDeepStrictEqual(followup.admission, state.incomplete)
      && marker === `Fluo recovery dispatch: ${state.id}:${state.followup.sha256}:${JSON.stringify(followup)}`,
    'recovery: stale resume release binding');
    const first = store.json(state.dispatch).identity;
    store.read(state.returned);
    store.read(state.incomplete);
    requireInput(isDeepStrictEqual(JSON.parse(readFileSync(store.path('original-contract.json'), 'utf8')), accepted),
      'recovery: changed resume contract');
    const observed = observeTask(marker);
    const identity = observed.identity;
    requireInput(observed.task.status === 'running'
      && identity.id !== first.id && identity.child !== first.child && identity.parent === first.parent
      && (!previous || isDeepStrictEqual(identity, previous)), 'recovery: stale resume worker identity');
    if (state.stage === 'prepared') return { identity, released: false };
    requireInput(isDeepStrictEqual(store.json(state.followupDispatch).identity, identity),
      'recovery: persisted binding does not release this worker');
    return { identity, released: true };
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`recovery: resume release observation failed: ${error.message}`);
  }
}

export async function waitResumeRelease(root, lanePath, issue, marker) {
  try {
    root = realpathSync(root);
    requireInput(process.cwd() === root && realpathSync(lanePath) === lanePath
      && lanePath.startsWith(`${root}/.omo/`), 'recovery: wait outside checkout at trusted root');
    const header = JSON.parse(readFileSync(process.env.PI_SESSION_FILE, 'utf8').split('\n')[0]);
    const observe = (expectedMarker) => observeRecoveryTask(root, header.spawnedBy?.taskId,
      expectedMarker, null, true);
    let identity;
    return await observeState(dirname(lanePath), {
      filename: basename(lanePath),
      timeoutMs: 45_000,
      inspect() {
        requireInput(realpathSync(lanePath) === lanePath, 'recovery: lane path changed');
        const observed = observeResumeRelease(root, JSON.parse(readFileSync(lanePath, 'utf8')),
          issue, marker, identity, observe);
        identity = observed.identity;
        return observed.released ? { status: 'released', kind: 'resume-release' } : undefined;
      },
      onWaiting: () => process.stderr.write('RESUME-WAITING\n'),
      onTimeout() { throw new WorkflowPreparationError('recovery: timed out awaiting persisted binding'); },
    });
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`recovery: resume wait failed: ${error.message}`);
  }
}

function recoveryResult(raw) {
  const candidates = completedNativeResults(raw);
  requireInput(candidates.length <= 1, 'recovery: ambiguous native Result');
  return candidates[0] ?? null;
}

function answerResult(block) {
  if (!block) return null;
  const text = block.text.trim();
  const fenced = /^```json\s*\n([\s\S]*?)\n```$/u.exec(text);
  try {
    const result = JSON.parse(fenced ? fenced[1] : text);
    return result?.result === 'completed' ? result : null;
  } catch {
    return null;
  }
}

function captureReturn(store, dispatch, observed, followup) {
  if (dispatch.artifactVersion === undefined) return { observed, result: recoveryResult(observed.task.final_response) };
  requireInput(dispatch.artifactVersion === 1 && isDeepStrictEqual(dispatch.identity, observed.identity),
    'recovery: changed native capture identity');
  const block = nativeFinalAnswer(observed.identity, observed.task);
  const name = followup ? 'followup-final-answer.json' : 'final-answer.json';
  if (block === undefined) {
    requireInput(!existsSync(store.path(name)), 'recovery: conflicting retained final answer');
    return { observed, result: recoveryResult(observed.task.final_response) };
  }
  const answer = { version: 1, identity: observed.identity, block };
  const finalAnswer = store.retain(name, answer);
  const result = answerResult(block);
  if (process.platform === 'darwin' && !followup && !result && observed.task.status === 'completed'
    && nativeFailure(block?.text)) {
    // Keep the failure even when tool pairing cannot be established. Never
    // convert a known unsettled session to an eligible historical source.
    let settledSession = null;
    try { settledSession = settledLossSession(observed.identity, observed.task); }
    catch { /* A null settlement blocks retirement, not capture of the failure. */ }
    return { observed, finalAnswer, result, settledSession };
  }
  return { observed, finalAnswer, result };
}

function retainedResult(root, store, dispatch, returned, marker, observeTask) {
  const { observed, finalAnswer } = returned;
  requireInput(isDeepStrictEqual(dispatch.identity, observed.identity), 'recovery: changed return identity');
  if (dispatch.artifactVersion === undefined && !finalAnswer) return recoveryResult(observed.task.final_response);
  const terminal = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
  const block = nativeFinalAnswer(terminal.identity, terminal.task);
  requireInput(dispatch.artifactVersion === 1 && sameTerminalTask(observed.task, terminal.task)
    && isDeepStrictEqual(dispatch.identity, terminal.identity), 'recovery: changed native terminal or epoch');
  if (!finalAnswer && block === undefined) return recoveryResult(terminal.task.final_response);
  requireInput(block !== undefined && isDeepStrictEqual(store.json(finalAnswer), { version: 1, identity: dispatch.identity, block }),
  'recovery: changed native final answer');
  return answerResult(block);
}

// The native return is already pinned in return-captured. A process snapshot
// can outlive the lane save, but only the process list may vary on replay.
function interruptedProcessAdmission(store, name, wrapper, admission) {
  if (!existsSync(store.path(name))) return null;
  const ref = store.reference(name);
  if (ref.sha256 === sha256(JSON.stringify(admission))) return null;
  const { input, result, root } = wrapper;
  const previous = store.json(ref);
  const expected = processes => ({
    version: 1, status: 'incomplete', kind: 'incomplete-run', lane_id: input.lane_id,
    issue_number: input.issue_number, mode: input.mode, preflight_sha256: input.preflight_sha256,
    worktree: resolve(root, input.worktree), starting_head_sha: input.starting_head_sha,
    current_head_sha: result?.head_sha, branch: input.branch, changes: { staged: [], unstaged: [], untracked: [] },
    result: { present: true, valid: true, error: null }, processes, reasons: ['running-processes'],
  });
  requireInput(result && Array.isArray(previous?.processes) && previous.processes.length > 0
    && previous.processes.every(process => Number.isSafeInteger(process?.pid) && process.pid > 0
      && typeof process.command === 'string' && process.command.length > 0)
    && ref.sha256 === sha256(JSON.stringify(expected(previous.processes)))
    && (admission.status === 'accepted' || isDeepStrictEqual(admission, expected(admission.processes))),
  `recovery: conflicting retained artifact ${name}`);
  return ref;
}

function narratedRecoveryResult(raw) {
  requireInput(typeof raw === 'string' && recoveryResult(raw) === null,
    'recovery: format recovery requires a previously unparsed native return');
  const start = raw.indexOf('\n{');
  const preface = raw.slice(0, start);
  requireInput(start > 0 && Buffer.byteLength(preface, 'utf8') <= 16_384
    && preface.trim() && !/[{}]|```/u.test(preface),
  'recovery: native return does not have one unambiguous trailing JSON object');
  let result;
  try { result = JSON.parse(raw.slice(start + 1)); }
  catch { throw new WorkflowPreparationError('recovery: invalid trailing native Result JSON'); }
  requireInput(result?.result === 'completed', 'recovery: trailing native object is not a completed Result');
  return result;
}

function recoveryCandidate(root, original, contract, expected, sealedSource = false) {
  const input = original.input;
  const worktree = realpathSync(resolve(root, input.worktree));
  const common = (cwd) => realpathSync(resolve(cwd, text(cwd, 'rev-parse', '--git-common-dir')));
  requireInput(relative(root, worktree) === input.worktree && common(root) === common(worktree)
    && text(worktree, 'branch', '--show-current') === input.branch, 'recovery: checkout binding mismatch');
  const head_sha = text(worktree, 'rev-parse', 'HEAD');
  const tree_sha = text(worktree, 'rev-parse', 'HEAD^{tree}');
  git(worktree, 'merge-base', '--is-ancestor', contract.base_sha, input.starting_head_sha);
  git(worktree, 'merge-base', '--is-ancestor', input.starting_head_sha, head_sha);
  const paths = (base) => git(worktree, 'diff', '--name-only', '--no-renames', '-z', base, head_sha)
    .toString().split('\0').filter(Boolean).sort();
  const changed_files = paths(input.starting_head_sha);
  const inScope = (path) => pathSafe(path)
    && contract.scope.some((scope) => path === scope || (scope.endsWith('/') && path.startsWith(scope)))
    && !contract.non_scope.some((scope) => path === scope || (scope.endsWith('/') && path.startsWith(scope)));
  requireInput(head_sha !== input.starting_head_sha && changed_files.length > 0
    && changed_files.every(inScope) && paths(contract.base_sha).every(inScope),
  'recovery: candidate diff outside approved scope or empty');
  requireInput(text(worktree, 'status', '--porcelain=v1') === ''
    && (sealedSource ? observeImplementProcesses(worktree, root) :
      assignmentProcesses(root, input, worktree, undefined, null).processes).length === 0, 'recovery: dirty checkout or running processes');
  const candidate = { worktree, common: common(root), branch: input.branch, head_sha, tree_sha, changed_files };
  requireInput(!expected || isDeepStrictEqual(candidate, expected), 'recovery: candidate identity changed');
  requireInput(text(worktree, 'rev-parse', 'HEAD') === head_sha
    && text(worktree, 'branch', '--show-current') === input.branch
    && text(worktree, 'status', '--porcelain=v1') === '', 'recovery: observation changed');
  return candidate;
}

export function validateRecoveryCorrection(previous, current, failures, reason) {
  validatePreflight(previous);
  validatePreflight(current);
  const withoutCommands = ({ sha256: _sha, validation_requirements, ...rest }) => ({
    ...rest, validation_requirements: validation_requirements?.map((item) => {
      if (item.kind !== 'local') return item;
      const { command: _command, ...requirement } = item;
      return requirement;
    }),
  });
  requireInput(typeof reason === 'string' && reason.trim() && previous.sha256 !== current.sha256
    && isDeepStrictEqual(withoutCommands(previous), withoutCommands(current))
    && Array.isArray(previous.validation_requirements), 'recovery: not a command-only correction');
  const changed = previous.validation_requirements.filter((item, i) =>
    item.kind === 'local' && item.command !== current.validation_requirements[i].command);
  requireInput(changed.length > 0 && changed.every((item) => failures.some((failure) =>
    failure.validation === item.validation && failure.command === item.command && failure.contract_sha256 === previous.sha256
    && failure.complete && failure.exit_code > 0 && failure.signal === null)),
  'recovery: corrected command lacks independent failed execution');
}

function validateRecoveryScope(previous, current, approvedPaths, reason) {
  validatePreflight(current);
  requireInput(typeof reason === 'string' && reason.trim() && list(approvedPaths)
    && approvedPaths.length > 0 && approvedPaths.every((path) => pathSafe(path) && !path.endsWith('/'))
    && approvedPaths.every((path) => !previous.scope.some((scope) =>
      path === scope || (scope.endsWith('/') && path.startsWith(scope)))),
  'recovery: explicit new exact scope paths required');
  const stable = ({ sha256: _sha, scope: _scope, non_scope: _nonScope,
    predicted_files: _predicted, acceptance: _acceptance, ...rest }) => rest;
  requireInput(isDeepStrictEqual(stable(previous), stable(current))
    && isDeepStrictEqual(current.scope, [...previous.scope, ...approvedPaths])
    && isDeepStrictEqual(current.predicted_files, [...previous.predicted_files, ...approvedPaths])
    && isDeepStrictEqual(current.non_scope, previous.non_scope.filter((scope) =>
      !approvedPaths.some((path) => path === scope || (scope.endsWith('/') && path.startsWith(scope)))))
    && isDeepStrictEqual(current.acceptance.slice(0, previous.acceptance.length), previous.acceptance)
    && current.acceptance.length > previous.acceptance.length,
  'recovery: scope reconciliation changed unrelated contract or validation');
}

function captureRecoveryCommand(store, name, requirement, contract, candidate, managed, beforeVerification) {
  const command = requirement.command;
  const path = commandPath(command)?.join(delimiter) ?? process.env.PATH ?? '';
  const env = { ...process.env };
  for (const artifact of requirement.prerequisites.artifacts) {
    requireInput(artifactStatus(candidate.worktree, artifact).available,
      `recovery: unavailable prerequisite ${artifact.path}`);
  }
  const executables = requiredTools(requirement).map(({ name: tool }) => {
    requireInput(/^[\w.-]+$/u.test(tool), 'recovery: invalid tool name');
    const executable = executableOnPath(candidate.worktree, path.split(delimiter), tool);
    requireInput(executable, `recovery: tool unavailable ${tool} on effective PATH for ${command}`);
    return { tool, executable };
  });
  const tools = executables.map(({ tool, executable }) => {
    let version = null;
    if (['node', 'pnpm', 'npm'].includes(tool)) {
      beforeVerification?.();
      if (managed) {
        const label = `${name}-version-${tool}`;
        const receipt = managed(label, ['/usr/bin/env', `PATH=${path}`, executable, '--version']);
        requireInput(receipt.exit_code === 0 && receipt.signal === null, 'recovery: version command failed');
        version = readFileSync(store.path(`${label}.stdout`), 'utf8').trim();
      } else {
        // A probe can outlive the CLI before either command stream exists.
        if (name.startsWith('adopt-') || name.startsWith('check-')) {
          store.put(`probe-${name}-${tool}.json`, { executable, argv: ['--version'],
            head_sha: candidate.head_sha, contract_sha256: contract.sha256 });
        }
        version = execFileSync(executable, ['--version'], {
          cwd: candidate.worktree, env: { ...env, PATH: path }, encoding: 'utf8' }).trim();
      }
    }
    return { tool, executable, version };
  });
  // A pause during any version probe must stop the payload, not just publication.
  beforeVerification?.();
  let run;
  const started = performance.now();
  let settlement;
  if (managed) {
    settlement = managed(name, ['/bin/sh', '-c', command]);
    run = { status: settlement.exit_code, signal: settlement.signal };
  } else {
    const stdout = openSync(store.path(`${name}.stdout`), 'wx', 0o600);
    let stderr;
    try {
      stderr = openSync(store.path(`${name}.stderr`), 'wx', 0o600);
      run = spawnSync('/bin/sh', ['-c', command], { cwd: candidate.worktree, env, stdio: ['ignore', stdout, stderr] });
    } finally {
      closeSync(stdout);
      if (stderr !== undefined) closeSync(stderr);
    }
  }
  const complete = !run.error && (run.status !== null || run.signal !== null);
  const status = !complete ? 'incomplete' : run.signal !== null ? 'cancelled' : run.status === 0 ? 'passed' : 'failed';
  return store.put(`${name}.json`, { version: 1, command, validation: requirement.validation, path, tools,
    shell: '/bin/sh', argv: ['-c', command], runner: { executable: process.execPath, version: process.version },
    environment: Object.fromEntries(['CI', 'NODE_OPTIONS', 'GIT_PAGER', 'GH_PAGER', 'PNPM_HOME']
      .map((key) => [key, env[key] ?? null])),
    ...(managed ? { registered_settlement: settlement } : { observed_no_worktree_processes: true }),
    platform: process.platform, arch: process.arch, checkout: candidate.worktree,
    head_sha: candidate.head_sha, tree_sha: candidate.tree_sha, contract_sha256: contract.sha256,
    complete, status, exit_code: run.status, signal: run.signal,
    duration_ms: performance.now() - started, stdout: store.reference(`${name}.stdout`),
    stderr: store.reference(`${name}.stderr`) });
}

// The payload may have changed cwd after inheriting either stream. Keep a
// positive control on every inode: an empty/unavailable lsof is not settlement.
function assertClosedVerificationStreams(paths) {
  const descriptors = [];
  try {
    for (const path of paths) descriptors.push(openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW));
    const scan = spawnSync('/usr/sbin/lsof', ['-nP', '-Fp', ...paths], { encoding: 'utf8', timeout: 15_000 });
    const [pid, ...files] = scan.stdout?.trim().split('\n') ?? [];
    requireInput(!scan.error && scan.status === 0 && !scan.signal && !scan.stderr && pid === `p${process.pid}`
      && isDeepStrictEqual(files.sort(), descriptors.map(fd => `f${fd}`).sort()),
    'recovery: open verification streams or unavailable descriptor observation');
  } finally {
    for (const fd of descriptors) closeSync(fd);
  }
}

function interruptedVerification(store, contract, candidate, local, claiming) {
  const names = readdirSync(store.dir).filter(name => /^(?:probe-)?(?:check|adopt)-/u.test(name)
    && (claiming || !/^(?:probe-)?adopt-fresh-/u.test(name))).sort();
  const index = names.filter(name => /^adopt-\d+\.json$/u.test(name)).length;
  requireInput(index > 0 && index < local.length, 'recovery: expected passed prefix and one interrupted command');
  const expected = new Set();
  for (let i = 0; i <= index; i++) {
    const prefix = `adopt-${i}`;
    expected.add(`${prefix}.stdout`);
    expected.add(`${prefix}.stderr`);
    if (i < index) {
      const path = `${prefix}.json`;
      expected.add(path);
      const receipt = recoveryReceipt(store, store.reference(path), contract, candidate, local[i]);
      requireInput(receipt.exit_code === 0 && receipt.platform === 'darwin' && receipt.observed_no_worktree_processes === true,
        'recovery: cannot repeat a failed or foreign verification');
    }
    for (const { name } of requiredTools(local[i])) {
      if (!['node', 'npm', 'pnpm'].includes(name)) continue;
      const path = `probe-${prefix}-${name}.json`;
      if (!names.includes(path)) continue; // Historical captures predate probe markers.
      const probe = store.json(store.reference(path));
      requireInput(probe.head_sha === candidate.head_sha && probe.contract_sha256 === contract.sha256
        && isDeepStrictEqual(probe.argv, ['--version']), 'recovery: stale verification probe');
      expected.add(path);
    }
  }
  requireInput(isDeepStrictEqual(names, [...expected].sort()) && names.every(name => {
    const file = lstatSync(store.path(name));
    return file.isFile() && file.uid === process.geteuid() && file.nlink === 1;
  }), 'recovery: ambiguous interruption or prior re-entry');
  if (claiming) assertClosedVerificationStreams(names.filter(name => !name.endsWith('.json')).map(store.path));
  return names.map(store.reference);
}

function recoveryReceipt(store, ref, contract, candidate, requirement) {
  const receipt = store.json(ref);
  const prefix = ref.path.replace(/\.json$/u, '');
  requireInput(receipt.stdout?.path === `${prefix}.stdout` && receipt.stderr?.path === `${prefix}.stderr`,
    'recovery: mismatched command streams');
  store.read(receipt.stdout);
  store.read(receipt.stderr);
  requireInput(receipt.version === 1 && receipt.command === requirement.command && receipt.validation === requirement.validation
    && receipt.contract_sha256 === contract.sha256 && receipt.head_sha === candidate.head_sha
    && receipt.tree_sha === candidate.tree_sha && receipt.checkout === candidate.worktree
    && receipt.complete === true && Number.isSafeInteger(receipt.exit_code) && receipt.signal === null
    && receipt.status === (receipt.exit_code === 0 ? 'passed' : 'failed')
    && Number.isFinite(receipt.duration_ms) && receipt.duration_ms >= 0,
  'recovery: invalid or incomplete execution receipt');
  return receipt;
}

function verifyFailedCandidate(root, prior, contract, input) {
  const store = recoveryStore(root, prior.id);
  const original = store.json(prior.original);
  const incomplete = store.json(prior.incomplete);
  const requirement = contract.validation_requirements?.find(item =>
    item.kind === 'local' && item.validation === prior.failedValidation);
  requireInput(prior.stage === 'failure' && input.mode === 'implement' && !prior.followup &&
    !prior.correction && !prior.adoption && !prior.scopeRecovery && !prior.unstartedRestart &&
    isDeepStrictEqual(original, { input, contract }) && prior.candidate &&
    prior.candidate.head_sha === incomplete.current_head_sha && requirement &&
    isDeepStrictEqual(incomplete.reasons, ['missing-result']) && store.json(prior.returned).result === null,
  'adoption: expected the original settled candidate without a Result');
  const identity = store.json(prior.dispatch).identity;
  const returned = store.json(prior.returned).observed;
  requireInput(isDeepStrictEqual(identity, returned.identity), 'adoption: failed candidate lineage changed');
  const source = process.platform === 'linux' && identity.sessionPath
    ? sealedFailureSource(root, input, identity, returned.task) : null;
  const candidate = recoveryCandidate(root, original, contract, prior.candidate, Boolean(source));
  const receipt = recoveryReceipt(store, prior.failure, contract, candidate, requirement);
  requireInput(receipt.status === 'failed' && receipt.exit_code !== 0, 'adoption: expected a failed local check');
  return { identity, source };
}

// This exclusion never extracts a Result. Even malformed object/array
// fragments or code fences require diagnosis, not a fresh loss handoff.
function missingPayload(store, returned) {
  const raw = retainedText(store, returned);
  if (raw == null || raw === '') return true;
  if (typeof raw !== 'string' || /[{}[\]]|```|~~~/u.test(raw)) return false;
  try {
    JSON.parse(raw);
    return false;
  } catch {
    return true;
  }
}

function retainedText(store, returned) {
  return returned.finalAnswer ? store.json(returned.finalAnswer).block?.text : returned.observed.task.final_response;
}

// A null parser result alone cannot distinguish an intentional failure from
// prose, malformed JSON or a lost answer. Never open worker-supplied paths.
function nativeFailure(raw) {
  try {
    const failure = JSON.parse(raw);
    return failure?.result === null ? failure : null;
  } catch { return null; }
}

function verifyNativeFailure(raw, input, candidate, checkpoint, report) {
  const reason = 'adoption: malformed or unrelated native failure';
  const failure = nativeFailure(raw);
  requireInput(failure && failure.issue_number === input.issue_number
    && failure.head_sha === candidate.head_sha && failure.tree_sha === candidate.tree_sha
    && typeof failure.evidence?.directory === 'string' && isAbsolute(failure.evidence.directory), reason);
  const common = ['result', 'status', 'kind', 'issue_number', 'head_sha', 'tree_sha', 'evidence', 'passed'];
  const { evidence } = failure;
  const detailed = failure.status === 'failed' && failure.kind === 'local-verification-failure';
  for (const [key, expected] of [['checkpoint', checkpoint], ['preflight_sha256', input.preflight_sha256]]) {
    if (detailed || Object.hasOwn(failure, key)) {
      requireInput(failure[key] === expected, reason);
      common.push(key);
    }
  }
  if (detailed) {
    exact(failure, [...common, 'worktree_clean_after_close', 'candidate_preserved', 'failed_command',
      'failures', 'node_suite'], reason);
    const command = failure.failed_command;
    exact(command, ['command', 'terminal_session', 'started_at', 'closed_at', 'exit_code', 'signal',
      'failed_step', 'tests_passed', 'tests_failed'], reason);
    const logs = ['failed_stdout', 'failed_stderr', 'command_lifecycle', 'final_identity'];
    exact(evidence, ['directory', ...logs], reason);
    requireInput(failure.worktree_clean_after_close === true && failure.candidate_preserved === true
      && command.signal === null && /^bash_\d+$/u.test(command.terminal_session)
      && Date.parse(command.closed_at) >= Date.parse(command.started_at)
      && Number.isSafeInteger(command.tests_passed) && command.tests_passed >= 0
      && Number.isSafeInteger(command.tests_failed) && command.tests_failed > 0
      && list([command.failed_step, failure.node_suite]) && list(failure.passed)
      && Array.isArray(failure.failures) && failure.failures.every(item =>
        Number.isSafeInteger(item?.test_count) && item.test_count > 0 &&
        (item.kind === 'input-preparation' ? item.fix_back_eligible === false && list([item.evidence])
          : item.kind === 'test-assertion-failure' && item.candidate_attribution === 'unverified'
            && list([item.location, item.test]) && Number.isSafeInteger(item.expected_status)
            && Number.isSafeInteger(item.actual_status) && item.expected_status !== item.actual_status))
      && failure.failures.reduce((total, item) => total + item.test_count, 0) === command.tests_failed
      && list(logs.map(key => evidence[key])) && logs.every(key => dirname(evidence[key]) === evidence.directory), reason);
  } else {
    exact(failure, [...common, 'fix_back_eligible', 'worktree_clean', 'command', 'exit_code', 'failure', 'disposition'], reason);
    exact(evidence, ['directory', 'files'], reason);
    requireInput(failure.status === 'blocked' && failure.kind === 'local-failure'
      && failure.fix_back_eligible === false && failure.worktree_clean === true
      && list([failure.failure, failure.passed, failure.disposition])
      && list(evidence.files) && evidence.files.every(pathSafe)
      && ['.close', '.stdout', '.stderr'].every(suffix => evidence.files.some(file => file.endsWith(suffix))), reason);
  }
  const failed = detailed ? failure.failed_command : failure;
  requireInput(!report.upstream || !detailed, 'adoption: upstream diagnosis requires a blocked local failure');
  requireInput(failed.exit_code === report.failure.exit_code && typeof failed.command === 'string'
    && (failed.command === report.command || commandPath(report.command, failed.command)), reason);
}

// Lead-approved diagnostics are evidence for a handoff only, never gate receipts.
function verifyRemediation(root, report, approval, contract, identity, candidate, input) {
  exact(report, ['task_id', 'head_sha', 'contract_sha256', 'validation', 'command', 'diagnosis', 'remedy',
    'failure', report.upstream ? 'upstream' : 'proof'], 'adoption: remediation');
  requireInput(approval === sha256(JSON.stringify(report)), 'adoption: explicit remediation approval required');
  const { failure, proof } = report;
  requireInput(report.task_id === identity.id && report.head_sha === candidate.head_sha
    && report.contract_sha256 === contract.sha256 && list([report.diagnosis, report.remedy])
    && contract.validation_requirements.some(item => item.kind === 'local'
      && item.validation === report.validation && item.command === report.command),
  'adoption: remediation must diagnose the original local validation at this task and head');
  for (const observation of report.upstream ? [failure] : [failure, proof]) {
    exact(observation, ['exit_code', 'duration_ms', 'log'], 'adoption: remediation measurement');
    requireInput(Number.isFinite(observation.duration_ms) && observation.duration_ms > 0
      && readPreparationArtifact(root, observation.log, 'adoption: remediation log', candidate.worktree).toString().trim(),
    'adoption: missing measured remediation evidence');
  }
  requireInput(Number.isSafeInteger(failure.exit_code) && failure.exit_code > 0 && failure.exit_code < 128,
    'adoption: remediation requires an original failure');
  if (report.upstream) {
    exact(report.upstream, ['repair', 'paths', 'diagnostic'], 'adoption: upstream evidence');
    const { repair, paths, diagnostic } = report.upstream;
    requireInput(diagnostic.sha256 !== failure.log.sha256 &&
      readPreparationArtifact(root, diagnostic, 'adoption: upstream diagnostic', candidate.worktree).toString().trim(),
    'adoption: separate upstream diagnostic required');
    requireInput(commit(repair) && list(paths), 'adoption: invalid upstream repair or paths');
    verifyUpstreamRepair(root, input, repair, candidate.head_sha, paths);
    return;
  }
  requireInput(proof.exit_code === 0 && failure.log.sha256 !== proof.log.sha256,
  'adoption: remediation requires separate failure and successful diagnostic evidence');
}

// A missing runtime pair cannot certify any work. An independently settled,
// explicitly retired failure is only the source of a new, fully verified run.
function retiredFailure(root, prior, store, dispatch, returned, marker, approval, retirement, wait) {
  const { identity } = dispatch;
  const { task, header } = returned.observed;
  const { agentDir, lead } = recoveryHost(root);
  const native = recoveryNativeStore(agentDir, root);
  const { settlement } = retirement;
  exact(retirement, ['approval', 'settlement'], 'adoption: retirement');
  const predecessor = sha256(JSON.stringify(prior));
  requireInput(retirement.approval === sha256(JSON.stringify({ predecessor, remediation: approval,
    wait: wait ?? null, settlement })) && settlement.path.startsWith('.omo/')
    && readPreparationArtifact(root, settlement, 'adoption: retirement assessment', resolve(root, prior.binding.worktree))
      .toString().trim(), 'adoption: separate retirement approval and assessment required');
  requireInput(/^st_[a-f0-9]+$/u.test(identity.id) && identity.parent === lead.id
    && dirname(identity.sessionPath) === resolve(native, 'children', identity.id, 'sessions', identity.id)
    && absent(resolve(native, 'tasks', `${identity.id}.json`)) && absent(identity.sessionPath),
  'adoption: retirement requires both native sources absent');
  const answer = store.json(returned.finalAnswer);
  const signature = JSON.parse(answer.block.textSignature);
  requireInput((!Object.hasOwn(returned, 'settledSession') || digest(returned.settledSession))
    && prior.original.path === 'original.json' && prior.dispatch.path === 'dispatch.json'
    && prior.returned.path === 'return.json' && prior.incomplete.path === 'incomplete.json'
    && returned.finalAnswer.path === 'final-answer.json'
    && isDeepStrictEqual(store.json(prior.original).contract, store.json(store.reference('original-contract.json')))
    && isDeepStrictEqual(dispatch.header, header) && header.id === identity.child
    && header.spawnedBy.taskId === identity.id && header.spawnedBy.parentSessionId === lead.id
    && header.spawnedBy.rootSessionId === lead.id && isDeepStrictEqual(identity, returned.observed.identity)
    && [dispatch.task, task].every(record => record.task_id === identity.id && record.child_session_id === identity.child
      && record.parent_session_id === lead.id && record.root_session_id === lead.id
      && record.agent_type === 'fluo-issue-implementer' && record.background_mode === 'background'
      && list(record.tool_allow) && record.tool_allow.length && record.tool_allow.every(name => ['read', 'bash', 'apply_patch'].includes(name))
      && record.run_start_epoch === identity.epoch && record.notification.run_epoch === identity.epoch
      && record.host_session.session_path === identity.sessionPath && record.spawn_spec.cwd === root
      && sha256(record.spawn_spec.prompt) === identity.prompt_sha256 && record.spawn_spec.prompt.split('\n').includes(marker))
    && Number.isFinite(Date.parse(task.terminal_at)) && answer.version === 1 && isDeepStrictEqual(answer.identity, identity)
    && answer.block.type === 'text' && signature.v === 1 && signature.id && signature.phase === 'final_answer'
    && answer.block.text === task.final_response && answerResult(answer.block) === null,
  'adoption: inconsistent retired failure');
}

function verifyLostCandidate(root, prior, contract, input, checkpoint, observeTask, remediation, approval,
  { beforeWork = true, retirement, waitSession } = {}) {
  requireInput(prior?.stage === 'incomplete' && input.mode === 'implement' && input.existing_pr === null
    && isDeepStrictEqual(prior.binding, input) && contract.validation_requirements?.some(item => item.kind === 'local'),
  'adoption: verification-only requires an original implementation with local checks and no PR');
  const retry = remediation !== undefined;
  if (retry) {
    requireInput(process.platform === 'darwin' && digest(prior.adoption)
      && input.starting_head_sha === contract.base_sha, 'adoption: remediation requires a first macOS adoption');
    requireInput(prior.adoption === checkpoint, 'adoption: remediation candidate changed');
  }
  exact(prior, ['id', 'original', 'binding', 'stage', 'dispatch', 'returned', 'incomplete', ...(retry ? ['adoption'] : [])],
    'adoption: expected first settled implementation');
  const store = recoveryStore(root, prior.id);
  const original = store.json(prior.original);
  const dispatch = store.json(prior.dispatch);
  const { identity } = dispatch;
  const returned = store.json(prior.returned);
  const admission = store.json(prior.incomplete);
  const marker = `Fluo recovery dispatch: ${prior.id}:${prior.original.sha256}:${JSON.stringify(original)}`;
  if (retirement) {
    requireInput(retry, 'adoption: retirement requires remediation');
    retiredFailure(root, prior, store, dispatch, returned, marker, approval, retirement, waitSession);
  }
  const terminal = retirement ? returned.observed : observeTask(root, identity.id, marker, identity);
  requireInput(dispatch.artifactVersion === 1 && dispatch.task.status === 'running'
    && dispatch.task.notification?.run_epoch === identity.epoch && identity.parent === recoveryHost(root).lead.id
    && dispatch.task.spawn_spec.prompt.split('\n').filter(line => line.startsWith('Fluo recovery dispatch:')).length === 1
    && isDeepStrictEqual(original, { input, contract }) && isDeepStrictEqual(terminal.identity, identity)
    && sameTerminalTask(returned.observed.task, terminal.task)
    && ['completed', 'interrupted', 'error'].includes(terminal.task.status)
    && returned.result === null && (retirement || retainedResult(root, store, dispatch, returned, marker, observeTask) === null)
    && (retry ? terminal.task.status === 'completed'
      : missingPayload(store, returned))
    && admission.kind === 'incomplete-run' && admission.result.present === false
    && isDeepStrictEqual(admission.reasons, ['missing-result']) && isDeepStrictEqual(admission.processes, [])
    && isDeepStrictEqual(admission.changes, { staged: [], unstaged: [], untracked: [] }),
  retry ? 'adoption: expected authenticated intentional null' : 'adoption: expected authenticated terminal loss without a Result');
  const session_sha256 = retirement ? null : settledLossSession(identity, terminal.task);
  if (!retirement && returned.settledSession) requireInput(returned.settledSession === session_sha256,
    'adoption: settled session changed after capture');
  const source = process.platform === 'linux' ? sealedLossSource(root, input, identity) : null;
  const head = admission.current_head_sha;
  let candidate;
  if (beforeWork || !remediation?.upstream) {
    const snapshot = verifyAdoption(root, input, contract, checkpoint);
    candidate = recoveryCandidate(root, original, contract, undefined, Boolean(source));
    requireInput(!snapshot.dirty && candidate.head_sha === head && candidate.head_sha === snapshot.head,
      'adoption: lost candidate changed');
  } else {
    // After binding, the checkout may contain the merge. Authenticate its first
    // parent here; observeImplementResult checks both parents and the raw delta.
    requireInput(commit(head), 'adoption: missing original head');
    candidate = { worktree: realpathSync(resolve(root, input.worktree)), head_sha: head,
      tree_sha: text(root, '--no-replace-objects', 'rev-parse', `${head}^{tree}`) };
  }
  if (retry) {
    verifyRemediation(root, remediation, approval, contract, identity, candidate, input);
    verifyNativeFailure(retainedText(store, returned), input, candidate, checkpoint, remediation);
    if (remediation.upstream) return { identity, failedHead: head, repair: remediation.upstream.repair,
      remediation, approval, session_sha256, predecessor: sha256(JSON.stringify(prior)) };
  }
  return { identity, candidate, checkpoint, source, session_sha256,
    ...(retry ? { remediation, approval } : {}),
    predecessor: sha256(JSON.stringify(prior)) };
}

// Only a first, unmanaged adoption with an admitted Result can take this
// handoff. In particular it never consumes the missing-Result failure path.
function verifyFailedAdoption(root, prior, contract, input, repair, observeTask, beforeWork) {
  requireInput(process.platform === 'darwin' && commit(repair) && prior?.stage === 'adoption-failed'
    && digest(prior.adoption) && input.mode === 'implement' && input.existing_pr === null
    && input.starting_head_sha === contract.base_sha && isDeepStrictEqual(prior.binding, input),
  'adoption: expected an upstream repair for a settled macOS implementation');
  exact(prior, ['id', 'original', 'binding', 'stage', 'adoption', 'dispatch', 'returned', 'incomplete',
    ...(Object.hasOwn(prior, 'admissionObservations') ? ['admissionObservations'] : []), 'adoptionChecks'],
  'adoption: expected first failed adoption');
  const store = recoveryStore(root, prior.id);
  const original = store.json(prior.original);
  const dispatch = store.json(prior.dispatch);
  const { observed, result } = store.json(prior.returned);
  const { identity } = dispatch;
  const marker = `Fluo recovery dispatch: ${prior.id}:${prior.original.sha256}:${JSON.stringify(original)}`;
  const terminal = observeTask(root, identity.id, marker, identity);
  requireInput(isDeepStrictEqual(original, { input, contract }) && dispatch.task.status === 'running'
    && terminal.task.status === 'completed' && isDeepStrictEqual(terminal.identity, identity)
    && isDeepStrictEqual(observed.identity, identity) && sameTerminalTask(observed.task, terminal.task)
    && !verifyManagedReturn({ native: identity }, terminal.task)
    && isDeepStrictEqual(retainedResult(root, store, dispatch, store.json(prior.returned), marker, observeTask), result),
  'adoption: changed terminal Result or original assignment');
  assertIssueImplementResult(input, result);
  const admissions = [prior.incomplete, ...(prior.admissionObservations ?? [])].map(store.json);
  requireInput(admissions.slice(0, -1).every(item => item.kind === 'incomplete-run'
    && item.status === 'incomplete' && item.result.valid === true && item.current_head_sha === result.head_sha
    && isDeepStrictEqual(item.reasons, ['running-processes']))
    && isDeepStrictEqual(admissions.at(-1), { status: 'accepted', kind: 'implement-result', result }),
  'adoption: missing original accepted admission');
  const worktree = resolve(root, input.worktree);
  const candidate = { worktree, head_sha: result.head_sha,
    tree_sha: text(root, '--no-replace-objects', 'rev-parse', `${result.head_sha}^{tree}`) };
  const local = contract.validation_requirements?.filter(item => item.kind === 'local');
  const checks = prior.adoptionChecks;
  requireInput(Array.isArray(checks) && checks.length && checks.length <= local?.length,
    'adoption: missing validation evidence');
  for (const [index, ref] of checks.entries()) {
    const requirement = local[index];
    const receipt = recoveryReceipt(store, ref, contract, candidate, requirement);
    const last = index === checks.length - 1;
    requireInput(ref.path === `adopt-${index}.json` && receipt.observed_no_worktree_processes === true
      && receipt.platform === 'darwin' && receipt.exit_code === (last ? 1 : 0),
    'adoption: expected passed prefix and failed Node check');
    if (last) {
      requireInput(requirement.command === 'pnpm test:node' || commandPath(requirement.command, 'pnpm test:node'),
        'adoption: expected original Node suite');
      verifyUpstreamRepair(root, input, repair, result.head_sha, nodeFailureLocations(store.read(receipt.stdout).toString()));
    }
  }
  if (beforeWork) {
    const admission = observeImplementResult({ version: 1, stage: 'implement-result', root,
      accepted_contract_path: store.path('original-contract.json'), input, contract, result });
    requireInput(admission.status === 'accepted', 'adoption: expected clean settled original candidate');
  }
  return { repair, identity, failedHead: result.head_sha, predecessor: sha256(JSON.stringify(prior)) };
}

function verifyUpstreamRepair(root, input, repair, failedHead, failures) {
  const gitText = (...args) => text(root, '--no-replace-objects', ...args);
  gitText('merge-base', '--is-ancestor', repair, `refs/remotes/origin/${input.base_branch}`);
  requireInput(repair !== input.starting_head_sha &&
    gitText('merge-base', '--all', failedHead, repair) === input.starting_head_sha,
  'adoption: upstream repair must advance the original base independently');
  const changed = gitText('diff', '--name-only', '--no-renames', '--diff-filter=M', '-z', `${repair}^`, repair).split('\0');
  requireInput(failures.length && failures.every(path => pathSafe(path) && changed.includes(path)),
  'adoption: upstream repair must modify every failing Node test file or approved diagnostic path');
}

/** Called only by the lead CLI under the lane lock; the observer argument is
 * an in-process test seam, never a CLI option or imported production receipt. */
function unstartedProof(root, prior, original) {
  const unbound = prior.stage === 'open';
  requireInput(process.platform === 'linux' && (unbound || prior.stage === 'return-pending') && !prior.history &&
    !prior.followup && !prior.adoption && !prior.transportRestart && !prior.unstartedRestart &&
    !prior.correction && !prior.scopeRecovery && !prior.incomplete && original.input.mode === 'implement' &&
    original.input.existing_pr === null && isDeepStrictEqual(prior.binding, original.input),
  'recovery: expected a first unstarted managed implementation');
  const store = recoveryStore(root, prior.id);
  const marker = `Fluo recovery dispatch: ${prior.id}:${prior.original.sha256}:${JSON.stringify(original)}`;
  requireInput(isDeepStrictEqual(store.json(prior.original), original), 'recovery: changed original assignment');
  if (unbound) {
    requireInput(!prior.dispatch && !prior.returned && !prior.observationFailures &&
      isDeepStrictEqual(readdirSync(store.dir), ['original.json']), 'recovery: unexpected unbound evidence');
    const candidate = observeUnboundTerminal(root, marker);
    const { identity, task } = observeRecoveryTask(root, candidate.task_id, marker, null, false, 'retire');
    requireInput(identity.epoch === candidate.epoch && task.terminal_at === candidate.terminal_at &&
      task.spawn_spec.prompt.split('\n').includes(managedMarker(original.input)) &&
      realpathSync(candidate.path) === resolve(recoveryNativeStore(recoveryHost(root).agentDir, root),
        'tasks', `${identity.id}.json`), 'recovery: wrong reservation task');
    return { identity, terminal_at: task.terminal_at, archive: reservedArchive(root, original.input, identity, task) };
  }
  requireInput(prior.observationFailures?.length === 1, 'recovery: expected one observation failure');
  const diagnostic = store.json(prior.observationFailures[0]);
  const reserved = diagnostic.error === 'workflow-preparation: managed execution: prospective managed enrollment required';
  requireInput(diagnostic.status === 'blocked' && diagnostic.kind === 'input-preparation' &&
    diagnostic.fix_back_eligible === false && (reserved ||
    ['native return unavailable', 'native/producer coverage mismatch'].some(reason =>
      diagnostic.error === `workflow-preparation: implement result: observation/binding failed: managed execution: ${reason}`)),
  'recovery: unrelated observation failure');
  const { identity } = store.json(prior.dispatch);
  const returned = store.json(prior.returned);
  const terminal = observeRecoveryTask(root, identity.id, marker, identity);
  requireInput(recoveryHost(root).lead.id === identity.parent && isDeepStrictEqual(returned.observed.identity, identity) &&
    returned.result === null && recoveryResult(terminal.task.final_response) === null &&
    sameTerminalTask(returned.observed.task, terminal.task), 'recovery: changed unstarted terminal or assignment');
  if (reserved) {
    requireInput(observeUnboundTerminal(root, marker).task_id === identity.id &&
      terminal.task.spawn_spec.prompt.split('\n').includes(managedMarker(original.input)),
    'recovery: ambiguous reservation or missing managed marker');
    return { identity, archive: reservedArchive(root, original.input, identity, terminal.task) };
  }
  return { identity, archive: unstartedArchive(root, original.input, identity, terminal.task) };
}

export function checkUnstartedPredecessor(root, state, replacement, checkpoint) {
  const store = recoveryStore(root, state.id);
  const original = store.json(state.original);
  const proof = store.json(state.unstartedRestart);
  requireInput(state.history?.length === 1 && isDeepStrictEqual(proof.source, unstartedProof(root, state.history[0], original)) &&
    (!checkpoint || isDeepStrictEqual(checkpoint, proof.checkpoint)) &&
    (!replacement || (replacement.id !== proof.source.identity.id && replacement.child !== proof.source.identity.child &&
      replacement.parent === proof.source.identity.parent)), 'recovery: unstarted predecessor changed or reused');
  requireInput(!observeImplementProcesses(resolve(root, original.input.worktree), root).length,
    'recovery: unstarted worktree still in use');
}

// A rejected wait is not a verification attempt. Keep its native identity
// and every prior receipt; never extend this to an executed command.
function verifyWaitFailure(root, failed, accepted, input, checkpoint, session, observeTask, earlier) {
  requireInput(process.platform === 'darwin' && digest(session) && failed?.stage === 'incomplete'
    && failed.adoption === checkpoint && isDeepStrictEqual(failed.binding, input), 'adoption: invalid wait replacement');
  exact(failed, ['id', 'original', 'binding', 'stage', 'adoption', 'verificationOnly', 'dispatch', 'returned', 'incomplete'],
    'adoption: expected one unstarted verification wait');
  const store = recoveryStore(root, failed.id);
  const proof = store.json(failed.verificationOnly);
  const original = store.json(failed.original);
  const dispatch = store.json(failed.dispatch);
  const returned = store.json(failed.returned);
  const admission = store.json(failed.incomplete);
  const marker = `Fluo recovery dispatch: ${failed.id}:${failed.original.sha256}:${JSON.stringify(original)}`;
  const { identity } = dispatch;
  const { task } = returned.observed;
  requireInput(proof.remediation && isDeepStrictEqual(original, { input, contract: accepted, ...earlier,
    checkpoint, verificationOnly: proof.candidate }) && dispatch.artifactVersion === 1
    && identity.parent === recoveryHost(root).lead.id && task.status === 'completed'
    && returned.result === null && retainedResult(root, store, dispatch, returned, marker, observeTask) === null
    && admission.current_head_sha === proof.candidate.head_sha && admission.result.present === false
    && isDeepStrictEqual(admission.reasons, ['missing-result']) && isDeepStrictEqual(admission.processes, [])
    && isDeepStrictEqual(admission.changes, { staged: [], unstaged: [], untracked: [] })
    && sha256(readFileSync(identity.sessionPath)) === session, 'adoption: changed wait failure evidence');
  const reason = verifyUnreleasedWait(root, input, identity, task, marker, session);
  return { proof, identity, reason };
}

function verifyWaitHistory(root, history, contract, input, checkpoint, sessions, retirement, observeTask) {
  const waits = history.slice(1);
  requireInput(sessions.length && sessions.length === waits.length && list(sessions), 'adoption: invalid wait history');
  const records = waits.map((failed, index) => verifyWaitFailure(root, failed, contract, input, checkpoint,
    sessions[index], observeTask, index ? { waitSession: sessions[index - 1], ...(retirement ? { retirement } : {}) } : {}));
  const proof = retirement ? { ...records[0].proof, session_sha256: null } : records[0].proof;
  const identities = records.map(record => record.identity);
  requireInput(list(records.map(record => record.reason)) && list(identities.map(identity => identity.id))
    && list(identities.map(identity => identity.child)) && records.slice(1).every(record => isDeepStrictEqual(record.proof, proof)),
  'adoption: repeated or changed wait evidence');
  return { proof, identities };
}

/** @param {(index: number) => void} [beforeVerification] Synchronously revalidate the reservation before each local check. */
export function recoveryStep(root, accepted, state, action, argument, observeTask = observeRecoveryTask, returnObservation, beforeVerification) {
  try {
    root = realpathSync(root);
    validatePreflight(accepted);
    if (action === 'open' || action === 'restart-unbound' || action === 'adopt') {
      const adoption = action === 'adopt' ? argument.checkpoint : undefined;
      let provenance;
      let failedCandidate;
      let verificationOnly;
      let baseline;
      let waitFailure;
      const retirement = action === 'adopt' ? argument.retirement : undefined;
      if (action === 'adopt') {
        requireInput(digest(adoption), 'adoption: missing checkpoint');
        if (argument.replaceWait !== undefined) {
          requireInput(state?.history?.length && !argument.verificationOnly && !argument.remediation &&
            !argument.approval && !argument.upstreamRepair && !argument.historical, 'adoption: incompatible wait replacement');
          const { history, ...failed } = state;
          // Legacy handoffs retained one digest. New handoffs seal the full
          // inventory and are never eligible for another replacement.
          const prior = recoveryStore(root, failed.id).json(failed.original);
          requireInput(!prior.waitSessions, 'adoption: wait handoff already used');
          const sessions = [...(prior.waitSession ? [prior.waitSession] : []), argument.replaceWait];
          const runs = [...history, failed];
          const { proof } = verifyWaitHistory(root, runs, accepted, argument.wrapper.input, adoption, sessions, retirement, observeTask);
          waitFailure = { runs, sessions };
          state = history[0];
          argument = { ...argument, remediation: proof.remediation, approval: proof.approval };
        }
        requireInput(!state?.verificationOnly, 'adoption: verification-only handoff already used');
        requireInput(!state?.baseline && !state?.history?.some(item => item.stage === 'adoption-failed' || item.baseline),
          'adoption: upstream repair already handed off');
        requireInput(!state?.failedCandidate && !state?.history?.some(previous =>
          previous.stage === 'failure' || previous.failedCandidate), 'adoption: failed candidate already handed off');
        if (argument.remediation !== undefined || argument.approval !== undefined ||
          (process.platform === 'darwin' && state?.adoption && state.binding.mode === 'implement'
            && ['incomplete', 'return-pending'].includes(state.stage))) {
          requireInput(argument.remediation && !argument.verificationOnly && !argument.historical
            && argument.upstreamRepair === undefined, 'adoption: separate approved remediation required');
          const proof = verifyLostCandidate(root, state, accepted, argument.wrapper.input, adoption, observeTask,
            argument.remediation, argument.approval, { retirement, waitSession: waitFailure?.sessions[0] });
          if (proof.repair) baseline = proof;
          else verificationOnly = proof;
        } else if (argument.verificationOnly) {
          requireInput(argument.verificationOnly === true && !argument.historical && !argument.upstreamRepair,
            'adoption: incompatible verification-only options');
          verificationOnly = verifyLostCandidate(root, state, accepted, argument.wrapper.input, adoption, observeTask);
        }
        if (state?.stage === 'adoption-failed' || argument.upstreamRepair !== undefined) {
          requireInput(!argument.historical, 'adoption: unexpected historical producer');
          baseline = verifyFailedAdoption(root, state, accepted, argument.wrapper.input, argument.upstreamRepair, observeTask, true);
        }
        if (argument.historical) {
          requireInput(process.platform === 'linux' && state?.dispatch && !state.followup && state.stage === 'return-pending'
            && !text(resolve(root, argument.wrapper.input.worktree), 'status', '--porcelain'), 'adoption: expected clean historical candidate');
          const prior = recoveryStore(root, state.id);
          const native = prior.json(state.dispatch).identity;
          provenance = { native, ...historicalProducer(root, state.binding, native) };
          requireInput(provenance.producer.root !== realpathSync(fileURLToPath(new URL('../../../../', import.meta.url))),
            'adoption: independent producer required');
        }
        argument = argument.wrapper;
        if (state && state.stage !== 'recorded' && !baseline && !retirement) {
          requireInput(['incomplete', 'return-pending', 'followup-incomplete', 'followup-return-pending', 'failure'].includes(state.stage),
            'adoption: capture the terminal return first');
          if (state.stage === 'failure') failedCandidate = verifyFailedCandidate(root, state, accepted, argument.input);
          const prior = recoveryStore(root, state.id);
          const previous = prior.json(state.followupDispatch ?? state.dispatch);
          const ref = state.followupDispatch ? state.followup : state.original;
          const marker = `Fluo recovery dispatch: ${state.id}:${ref.sha256}:${JSON.stringify(prior.json(ref))}`;
          const terminal = observeTask(root, previous.identity.id, marker, previous.identity);
          requireInput(isDeepStrictEqual(terminal.identity, previous.identity)
            && isDeepStrictEqual(prior.json(state.followupReturn ?? state.returned).observed.identity, previous.identity)
            && isDeepStrictEqual(state.binding, argument.input), 'adoption: previous assignment changed');
        }
      }
      const restarting = action === 'restart-unbound';
      requireInput((restarting ? state?.stage === 'open' : adoption || !state || state.stage === 'recorded')
        && isDeepStrictEqual(argument.contract, accepted)
        && realpathSync(argument.root) === root, 'recovery: already registered or unaccepted assignment');
      const prepared = prepareImplement(argument, undefined, adoption);
      if (adoption) requireInput(!observeImplementProcesses(resolve(root, prepared.input.worktree), root).length,
        'adoption: worktree still in use');
      let retired;
      if (restarting) {
        const prior = recoveryStore(root, state.id);
        const original = prior.json(state.original);
        requireInput(isDeepStrictEqual(original, { input: prepared.input, contract: accepted })
          && isDeepStrictEqual(state.binding, original.input) && original.input.mode === 'implement'
          && !state.dispatch && !state.followup
          && readdirSync(prior.dir).every((name) => ['original.json', 'abandonment.json'].includes(name)),
        'recovery: unbound original assignment changed or already has dispatch evidence');
        const marker = `Fluo recovery dispatch: ${state.id}:${state.original.sha256}:${JSON.stringify(original)}`;
        const native = observeUnboundTerminal(root, marker);
        requireInput(!pendingManagedDispatch(root, prepared.input),
          'recovery: reserved managed assignment requires restart-unstarted with checkpoint and assignment file');
        const admission = prepareImplementResult({ ...argument, stage: 'implement-result', result: null });
        requireInput(admission.status === 'incomplete'
          && isDeepStrictEqual(admission.reasons, ['missing-result', 'unchanged-head']),
        'recovery: unbound assignment is not settled and unchanged');
        requireInput(isDeepStrictEqual(observeUnboundTerminal(root, marker), native),
          'recovery: unbound native terminal observation changed');
        const evidence = { kind: 'unbound-abandonment', native, admission };
        const abandonment = existsSync(prior.path('abandonment.json'))
          ? prior.reference('abandonment.json') : prior.put('abandonment.json', evidence);
        requireInput(isDeepStrictEqual(prior.json(abandonment), evidence),
          'recovery: unbound abandonment evidence changed');
        retired = { stage: 'abandoned', abandonment };
      }
      const id = randomBytes(16).toString('hex');
      recoveryDirectory(root, id, true);
      const store = recoveryStore(root, id);
      const original = store.put('original.json', { input: prepared.input, contract: accepted,
        ...(retirement ? { retirement } : {}),
        ...(waitFailure ? { waitSessions: waitFailure.sessions } : {}),
        ...(baseline?.remediation ? { upstreamApproval: baseline.approval } : {}),
        ...(verificationOnly ? { verificationOnly: verificationOnly.candidate, checkpoint: adoption } : {}) });
      const { history = [], ...previous } = state ?? {};
      const execution = (adoption ? process.platform === 'linux' : pendingManagedDispatch(root, prepared.input))
        ? { execution: { profile: 'managed-linux', marker: managedMarker(prepared.input) } } : {};
      return { state: { id, original, binding: prepared.input, stage: 'open',
        ...(adoption ? { adoption } : {}),
        ...(provenance ? { provenance } : {}),
        ...(failedCandidate ? { failedCandidate } : {}),
        ...(verificationOnly ? { verificationOnly: store.put('verification-only.json', verificationOnly) } : {}),
        ...(baseline ? { baseline: store.put('baseline.json', { ...baseline, adoption }) } : {}),
        ...(state ? { history: waitFailure?.runs ?? [...history, { ...previous, ...retired }] } : {}) },
        output: { ...prepared, ...execution, ...(adoption ? { adoption, revalidate: accepted.validation } : {}),
          ...(verificationOnly ? { verificationOnly: verificationOnly.candidate } : {}),
          ...(baseline ? { upstreamRepair: baseline.repair, failedHead: baseline.failedHead } : {}),
          marker: `Fluo recovery dispatch: ${id}:${original.sha256}:${JSON.stringify(store.json(original))}` } };
    }
    requireInput(state && typeof state.id === 'string', 'recovery: no prospective run');
    const store = recoveryStore(root, state.id);
    const original = store.json(state.original);
    const failedPredecessor = state.adoption && state.history?.at(-1);
    const baseline = state.baseline && store.json(state.baseline);
    let unreleased;
    const checkFailedSource = () => {
      if (state.verificationOnly || original.verificationOnly) {
        const proof = store.json(state.verificationOnly);
        const sessions = original.waitSessions ?? (original.waitSession ? [original.waitSession] : []);
        if (sessions.length) {
          unreleased = verifyWaitHistory(root, state.history, accepted, original.input, state.adoption,
            sessions, original.retirement, observeTask);
          requireInput(isDeepStrictEqual(unreleased.proof, proof), 'adoption: changed wait predecessor');
        }
        requireInput((unreleased || state.history?.length === 1) && original.checkpoint === state.adoption
          && isDeepStrictEqual(original.verificationOnly, proof.candidate)
          && isDeepStrictEqual(proof, verifyLostCandidate(root, state.history[0], accepted, original.input,
            state.adoption, observeTask, proof.remediation, proof.approval,
            { retirement: original.retirement, waitSession: sessions[0] })), 'adoption: verification-only proof changed');
      }
      if (baseline || original.upstreamApproval || failedPredecessor?.stage === 'adoption-failed') {
        requireInput(baseline && state.history?.length === 1 && digest(state.adoption)
          && original.upstreamApproval === baseline.approval, 'adoption: missing or changed upstream approval');
        const proof = original.upstreamApproval
          ? verifyLostCandidate(root, failedPredecessor, accepted, original.input, state.adoption, observeTask,
            baseline.remediation, baseline.approval, { retirement: original.retirement, beforeWork: action === 'bind' })
          : verifyFailedAdoption(root, failedPredecessor, accepted, original.input, baseline.repair, observeTask, action === 'bind');
        requireInput(isDeepStrictEqual(baseline, { adoption: state.adoption, ...proof }),
        'adoption: failed adoption evidence changed');
      }
      if ((baseline || state.verificationOnly) && state.returned) {
        const dispatch = store.json(state.dispatch);
        const returned = store.json(state.returned);
        const marker = `Fluo recovery dispatch: ${state.id}:${state.original.sha256}:${JSON.stringify(original)}`;
        const terminal = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
        requireInput(terminal.task.status === 'completed' && sameTerminalTask(returned.observed.task, terminal.task)
          && !verifyManagedReturn({ native: dispatch.identity }, terminal.task)
          && isDeepStrictEqual(returned.result, retainedResult(root, store, dispatch, returned, marker, observeTask)),
        'adoption: changed replacement terminal Result');
      }
      if (!state.failedCandidate && failedPredecessor?.stage !== 'failure') return;
      requireInput(failedPredecessor && isDeepStrictEqual(state.failedCandidate,
        verifyFailedCandidate(root, failedPredecessor, accepted, original.input)),
      'adoption: failed candidate evidence changed');
    };
    checkFailedSource();
    if (state.provenance) {
      const { native, ...expected } = state.provenance;
      requireInput(isDeepStrictEqual(historicalProducer(root, original.input, native), expected),
        'adoption: historical producer changed');
    }
    if (state.adoption || state.unstartedRestart) requireInput(['bind', 'return', 'record', 'verify'].includes(action),
      'adoption: use a fresh checkpoint for another handoff');
    validatePreflight(original.contract);
    assertIssueImplementInput(original.input);
    requireInput(isDeepStrictEqual(state.binding, original.input), 'recovery: original assignment changed');
    const corrected = state.correction ? store.json(state.correction) : null;
    requireInput(isDeepStrictEqual(accepted, corrected?.current ?? original.contract),
      'recovery: stale accepted contract');
    const scopeProof = state.scopeRecovery ? readScopeRecovery(root, store, state, accepted, original) : null;
    const dispatchRef = state.followup ?? state.original;
    const marker = `Fluo recovery dispatch: ${state.id}:${dispatchRef.sha256}:${JSON.stringify(store.json(dispatchRef))}`;
    const readResult = (dispatch, returned) => retainedResult(root, store, dispatch, returned, marker, observeTask);
    const readOriginalResult = (dispatch, returned) => retainedResult(root, store, dispatch, returned,
      `Fluo recovery dispatch: ${state.id}:${state.original.sha256}:${JSON.stringify(original)}`, observeTask);
    if (state.returned && ['verify', 'record'].includes(action) && !state.followup) {
      const returned = store.json(state.returned);
      requireInput(isDeepStrictEqual(readResult(store.json(state.dispatch), returned), returned.result),
        'recovery: changed retained Result');
    }
    if (action === 'restart-unstarted') {
      const source = unstartedProof(root, state, original);
      if (state.stage === 'open') requireInput(argument.wrapper?.root === root &&
        argument.wrapper.version === 1 && argument.wrapper.stage === 'implement' &&
        isDeepStrictEqual(argument.wrapper.contract, accepted) && isDeepStrictEqual(argument.wrapper.input, original.input),
      'recovery: changed unbound wrapper');
      const contractPath = state.stage === 'open' ? argument.wrapper.accepted_contract_path : store.path('original-contract.json');
      const prepared = prepareImplement({ version: 1, stage: 'implement', root, contract: accepted,
        accepted_contract_path: contractPath, input: original.input });
      requireInput(!observeImplementProcesses(resolve(root, original.input.worktree), root).length,
        'recovery: unstarted worktree still in use');
      const id = randomBytes(16).toString('hex');
      recoveryDirectory(root, id, true);
      const fresh = recoveryStore(root, id);
      const reference = fresh.put('original.json', original);
      return { state: { id, original: reference, binding: prepared.input, stage: 'open', history: [state],
        unstartedRestart: fresh.put('unstarted.json', { checkpoint: argument.checkpoint, source, contractPath }) },
        output: { ...prepared, execution: { profile: 'managed-linux', marker: managedMarker(prepared.input) },
          marker: `Fluo recovery dispatch: ${id}:${reference.sha256}:${JSON.stringify(original)}` } };
    }
    if (action === 'reconcile-scope') {
      requireInput(state.stage === 'incomplete' && !state.followup && !state.correction
        && !state.formatRecovery && original.input.mode === 'implement',
      'recovery: scope reconciliation requires an original incomplete implementation');
      const { contract, approvedPaths, reason, accepted_contract_path } = argument;
      validateRecoveryScope(accepted, contract, approvedPaths, reason);
      const admission = store.json(state.incomplete);
      const returned = store.json(state.returned);
      const dispatch = store.json(state.dispatch);
      requireInput(admission.kind === 'incomplete-run'
        && isDeepStrictEqual(admission.reasons, ['missing-result', 'unchanged-head', 'dirty-worktree'])
        && admission.result.present === false && returned.result === null
        && returned.observed.task.status === 'completed'
        && isDeepStrictEqual(dispatch.identity, returned.observed.identity),
      'recovery: original attempt is not a settled staged-only scope block');
      const observed = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
      requireInput(observed.task.status === 'completed'
        && isDeepStrictEqual(observed.identity, dispatch.identity)
        && observed.task.final_response === returned.observed.task.final_response,
      'recovery: original scope-block native return changed');
      const blocked = JSON.parse(observed.task.final_response);
      requireInput(blocked.status === 'blocked' && blocked.kind === 'input-preparation'
        && blocked.fix_back_eligible === false && blocked.result === null
        && blocked.blocker?.classification === 'scope-conflict'
        && isDeepStrictEqual(blocked.blocker.required_scope_review, approvedPaths)
        && blocked.lane_id === original.input.lane_id && blocked.issue_number === original.input.issue_number
        && blocked.branch === original.input.branch && blocked.worktree === original.input.worktree
        && blocked.preflight_sha256 === accepted.sha256
        && blocked.starting_head_sha === original.input.starting_head_sha
        && blocked.head_sha === original.input.starting_head_sha && blocked.commit_sha === null,
      'recovery: native scope block does not match the approved amendment');
      const fresh = prepareImplementResult({ version: 1, stage: 'implement-result', root,
        accepted_contract_path: store.path('original-contract.json'), contract: accepted,
        input: original.input, result: null });
      requireInput(isDeepStrictEqual(fresh, admission), 'recovery: original staged admission changed');
      const worktree = realpathSync(resolve(root, original.input.worktree));
      const staged = stagedRecoverySnapshot(worktree);
      requireInput(staged.tree_sha === blocked.implementation?.staged_tree_sha
        && isDeepStrictEqual(staged.files, admission.changes.staged)
        && isDeepStrictEqual([...staged.files].sort(), [...blocked.implementation.staged_files].sort())
        && staged.files.every((path) => accepted.scope.includes(path)),
      'recovery: original staged tree differs from the native scope block');
      const input = { ...original.input, preflight_sha256: contract.sha256 };
      const prepared = prepareImplement({ version: 1, stage: 'implement', root,
        accepted_contract_path, contract, input }, staged);
      const execution = inheritedRecoveryExecution(root, state, input);
      const id = randomBytes(16).toString('hex');
      recoveryDirectory(root, id, true);
      const nextStore = recoveryStore(root, id);
      const originalRef = nextStore.put('original.json', { input: prepared.input, contract });
      const scopeRecovery = nextStore.put('scope-recovery.json', {
        version: 1, previous: { id: state.id, original: state.original, dispatch: state.dispatch,
          returned: state.returned, incomplete: state.incomplete },
        previous_contract_sha256: accepted.sha256, contract_sha256: contract.sha256,
        approvedPaths, reason, staged,
      });
      const { history = [], ...previous } = state;
      return { state: { id, original: originalRef, binding: prepared.input, stage: 'open',
        history: [...history, { ...previous, stage: 'scope-reconciled' }], scopeRecovery },
        output: { ...prepared, ...execution, scope_recovery: { approved_paths: approvedPaths, staged_tree_sha: staged.tree_sha,
          staged_files: staged.files, patch_sha256: staged.patch_sha256 },
        marker: `Fluo recovery dispatch: ${id}:${originalRef.sha256}:${JSON.stringify(nextStore.json(originalRef))}` } };
    }
    const resumed = state.followup && store.json(state.followup).relationship === 'unchanged-head-resume';
    const resume = resumed ? state.followup.sha256 : undefined;
    const contractPath = store.path(resumed ? 'original-contract.json' : 'current-contract.json');
    const authenticateResume = () => {
      const admission = store.json(state.incomplete);
      const dispatch = store.json(state.dispatch);
      const returned = store.json(state.returned);
      const input = original.input;
      requireInput(!corrected && returned.result === null
        && readOriginalResult(dispatch, returned) === null
        && isDeepStrictEqual(dispatch.identity, returned.observed.identity)
        && ['completed', 'error', 'interrupted', 'cancelled'].includes(returned.observed.task.status)
        && admission.kind === 'incomplete-run' && admission.status === 'incomplete'
        && admission.result.present === false && admission.result.valid === false
        && isDeepStrictEqual(admission.reasons, ['missing-result', 'unchanged-head'])
        && admission.current_head_sha === input.starting_head_sha
        && admission.starting_head_sha === input.starting_head_sha
        && admission.branch === input.branch && admission.worktree === resolve(root, input.worktree)
        && admission.lane_id === input.lane_id && admission.issue_number === input.issue_number
        && admission.mode === input.mode && admission.preflight_sha256 === input.preflight_sha256
        && isDeepStrictEqual(admission.changes, { staged: [], unstaged: [], untracked: [] })
        && isDeepStrictEqual(admission.processes, []),
      'recovery: original assignment was not a settled unchanged no-Result run');
      requireInput(isDeepStrictEqual(JSON.parse(readFileSync(store.path('original-contract.json'), 'utf8')), accepted),
        'recovery: altered original contract');
      if (resumed) {
        const followup = store.json(state.followup);
        requireInput(isDeepStrictEqual(followup.input, input)
          && isDeepStrictEqual(followup.original, state.original)
          && isDeepStrictEqual(followup.dispatch, state.dispatch)
          && isDeepStrictEqual(followup.returned, state.returned)
          && isDeepStrictEqual(followup.admission, state.incomplete),
        'recovery: changed resume provenance');
      }
    };
    const prepareResume = () => {
      authenticateResume();
      const wrapper = { version: 1, stage: 'implement', root,
        accepted_contract_path: store.path('original-contract.json'), contract: accepted, input: original.input };
      const prepared = prepareImplement(wrapper);
      const observed = prepareImplementResult({ ...wrapper, stage: 'implement-result', result: null });
      requireInput(isDeepStrictEqual(observed, store.json(state.incomplete)),
        'recovery: unchanged assignment observation mismatch');
      return prepared;
    };
    if (resumed) authenticateResume();
    const candidate = () => {
      const observed = recoveryCandidate(root, original, accepted, state.candidate);
      if (state.followupDispatch && state.followup) {
        const input = store.json(state.followup).input;
        const binding = managedBinding(root, input, resume);
        if (binding || (resumed && managedBinding(root, input))) requireInput(binding &&
          isDeepStrictEqual(binding.native, store.json(state.followupDispatch).identity) &&
          assignmentProcesses(root, input, observed.worktree, undefined, resume).processes.length === 0, 'recovery: follow-up execution mismatch');
      }
      return observed;
    };
    const managedCapture = () => {
      const binding = recoveryProducer(root, state);
      return binding && ((name, argv) => superviseRecovery(root, binding, store.dir, name, argv));
    };
    const next = (patch, output) => ({ state: { ...state, ...patch }, output });
    const observationKey = (followup) => followup ? 'followupAdmissionObservations' : 'admissionObservations';
    const latestAdmission = (followup) => [
      followup ? state.followupAdmission : state.incomplete,
      ...(state[observationKey(followup)] ?? []),
    ].map(store.json).at(-1);
    if (action === 'recover-format') {
      requireInput(state.stage === 'incomplete' && !state.followup && !state.correction
        && state.dispatch && state.returned && state.incomplete, 'recovery: no eligible original native return');
      const prior = store.json(state.incomplete);
      const returned = store.json(state.returned);
      const dispatch = store.json(state.dispatch);
      requireInput(prior.kind === 'incomplete-run' && prior.result.present === false
        && (isDeepStrictEqual(prior.reasons, ['missing-result'])
          || isDeepStrictEqual(prior.reasons, ['missing-result', 'running-processes']))
        && prior.current_head_sha !== original.input.starting_head_sha
        && retainedText(store, returned) != null && returned.result === null && returned.observed.task.status === 'completed'
        && isDeepStrictEqual(dispatch.identity, returned.observed.identity),
      'recovery: original return is not a format-only incomplete committed candidate');
      const observed = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
      requireInput(observed.task.status === 'completed'
        && observed.task.final_response === returned.observed.task.final_response
        && isDeepStrictEqual(observed.identity, dispatch.identity), 'recovery: native terminal return changed');
      requireInput(readResult(dispatch, returned) === null, 'recovery: changed retained Result');
      const result = narratedRecoveryResult(retainedText(store, returned));
      requireInput(result.head_sha === prior.current_head_sha, 'recovery: format recovery candidate changed');
      const admission = observeImplementResult({ version: 1, stage: 'implement-result', root,
        accepted_contract_path: store.path('original-contract.json'), contract: accepted,
        input: original.input, result }, undefined, narratedRecoveryResult);
      requireInput(admission.status === 'accepted', 'recovery: format recovery Result remains incomplete');
      const proof = { version: 1, returned: state.returned, incomplete: state.incomplete,
        identity: observed.identity, result, admission };
      const formatRecovery = existsSync(store.path('format-recovery.json'))
        ? store.reference('format-recovery.json') : store.put('format-recovery.json', proof);
      requireInput(isDeepStrictEqual(store.json(formatRecovery), proof), 'recovery: format recovery proof changed');
      return next({ stage: 'ordinary-completed', formatRecovery }, admission);
    }
    if ((state.adoption || state.unstartedRestart) && action === 'verify' && state.stage === 'ordinary-completed') {
      const result = latestAdmission(false).result;
      const observed = () => {
        checkFailedSource();
        const admission = observeImplementResult({ version: 1, stage: 'implement-result', root,
          accepted_contract_path: store.path('original-contract.json'), contract: accepted,
          input: original.input, result }, adoptionEpoch(state), recoveryResult, baseline);
        requireInput(admission.status === 'accepted', 'adoption: candidate no longer admissible');
        const worktree = resolve(root, original.input.worktree);
        return { worktree, head_sha: result.head_sha, tree_sha: text(worktree, 'rev-parse', 'HEAD^{tree}') };
      };
      const local = accepted.validation_requirements?.filter(item => item.kind === 'local');
      requireInput(local?.length, 'adoption: expected declared local validation');
      const pinned = observed();
      let interruption;
      if (argument !== undefined) {
        requireInput(process.platform === 'darwin' && digest(state.adoption) && !state.adoptionChecks
          && !state.interruption && !state.followup && !state.correction && !managedCapture()
          && argument.approval === state.id && argument.evidence?.trim() && beforeVerification,
        'recovery: invalid interrupted verification approval');
        const { lead } = recoveryHost(root);
        const dispatch = store.json(state.dispatch);
        const returned = store.json(state.returned);
        const terminal = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
        requireInput(terminal.task.status === 'completed' && sameTerminalTask(returned.observed.task, terminal.task)
          && isDeepStrictEqual(terminal.identity, dispatch.identity) && isDeepStrictEqual(returned.result, result)
          && isDeepStrictEqual(latestAdmission(false), { status: 'accepted', kind: 'implement-result', result }),
        'recovery: changed adoption return or admission');
        const artifacts = interruptedVerification(store, accepted, pinned, local, true);
        beforeVerification(0);
        // Consume the grant before even a version probe. Never resume this
        // replacement if its own publication is interrupted.
        interruption = store.put('interrupted-verify.json', { ...argument, lead: lead.id, artifacts,
          adoption: state.adoption, returned: state.returned, candidate: pinned, contract: accepted.sha256 });
      }
      const prefix = interruption ? 'adopt-fresh' : 'adopt';
      const checks = [];
      for (const [index, requirement] of local.entries()) {
        const ref = captureRecoveryCommand(store, `${prefix}-${index}`, requirement, accepted, pinned, managedCapture(),
          () => beforeVerification?.(index));
        checks.push(ref);
        requireInput(isDeepStrictEqual(observed(), pinned), 'adoption: candidate moved during verification');
        if (store.json(ref).status !== 'passed') break;
      }
      const passed = checks.length === local.length && checks.every(ref => store.json(ref).status === 'passed');
      if (interruption) requireInput(isDeepStrictEqual(store.json(interruption).artifacts,
        interruptedVerification(store, accepted, pinned, local, false)), 'recovery: changed interruption evidence');
      return next({ ...(interruption ? { interruption } : {}), adoptionChecks: checks, stage: passed ? 'adoption-verified' : 'adoption-failed' },
        { status: passed ? 'captured' : 'incomplete', kind: 'adoption-verification', artifact_root: store.dir, checks });
    }
    if (action === 'record' && (state.stage === 'ordinary-completed' || state.stage === 'adoption-verified')) {
      const returned = store.json(state.returned);
      if (state.formatRecovery) {
        const proof = store.json(state.formatRecovery);
        store.read(state.incomplete);
        requireInput(returned.result === null && returned.observed.task.status === 'completed'
          && isDeepStrictEqual(proof.returned, state.returned)
          && isDeepStrictEqual(proof.incomplete, state.incomplete)
          && isDeepStrictEqual(proof.identity, store.json(state.dispatch).identity)
          && isDeepStrictEqual(proof.identity, returned.observed.identity)
          && isDeepStrictEqual(narratedRecoveryResult(retainedText(store, returned)), argument)
          && isDeepStrictEqual(proof.result, argument)
          && proof.admission.status === 'accepted' && isDeepStrictEqual(proof.admission.result, argument),
        'recovery: format recovery Result differs from native return');
      } else requireInput(isDeepStrictEqual(returned.result, argument)
          && isDeepStrictEqual(latestAdmission(false).result, argument),
        'recovery: ordinary Result differs from native return');
      const admission = observeImplementResult({ version: 1, stage: 'implement-result', root,
        accepted_contract_path: store.path('original-contract.json'), contract: accepted,
        input: original.input, result: argument }, adoptionEpoch(state), state.formatRecovery ? narratedRecoveryResult : recoveryResult, baseline);
      requireInput(admission.status === 'accepted', 'recovery: ordinary Result incomplete');
      if (state.adoption || state.unstartedRestart) {
        const local = accepted.validation_requirements?.filter(item => item.kind === 'local');
        const worktree = resolve(root, original.input.worktree);
        const pinned = { worktree, head_sha: argument.head_sha, tree_sha: text(worktree, 'rev-parse', 'HEAD^{tree}') };
        if (state.interruption) {
          const proof = store.json(state.interruption);
          requireInput(state.interruption.path === 'interrupted-verify.json' && proof.approval === state.id
            && proof.adoption === state.adoption && proof.contract === accepted.sha256
            && isDeepStrictEqual(proof.candidate, pinned) && isDeepStrictEqual(proof.returned, state.returned)
            && isDeepStrictEqual(proof.artifacts, interruptedVerification(store, accepted, pinned, local, false)),
          'recovery: changed interruption evidence');
        }
        const prefix = state.interruption ? 'adopt-fresh' : 'adopt';
        requireInput(state.stage === 'adoption-verified' && local?.length && state.adoptionChecks?.length === local.length
          && local.every((requirement, index) => state.adoptionChecks[index].path === `${prefix}-${index}.json`
            && recoveryReceipt(store, state.adoptionChecks[index], accepted, pinned, requirement).exit_code === 0),
        'adoption: fresh independent verification required');
      }
      if (scopeProof) requireInput(git(root, 'diff', '--name-only', '--no-renames', '-z',
        scopeProof.staged.tree_sha, argument.head_sha).toString().split('\0').filter(Boolean)
        .every((path) => scopeProof.approvedPaths.includes(path)),
      'recovery: scope continuation changed preserved staged work');
      return next({ stage: 'recorded' }, admission);
    }
    if (action === 'bind') {
      requireInput(['open', 'prepared'].includes(state.stage), 'recovery: unexpected dispatch');
      if (state.adoption) {
        verifyAdoption(root, original.input, accepted, state.adoption);
        requireInput(!observeImplementProcesses(resolve(root, original.input.worktree), root).length,
          'adoption: worktree still in use');
      }
      if (resumed) prepareResume();
      if (scopeProof) requireInput(isDeepStrictEqual(stagedRecoverySnapshot(resolve(root, original.input.worktree)), scopeProof.staged),
        'recovery: staged implementation changed before binding');
      const observed = observeTask(root, argument, marker, null);
      if (isAbsolute(observed.identity.sessionPath ?? '')) {
        observed.artifactVersion = 1;
      }
      if (baseline) {
        requireInput(observed.identity.id !== baseline.identity.id && observed.identity.child !== baseline.identity.child
          && observed.task.status === 'running', 'adoption: expected a fresh live worker for upstream repair');
      }
      if (state.failedCandidate || state.verificationOnly) {
        if (unreleased) requireInput(unreleased.identities.every(previous => observed.identity.id !== previous.id &&
          observed.identity.child !== previous.child), 'adoption: reused wait worker');
        const prior = state.verificationOnly ? store.json(state.verificationOnly).identity : state.failedCandidate.identity;
        requireInput(observed.identity.id !== prior.id && observed.identity.child !== prior.child &&
          observed.identity.parent === prior.parent && observed.task.status === 'running',
        'adoption: expected a fresh live worker for the failed candidate');
        if (state.verificationOnly) requireInput(observed.task.notification?.run_epoch === observed.identity.epoch
          && observed.task.spawn_spec.prompt.split('\n').filter(line => line.startsWith('Fluo recovery dispatch:')).length === 1,
        'adoption: stale verification-only marker or epoch');
      }
      if (state.unstartedRestart) {
        checkUnstartedPredecessor(root, state, observed.identity);
        prepareImplement({ version: 1, stage: 'implement', root, contract: accepted,
          accepted_contract_path: store.json(state.unstartedRestart).contractPath ??
            recoveryStore(root, state.history[0].id).path('original-contract.json'), input: original.input });
      }
      requireInput(!state.dispatch || observed.identity.id !== store.json(state.dispatch).identity.id,
        'recovery: original task reused');
      if (resumed) {
        const first = store.json(state.dispatch).identity;
        requireInput(observed.identity.child !== first.child && observed.identity.parent === first.parent,
          'recovery: reused child or changed lineage');
      }
      if (scopeProof) {
        const priorStore = recoveryStore(root, scopeProof.previous.id);
        const first = priorStore.json(scopeProof.previous.dispatch).identity;
        requireInput(observed.identity.id !== first.id && observed.identity.child !== first.child
          && observed.identity.parent === first.parent && observed.task.status === 'running',
        'recovery: scope worker reused identity or changed lineage');
      }
      const name = state.followup ? 'followup-dispatch.json' : 'dispatch.json';
      // A failed post-bind observation or interrupted lane save can leave the
      // append-only capture behind. Reauthenticate the same live identity
      // before persisting it; never replace it or release a different child.
      let ref;
      if (state.verificationOnly) {
        ref = store.retain(name, observed);
      } else if ((resumed || scopeProof || state.unstartedRestart || baseline) && existsSync(store.path(name))) {
        ref = store.reference(name);
        requireInput(isDeepStrictEqual(store.json(ref).identity, observed.identity),
          'recovery: interrupted binding belongs to a different worker');
      } else ref = store.put(name, observed);
      return next(state.followup ? { followupDispatch: ref, stage: 'followup-bound' } : { dispatch: ref, stage: 'bound' },
        { status: 'captured', kind: 'recovery-dispatch' });
    }
    if (action === 'return') {
      const reobserve = ['incomplete', 'followup-incomplete'].includes(state.stage);
      const captured = ['return-captured', 'followup-return-captured'].includes(state.stage);
      const pending = ['return-pending', 'followup-return-pending'].includes(state.stage);
      requireInput(reobserve || captured || pending || ['bound', 'followup-bound'].includes(state.stage), 'recovery: unexpected return');
      const followup = ['followup-bound', 'followup-incomplete', 'followup-return-pending', 'followup-return-captured'].includes(state.stage);
      const dispatch = store.json(followup ? state.followupDispatch : state.dispatch);
      const capture = dispatch.artifactVersion === 1 ? store.retain : store.put;
      let ref;
      let returned;
      if (reobserve) {
        const previous = latestAdmission(followup);
        ref = followup ? state.followupReturn : state.returned;
        returned = store.json(ref);
        requireInput(previous.kind === 'incomplete-run' && previous.result.valid === true
          && isDeepStrictEqual(previous.reasons, ['running-processes'])
          && previous.current_head_sha === returned.result?.head_sha
          && isDeepStrictEqual(dispatch.identity, returned.observed.identity)
          && isDeepStrictEqual(readResult(dispatch, returned), returned.result),
        'recovery: only an unchanged valid process-blocked Result can be readmitted');
      } else if (pending || captured) {
        const failures = state[followup ? 'followupObservationFailures' : 'observationFailures'];
        requireInput(captured || (Array.isArray(failures) && failures.length > 0
          && failures.every((failure) => store.json(failure).kind === 'input-preparation')),
        'recovery: missing pending observation failure');
        ref = followup ? state.followupReturn : state.returned;
        returned = store.json(ref);
        requireInput(isDeepStrictEqual(dispatch.identity, returned.observed.identity)
          && isDeepStrictEqual(readResult(dispatch, returned), returned.result),
        'recovery: pending native return binding mismatch');
      } else {
        const observed = observeTask(root, dispatch.identity.id, marker, dispatch.identity);
        returned = captureReturn(store, dispatch, observed, followup);
        ref = capture(followup ? 'followup-return.json' : 'return.json', returned);
        if (!followup) capture('original-contract.json', accepted);
      }
      const { observed, result } = returned;
      const assignment = followup ? store.json(state.followup).input : original.input;
      const wrapper = { version: 1, stage: 'implement-result', root,
        accepted_contract_path: followup ? contractPath : store.path('original-contract.json'),
        contract: accepted, input: assignment, result };
      if (!reobserve && !pending && !captured) {
        returnObservation?.capture(next(followup
          ? { followupReturn: ref, stage: 'followup-return-captured' }
          : { returned: ref, stage: 'return-captured' }).state);
      }
      let admission;
      let pinnedCandidate;
      try {
        let binding;
        try { binding = managedBinding(root, assignment, followup ? resume : adoptionEpoch(state)); }
        catch (error) { throw new WorkflowPreparationError(error.message); }
        if (state.adoption || state.transportRestart || state.unstartedRestart) requireInput((process.platform !== 'linux' || binding)
          && (!result || observed.task.status === 'completed'), 'adoption: missing fresh execution or incomplete worker');
        requireInput(!binding || isDeepStrictEqual(binding.native, dispatch.identity), 'recovery: managed native epoch mismatch');
        requireInput(!dispatch.artifactVersion || !result || observed.task.status === 'completed',
          'recovery: native worker did not complete');
        if (baseline || state.verificationOnly) {
          requireInput(!verifyManagedReturn({ native: dispatch.identity }, observed.task),
            'adoption: expected completed replacement worker');
        }
        admission = observeImplementResult(wrapper, followup ? resume : adoptionEpoch(state), recoveryResult, baseline);
        if (followup && admission.status === 'accepted') {
          requireInput(observed.task.status === 'completed', 'recovery: follow-up task did not complete');
          pinnedCandidate = candidate();
        }
        returnObservation?.observe(state.binding);
      } catch (error) {
        if (!(error instanceof WorkflowPreparationError) || reobserve) throw error;
        const key = followup ? 'followupObservationFailures' : 'observationFailures';
        const failures = state[key] ?? [];
        const output = { status: 'blocked', kind: error.kind, fix_back_eligible: false, error: error.message,
          ...(error.code ? { code: error.code } : {}) };
        const failure = store.put(`${followup ? 'followup-' : ''}observation-failure-${failures.length + 1}.json`, output);
        return next({ ...(followup ? { followupReturn: ref, stage: 'followup-return-pending' }
          : { returned: ref, stage: 'return-pending' }), [key]: [...failures, failure] }, output);
      }
      const patch = {};
      const firstName = followup ? 'followup-admission.json' : 'incomplete.json';
      const interrupted = (captured || pending)
        && interruptedProcessAdmission(store, firstName, wrapper, admission);
      if (!reobserve) {
        const admissionRef = interrupted || store.retain(firstName, admission);
        Object.assign(patch, followup ? { followupReturn: ref, followupAdmission: admissionRef }
          : { returned: ref, incomplete: admissionRef });
      }
      if (reobserve || interrupted) {
        const key = observationKey(followup);
        const observations = state[key] ?? [];
        const admissionRef = store.retain(`${followup ? 'followup-' : ''}admission-observation-${observations.length + 1}.json`, admission);
        patch[key] = [...observations, admissionRef];
      }
      if (!followup) {
        return next({ ...patch,
          stage: admission.status === 'accepted' ? 'ordinary-completed' : 'incomplete' }, admission);
      }
      if (admission.status === 'incomplete') {
        return next({ ...patch, stage: 'followup-incomplete' }, admission);
      }
      return next({ ...patch, ...(resumed ? { candidate: pinnedCandidate } : {}), stage: 'returned' },
        { status: 'captured', kind: 'recovery-return' });
    }
    const originalAdmission = state.incomplete && store.json(state.incomplete);
    requireInput(originalAdmission?.kind === 'incomplete-run' && originalAdmission.result.valid === false
      && state.returned, 'recovery: missing original incomplete return');
    const originalReturn = store.json(state.returned);
    requireInput(isDeepStrictEqual(readOriginalResult(store.json(state.dispatch), originalReturn), originalReturn.result)
      && isDeepStrictEqual(store.json(state.dispatch).identity, originalReturn.observed.identity),
    'recovery: original return binding changed');
    if (action === 'prepare' && state.stage === 'incomplete' && !corrected) {
      const prepared = prepareResume();
      const execution = inheritedRecoveryExecution(root, state, original.input, true);
      const followup = store.put('followup.json', { relationship: 'unchanged-head-resume',
        original: state.original, dispatch: state.dispatch, returned: state.returned,
        admission: state.incomplete, input: original.input });
      return next({ followup, stage: 'prepared' }, { ...prepared, ...execution,
        marker: `Fluo recovery dispatch: ${state.id}:${followup.sha256}:${JSON.stringify(store.json(followup))}` });
    }
    if (action === 'failure') {
      requireInput(state.stage === 'incomplete', 'recovery: failure capture out of order');
      const observed = candidate();
      const incomplete = store.json(state.incomplete);
      requireInput(incomplete.current_head_sha === observed.head_sha
        && incomplete.reasons.some((reason) => ['missing-result', 'invalid-result'].includes(reason))
        && incomplete.processes.length === 0 && Object.values(incomplete.changes).every((paths) => !paths.length),
      'recovery: original candidate was not settled');
      const requirement = accepted.validation_requirements?.find((item) => item.validation === argument && item.kind === 'local');
      requireInput(requirement, 'recovery: unknown failed validation');
      const failure = captureRecoveryCommand(store, 'old-failure', requirement, accepted, observed, managedCapture());
      recoveryCandidate(root, original, accepted, observed);
      return next({ candidate: observed, failure, failedValidation: argument, stage: 'failure' }, store.json(failure));
    }
    if (action === 'correct') {
      requireInput(state.stage === 'failure', 'recovery: correction without original failure');
      const observed = candidate();
      const failure = recoveryReceipt(store, state.failure, accepted, observed,
        accepted.validation_requirements.find((item) => item.validation === state.failedValidation));
      validateRecoveryCorrection(accepted, argument.contract, [failure], argument.reason);
      const correction = store.put('correction.json', { previous: accepted, current: argument.contract, reason: argument.reason });
      store.put('current-contract.json', argument.contract);
      return next({ correction, stage: 'corrected' }, { status: 'captured', kind: 'recovery-correction' });
    }
    if (!resumed) {
      requireInput(corrected && isDeepStrictEqual(corrected.previous, original.contract)
        && isDeepStrictEqual(JSON.parse(readFileSync(store.path('current-contract.json'), 'utf8')), accepted),
      'recovery: missing or altered canonical correction');
      const failure = recoveryReceipt(store, state.failure, original.contract, candidate(),
        original.contract.validation_requirements.find((item) => item.validation === state.failedValidation));
      validateRecoveryCorrection(original.contract, accepted, [failure], corrected.reason);
      if (action === 'prepare') {
        requireInput(state.stage === 'corrected', 'recovery: preparation out of order');
        const observed = candidate();
        const input = { ...original.input, preflight_sha256: accepted.sha256 };
        assertIssueImplementInput(input);
        const execution = inheritedRecoveryExecution(root, state, input);
        const followup = store.put('followup.json', { original: state.original, input, candidate: observed });
        return next({ followup, stage: 'prepared' }, { status: 'prepared', kind: 'recovery-input',
          dispatch: registeredDispatch(root, dispatchFor(input.mode)), input, contract: accepted, ...execution,
          candidate: observed, marker: `Fluo recovery dispatch: ${state.id}:${followup.sha256}:${JSON.stringify(store.json(followup))}` });
      }
    }
    requireInput(state.followup && state.followupDispatch && state.followupReturn && state.followupAdmission
      && state.candidate,
      'recovery: no observed follow-up return');
    const followup = store.json(state.followup);
    const dispatch = store.json(state.followupDispatch);
    const returned = store.json(state.followupReturn);
    requireInput(isDeepStrictEqual(dispatch.identity, returned.observed.identity)
      && returned.observed.task.status === 'completed'
      && isDeepStrictEqual(readResult(dispatch, returned), returned.result)
      && isDeepStrictEqual(latestAdmission(true).result, returned.result)
      && isDeepStrictEqual(followup.original, state.original), 'recovery: follow-up provenance mismatch');
    const observed = candidate();
    const admission = () => observeImplementResult({ version: 1, stage: 'implement-result', root,
      accepted_contract_path: contractPath, contract: accepted,
      input: followup.input, result: returned.result }, resume);
    requireInput(admission().status === 'accepted', 'recovery: follow-up Result incomplete');
    const requirements = accepted.validation_requirements.filter((item) => item.kind === 'local');
    if (action === 'verify') {
      requireInput(state.stage === 'returned', 'recovery: verification out of order');
      const receipts = [];
      for (const [index, requirement] of requirements.entries()) {
        candidate();
        const receipt = captureRecoveryCommand(store, `check-${index}`, requirement, accepted, observed, managedCapture(),
          () => beforeVerification?.(index));
        receipts.push(receipt);
        candidate();
        const execution = store.json(receipt);
        if (!execution.complete || execution.exit_code !== 0 || execution.signal !== null) break;
      }
      const executions = receipts.map(store.json);
      const passed = receipts.length === requirements.length && executions.every((receipt) => receipt.status === 'passed');
      return next({ receipts, stage: 'verified' }, { status: passed ? 'captured' : 'incomplete', kind: 'recovery-verification',
        artifact_root: store.dir, receipts: executions,
        evidence: receipts.map((receipt, index) => ({ command: requirements[index].command, receipt })) });
    }
    requireInput((action === 'admit' && ['verified', 'admitted'].includes(state.stage))
      || (action === 'record' && state.stage === 'admitted'),
      'recovery: admission requires independent verification');
    requireInput(Array.isArray(state.receipts) && state.receipts.length === requirements.length
      && new Set(state.receipts.map((ref) => ref.path)).size === requirements.length,
    'recovery: incomplete or duplicate verification coverage');
    for (const [index, requirement] of requirements.entries()) {
      requireInput(state.receipts[index].path === `check-${index}.json`
        && recoveryReceipt(store, state.receipts[index], accepted, observed, requirement).exit_code === 0,
        'recovery: verification failed');
    }
    const result = admission();
    requireInput(result.status === 'accepted', 'recovery: final admission incomplete');
    candidate();
    requireInput(action !== 'record' || isDeepStrictEqual(result.result, argument),
      'recovery: record differs from native Result');
    return next({ stage: action === 'record' ? 'recorded' : 'admitted' }, result);
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`recovery: ${error.message}`);
  }
}

/** Read authenticated artifacts completely; never use a clipped tool response. */
// On a case-insensitive volume realpath can retain the spelling supplied by
// the caller. Identify the checkout by the directory itself, not that spelling.
function outsideCheckout(file, root, checkout) {
  const candidate = statSync(checkout, { bigint: true });
  for (let parent = dirname(file); parent !== root; parent = dirname(parent)) {
    const stat = statSync(parent, { bigint: true });
    if (stat.dev === candidate.dev && stat.ino === candidate.ino) return false;
    if (dirname(parent) === parent) return false;
  }
  return true;
}

export function readPreparationArtifact(root, reference, label, excludedCheckout) {
  exact(reference, ['path', 'sha256', 'bytes'], label);
  requireInput(pathSafe(reference.path) && digest(reference.sha256)
    && Number.isSafeInteger(reference.bytes) && reference.bytes >= 0, `${label}: invalid artifact reference`);
  let bytes;
  try {
    const canonicalRoot = realpathSync(root);
    const file = realpathSync(resolve(canonicalRoot, reference.path));
    const inside = relative(canonicalRoot, file);
    requireInput(inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside),
      `${label}: artifact escaped root`);
    const stat = statSync(file);
    requireInput(stat.isFile(), `${label}: artifact must be a regular file`);
    if (excludedCheckout) {
      requireInput(inside === reference.path && stat.nlink === 1 && outsideCheckout(file, canonicalRoot, excludedCheckout),
        `${label}: expected an unaliased log outside the candidate`);
    }
    bytes = readFileSync(file);
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`${label}: artifact unavailable ${reference.path}: ${error.message}`);
  }
  requireInput(bytes.length === reference.bytes, `${label}: truncated artifact ${reference.path}`);
  requireInput(sha256(bytes) === reference.sha256, `${label}: artifact digest mismatch ${reference.path}`);
  return bytes;
}

const implementationBinding = (root, implementation, head, contract) => {
  exact(implementation, ['mode', 'previous_head_sha', 'head_sha', 'contract_sha256'], 'implementation');
  requireInput(['implement', 'fix-back', 'resolve-conflict'].includes(implementation.mode)
    && commit(implementation.previous_head_sha) && commit(implementation.head_sha)
    && implementation.head_sha === head && implementation.contract_sha256 === contract.sha256
    && implementation.previous_head_sha !== head, 'implementation: stale mode/head/contract');
  requireInput(text(root, 'rev-parse', `${implementation.previous_head_sha}^{commit}`) === implementation.previous_head_sha
    && text(root, 'rev-parse', `${head}^{commit}`) === head, 'implementation: invalid commit');
  git(root, 'merge-base', '--is-ancestor', implementation.previous_head_sha, head);
  return text(root, 'rev-parse', `${implementation.previous_head_sha}^{tree}`);
};

const authenticateFixBackReleaseMetadata = (input, baseHead, trees) => {
  const { previous_head_sha: previous, head_sha: head } = input.implementation;
  const readGit = (...args) => git(input.root, '--no-replace-objects', ...args);
  const { previousTree, tree } = trees;
  requireInput(readGit('rev-parse', `${previous}^{tree}`, `${head}^{tree}`).toString().trim()
    === `${previousTree}\n${tree}`, 'fix-back release metadata: rebound Git trees');
  readGit('merge-base', '--is-ancestor', previous, head);
  const delta = readGit('diff', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none',
    '-z', previous, head).toString();
  // Match @changesets/read's modern filename filter before checking the committed contents.
  const added = /^:000000 100(?:644|755) 0{40} ([a-f0-9]{40}) A\0(\.changeset\/(?!\.)[^/\0]+\.md)\0$/u.exec(delta);
  requireInput(added && pathSafe(added[2]) && !/^README\.md$/i.test(basename(added[2]))
    && input.changed_paths.includes(added[2])
    && readGit('--literal-pathspecs', 'ls-tree', '-z', previous, '--', added[2]).length === 0,
  'fix-back release metadata: expected exactly one new authored top-level regular Changeset addition');
  const [, blob, path] = added;
  const bytes = readGit('cat-file', 'blob', blob);

  const previousBase = readGit('merge-base', baseHead, previous).toString().trim();
  const authored = new Set(readGit('diff', '--name-only', '--no-renames', '-z', previousBase, previous)
    .toString().split('\0'));
  const owners = [...authored].filter((file) => /^packages\/[^/]+\/README\.md$/u.test(file)
    && pathSafe(file) && authored.has(`${dirname(file)}/README.ko.md`));
  requireInput(owners.length === 1, 'fix-back release metadata: expected one authored package-root README pair');
  const packageRoot = dirname(owners[0]);
  const readmes = [owners[0], `${packageRoot}/README.ko.md`];
  const manifestPath = `${packageRoot}/package.json`;
  const entries = readGit('--literal-pathspecs', 'ls-tree', '-z', previous, '--', ...readmes, manifestPath)
    .toString().split('\0').filter(Boolean);
  requireInput(entries.length === 3 && entries.every((entry) => /^100(?:644|755) blob [a-f0-9]{40}\t/u.test(entry)),
    'fix-back release metadata: README pair and public package manifest must be regular committed files');
  let owner;
  try {
    const manifest = JSON.parse(readGit('cat-file', 'blob', `${previous}:${manifestPath}`));
    requireInput(manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest)
      && typeof manifest.name === 'string' && /^@fluojs\/[a-z0-9][a-z0-9._-]*$/u.test(manifest.name)
      && (manifest.private === undefined || manifest.private === false),
    'fix-back release metadata: invalid public package manifest');
    [owner] = publicWorkspacePackageNames([{ manifest }]);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new WorkflowPreparationError(`fix-back release metadata: invalid public package manifest: ${error.message}`);
  }
  requireInput(owner, 'fix-back release metadata: README owner is not a public package');

  const contents = bytes.toString('utf8');
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/u.exec(contents);
  const declarations = frontmatter?.[1].split(/\r?\n/u).map((line) => line.trim())
    .filter((line) => line.length && !line.startsWith('#'));
  const syntax = /^(["']?)(@fluojs\/[a-z0-9][a-z0-9._-]*)\1[ \t]*:[ \t]+(["']?)patch\3(?:[ \t]+#.*)?$/u;
  requireInput(Buffer.from(contents).equals(bytes) && !contents.includes('\0') && frontmatter?.[2].trim()
    && declarations?.length === 1 && syntax.exec(declarations[0])?.[2] === owner,
  'fix-back release metadata: expected one valid stable patch intent for the README owner');
  try {
    verifyChangesetReleaseLane({ lane: 'stable', changesetDirectory: '.changeset' }, {
      existsSync: () => true,
      readdirSync: () => [basename(path)],
      readFileSync: () => contents,
      readCliReadme: () => readGit('cat-file', 'blob', `${previous}:${readmes[0]}`).toString(),
      // The complete fix-back delta proves there are no version or engine changes in this projection.
      collectPackageVersionDeltas: () => [],
      collectStableNodeEngineRangeNarrowings: () => [],
    });
    // Resolve lazily through the CLI's dependency chain, even under isolated installs.
    const require = createRequire(import.meta.url);
    const cliRequire = createRequire(require.resolve('@changesets/cli'));
    const readRequire = createRequire(cliRequire.resolve('@changesets/read'));
    const { default: parseChangeset } = readRequire('@changesets/parse');
    requireInput(isDeepStrictEqual(parseChangeset(contents).releases, [{ name: owner, type: 'patch' }]),
      'fix-back release metadata: Changesets parser did not return exactly one patch intent for the README owner');
  } catch (error) {
    if (!(error instanceof Error) || error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`fix-back release metadata: invalid stable patch intent: ${error.message}`);
  }
  return { version: 1, kind: 'release-metadata', issue: input.issue, contract_sha256: input.contract.sha256,
    previous_head_sha: previous, previous_tree_sha: previousTree, head_sha: head, tree_sha: tree,
    previous_authored_merge_base_sha: previousBase,
    changeset: { path, blob_sha: blob, sha256: sha256(bytes), bytes: bytes.length },
    package: { name: owner, root: packageRoot }, intent: { lane: 'stable', bump: 'patch' } };
};

const regressionPath = path => /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path)
  || /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__|test-fixtures)\//u.test(path);
const regressionPaths = (root, bytes, failure) => {
  exact(failure, ['file', 'line', 'test'], 'RED failure');
  requireInput(pathSafe(failure.file) && /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(failure.file)
    && Number.isSafeInteger(failure.line) && failure.line > 0
    && typeof failure.test === 'string' && failure.test.trim(), 'RED failure: invalid assertion location/test');
  let stats;
  try {
    stats = execFileSync('git', ['apply', '--numstat', '-z', '-'],
      { cwd: root, input: bytes, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch (error) {
    throw new WorkflowPreparationError(`RED patch: invalid patch: ${error.message}`);
  }
  const paths = stats.split('\0').filter(Boolean).map((row) => row.split('\t').slice(2).join('\t'));
  requireInput(paths.length > 0 && new Set(paths).size === paths.length && paths.includes(failure.file)
    && paths.every((path) => pathSafe(path) && !path.includes(':')
      && regressionPath(path)),
  'RED patch: only regression tests and test fixtures may be projected');
  return paths;
};
const regressionPatch = (root, implementation, bytes, failure) => {
  const paths = regressionPaths(root, bytes, failure);
  const expected = git(root, '--literal-pathspecs', 'diff', '--binary', '--full-index', '--no-renames',
    implementation.previous_head_sha, implementation.head_sha, '--', ...paths);
  requireInput(bytes.equals(expected), 'RED patch: must equal complete post-head regression test changes');
  for (const path of paths) {
    requireInput(/^100(?:644|755) blob /u.test(text(root, '--literal-pathspecs', 'ls-tree', implementation.head_sha, '--', path)),
      'RED patch: test/fixture must be a regular post-head file');
  }
  return paths;
};

const redAssertion = (receipt, stdout) => {
  requireInput(receipt.version === 1 && receipt.complete === true && receipt.producer === 'lead'
    && Number.isSafeInteger(receipt.exit_code) && receipt.exit_code > 0 && receipt.signal === null
    && Number.isFinite(receipt.duration_ms) && receipt.duration_ms >= 0,
  `RED receipt: incomplete or unsuccessful capture (exit=${receipt.exit_code}, signal=${receipt.signal})`);
  // Only the failing entry's top-level diagnostic fields classify the error.
  // Expected/actual values and logged error words are assertion data.
  const failed = [...stdout.matchAll(/^not ok \d+ - (.+)$/gmu)];
  const diagnostic = failed.length === 1
    ? /^\n {2}---\n([\s\S]*?)\n {2}\.\.\.(?:\n|$)/u.exec(
      stdout.slice(failed[0].index + failed[0][0].length))?.[1] : undefined;
  const escapedFile = receipt.failure.file.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  requireInput(failed.length === 1 && failed[0][1] === receipt.failure.test && diagnostic !== undefined
    && /^# fail 1$/mu.test(stdout) && /^# cancelled 0$/mu.test(stdout)
    && /^ {2}failureType: 'testCodeFailure'$/mu.test(diagnostic)
    && /^ {2}code: 'ERR_ASSERTION'$/mu.test(diagnostic)
    && new RegExp(`${escapedFile}:${receipt.failure.line}:[1-9][0-9]*`, 'u').test(diagnostic),
  'RED receipt: expected one named runner assertion failure, without setup/unrelated failures');
  return diagnostic;
};

const quoteRunner = (args) => args.map((arg) => /^[\w./=:-]+$/u.test(arg)
  ? arg : `'${arg.replaceAll("'", "'\\''")}'`).join(' ');

const redCommand = (command, argv, paths, checkout) => {
  if (Array.isArray(argv) && argv[1] === 'node_modules/vitest/vitest.mjs') {
    requireInput(argv.length === 10 && argv.every((arg) => typeof arg === 'string' && arg.length > 0)
      && argv[2] === 'run' && argv[3] === '--project=packages'
      && paths.includes(argv[4]) && /^packages\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(argv[4])
      && /^--testNamePattern=.+$/u.test(argv[5])
      && argv[6] === `--reporter=${fileURLToPath(reporterPath)}`
      && argv[7] === `--outputFile=${reportPath}`
      && argv[8] === '--maxWorkers=1' && argv[9] === '--no-file-parallelism'
      && [quoteRunner(['node', ...argv.slice(1)]), quoteRunner(argv)].includes(command),
    'RED Vitest command: use the canonical packages runner, selection and reporter');
    requireInput(isAbsolute(argv[0]), 'RED Vitest command: Node executable must be an absolute path');
    try {
      const executable = realpathSync(argv[0]);
      requireInput(executable === realpathSync(process.execPath)
        && realpathSync(resolve(checkout, argv[1])) === realpathSync(
          fileURLToPath(new URL('../../../../node_modules/vitest/vitest.mjs', import.meta.url))),
      'RED Vitest command: substituted executable or runner entrypoint');
      return { runner: 'vitest', executable };
    } catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`RED Vitest command: unavailable runner: ${error.message}`);
    }
  }
  requireInput(typeof command === 'string' && command.trim() && Array.isArray(argv)
    && argv.length >= 4 && argv.every((arg) => typeof arg === 'string' && arg.length > 0)
    && basename(argv[0]) === basename(process.execPath) && argv[1] === '--test'
    && argv[2] === '--test-reporter=tap'
    && argv.slice(3).every((arg) => paths.includes(arg) || /^--test-name-pattern=.+/u.test(arg))
    && argv.slice(3).some((arg) => paths.includes(arg)),
  'RED command: use the focused Node test TAP runner and projected regression paths');
  return { runner: 'tap', executable: argv[0] };
};

const vitestProof = (bytes, failure, state, testAssumption = false) => {
  try { return validateVitestProof(JSON.parse(bytes), failure, state, testAssumption); }
  catch (error) { throw new WorkflowPreparationError(`Vitest proof: ${error.message}`); }
};

const greenSealPath = '.omo/fix-back-vitest-green-receipt.json';
const absent = (path) => {
  try { lstatSync(path); return false; }
  catch (error) { if (error.code === 'ENOENT') return true; throw error; }
};
const freshVitestOutput = (checkout, paths, label) => {
  for (const path of paths) {
    const output = resolve(checkout, path);
    const parent = dirname(output);
    requireInput((absent(parent) || realpathSync(parent) === parent) && absent(output),
      `${label}: pre-existing reporter output or non-local output directory`);
  }
};
const checkoutFile = (checkout, path, label) => {
  try {
    const output = realpathSync(resolve(checkout, path));
    requireInput(relative(checkout, output) === path && statSync(output).isFile(),
      `${label}: output must be a contained regular file`);
    return readFileSync(output);
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`${label}: missing output: ${error.message}`);
  }
};
const runEvidenceCommand = (checkout, argv, { runner, executable, existingOutput }) => {
  const started = performance.now();
  // node:test's context must not leak into an independent runner.
  const { NODE_TEST_CONTEXT: _context, FLUO_EXISTING_VITEST_OUTPUT: _output, ...inherited } = process.env;
  const environment = existingOutput === undefined ? inherited : {
    CI: 'true', TZ: 'UTC', LANG: 'C', PATH: `${dirname(executable)}${delimiter}/usr/bin${delimiter}/bin`,
    FLUO_EXISTING_VITEST_OUTPUT: existingOutput,
  };
  const runID = runner === 'vitest' ? randomBytes(32).toString('hex') : null;
  if (runID !== null) {
    // Never inherit caller preloads. Forks receive only the collector's body observer.
    environment.NODE_OPTIONS = `--import=${vitestBodyPreload}`;
    delete environment.NODE_PATH;
    environment.FLUO_FIX_BACK_VITEST_RUN_ID = runID;
  } else if (runner === 'first-tap') {
    delete environment.NODE_OPTIONS;
    delete environment.NODE_PATH;
  }
  const result = spawnSync(executable, argv.slice(1), {
    cwd: checkout, env: environment, maxBuffer: 64 * 1024 * 1024,
    ...(runID !== null ? { timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] } : {}),
  });
  return { result, runID, duration: performance.now() - started };
};
const requireVitestRun = (report, runID, label) => {
  let observed;
  try { observed = JSON.parse(report)?.run_id; }
  catch (error) { throw new WorkflowPreparationError(`${label}: invalid reporter completion: ${error.message}`); }
  requireInput(digest(runID) && observed === runID, `${label}: reporter completion belongs to a different run`);
};
const vitestCompletion = (checkout, result, runID, label, path = reportPath) => {
  const completion = result.output[3];
  requireInput(Buffer.isBuffer(completion) && completion.length > 0, `${label}: missing private reporter completion`);
  const report = checkoutFile(checkout, path, label);
  requireInput(report.equals(completion), `${label}: reporter output differs from private completion`);
  requireVitestRun(report, runID, label);
  return { report, completion };
};
const artifactWriter = (root) => (path, bytes) => {
  writeFileSync(resolve(root, path), bytes, { flag: 'wx' });
  return { path, bytes: bytes.length, sha256: sha256(bytes) };
};

const existingStage = 'fix-back-existing-vitest';
const testAssumptionStage = 'fix-back-test-assumption-vitest';
const existingEvidenceScope = Object.freeze({
  dependencies: 'shared-preparer-node-modules',
  proves: 'unchanged-selected-assertions-only',
  certifies_target_installed_dependencies: false,
  compares_target_installed_dependency_graphs: false,
});
const testAssumptionEvidenceScope = Object.freeze({
  ...existingEvidenceScope,
  proves: 'changed-test-missing-directory-assumption-only',
});
const frozenInstallArgv = ['pnpm', 'install', '--frozen-lockfile'];
const frozenInstallCommand = frozenInstallArgv.join(' ');
function matchesFrozenInstall(command) {
  if (command === frozenInstallCommand) return true;
  if (!command.startsWith('PATH=')) return false;
  try {
    commandPath(command, frozenInstallCommand);
    return true;
  } catch (error) {
    if (!(error instanceof WorkflowPreparationError)) throw error;
    return false;
  }
}
function matchesAssumptionSuite(command, argv) {
  const expected = argv.join(' ');
  if (command === expected) return true;
  if (!command.startsWith('PATH=')) return false;
  try {
    commandPath(command, expected);
    return true;
  } catch (error) {
    if (!(error instanceof WorkflowPreparationError)) throw error;
    return false;
  }
}
function declaredVitestVersion(version) {
  // Use the trusted preparer, never a dependency graph under comparison.
  const workspace = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'));
  const floor = /^\^(\d+\.\d+\.\d+)$/u.exec(workspace.devDependencies?.vitest)?.[1];
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/u.test(version) && floor !== undefined
    && (version === floor || version === workspace.pnpm?.overrides?.[`vitest@${floor}`]);
}
const existingConfig = 'vitest.config.ts';
const existingEntrypoint = 'node_modules/vitest/vitest.mjs';
const existingLabel = 'existing tooling Vitest';
const bytesReference = (path, bytes) => ({ path, bytes: bytes.length, sha256: sha256(bytes) });
const inside = (root, path) => path === root || pathSafe(relative(root, path));
const canonicalGit = (root, ...args) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  try {
    return execFileSync('git', ['--no-replace-objects', ...args], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    throw new WorkflowPreparationError(`${existingLabel}: git ${args.join(' ')}: ${error.stderr?.toString() ?? error.message}`);
  }
};
const canonicalText = (root, ...args) => canonicalGit(root, ...args).toString().trim();

function checkSensitivityArtifacts(common, observation) {
  const proof = common.fix_back_sensitivity;
  if (!proof) return;
  requireInput(observation?.laneId === proof.authority.lane_id && observation.facts?.review &&
    contractDigest(observation.facts.review) === proof.original_review_sha256,
  'test sensitivity: original lane or review changed');
  const read = ref => readPreparationArtifact(common.artifact_root, ref, 'test sensitivity');
  const summary = JSON.parse(read(proof.receipt));
  const { receipt, ...expected } = proof;
  requireInput(isDeepStrictEqual(summary, expected), 'test sensitivity: receipt changed');
  read(proof.patch);
  for (const row of proof.runs) {
    read(row.stdout);
    read(row.stderr);
    requireInput(read(row.test_results).equals(read(row.completion)), 'test sensitivity: changed completion');
  }
}

function runSensitivitySelection(input, plan, selection, artifactRoot) {
  const { checkout, testFile, failure } = plan;
  // Vitest matches a space-separated file/suite/title, whereas its reporter
  // uses " > " between suite and title. Keep literal punctuation in titles.
  const suite = failure.test.slice(0, -selection.length).replaceAll(' > ', ' ');
  const pattern = (suite + selection).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const argv = [process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '--project=packages', testFile,
    `--testNamePattern=(?:^| )${pattern}$`, `--reporter=${fileURLToPath(reporterPath)}`,
    `--outputFile=${reportPath}`, '--maxWorkers=1', '--no-file-parallelism'];
  const command = quoteRunner(argv);
  const run = () => {
    const execution = redCommand(command, argv, [testFile], checkout);
    freshVitestOutput(checkout, [reportPath], 'test sensitivity');
    const capture = runEvidenceCommand(checkout, argv, execution);
    requireInput(!capture.result.error, 'test sensitivity: runner did not finish');
    return { ...capture, ...vitestCompletion(checkout, capture.result, capture.runID, 'test sensitivity') };
  };
  return { command, argv, ...runSensitivityMatrix({ ...plan, root: input.root, artifactRoot, run }) };
}

function captureSensitivity(input, observation) {
  const plan = sensitivityPlan(input, observation, canonicalGit);
  const { authority } = plan;
  const local = input.contract.validation_requirements?.filter(item => item.kind === 'local');
  requireInput(local?.length && local.every(item => input.required_checks.includes(item.command)),
    'test sensitivity: missing local checks');
  const evidence = realpathSync(input.artifact_root);
  requireInput(evidence.startsWith(`${realpathSync(input.root)}/.omo/`), 'test sensitivity: non-local evidence');
  const artifactRoot = mkdtempSync(resolve(evidence, 'sensitivity-'));
  const grouped = authority.version === 2;
  const runs = [];
  const commands = [];
  let inputs_sha256;
  const ref = (item, dir = artifactRoot) => ({ ...item, path: `${relative(evidence, dir)}/${item.path}` });
  for (const [index, item] of [authority, ...(authority.additional ?? [])].entries()) {
    const dir = grouped ? mkdtempSync(resolve(artifactRoot, `test-${index}-`)) : artifactRoot;
    const selected = index === 0 ? plan : { ...plan,
      failure: { file: plan.testFile, test: item.test, line: item.line },
      cases: [{ ...plan.cases[0], message: item.message }] };
    const result = runSensitivitySelection(input, selected, item.selection, dir);
    inputs_sha256 ??= result.inputs_sha256;
    requireInput(digest(inputs_sha256) && inputs_sha256 === result.inputs_sha256,
      'test sensitivity: changed inputs between selections');
    commands.push({ command: result.command, argv: result.argv });
    for (const row of result.runs) {
      requireInput(!runs.some(other => other.run_id === row.run_id), 'test sensitivity: reused run');
      runs.push({ ...row, ...(grouped ? { selection_index: index } : {}),
        stdout: ref(row.stdout, dir), stderr: ref(row.stderr, dir),
        test_results: ref(row.test_results, dir), completion: ref(row.completion, dir) });
    }
  }
  const store = artifactWriter(artifactRoot);
  const summary = {
    version: authority.version, authority_sha256: input.fix_back_sensitivity.authority_sha256, authority,
    original_review_sha256: contractDigest(observation.obs.facts.review),
    head_sha: input.head_sha, tree_sha: canonicalText(input.root, 'rev-parse', `${input.head_sha}^{tree}`),
    previous_tree_sha: canonicalText(input.root, 'rev-parse', `${plan.previous}^{tree}`),
    ...(grouped ? { commands } : commands[0]), inputs_sha256, reporter_sha256: reporterHash(), patch: ref(store('test.patch', plan.patch)),
    product_sha256: sha256(plan.product), mutations: plan.cases.map(c => ({ name: c.name, sha256: sha256(c.bytes) })),
    runs,
  };
  requireInput(isDeepStrictEqual(authority, sensitivityAuthority(input)), 'test sensitivity: authority changed');
  return { ...summary, receipt: ref(store('receipt.json', Buffer.from(JSON.stringify(summary)))) };
}
const nulPaths = (bytes) => bytes.toString().split('\0').filter(Boolean);

// One accepted coverage criterion, not a general mutation or RED exception.
const coverageStage = 'fix-back-persisted-identity-coverage';
const coverageCriterion = '사용자가 명시적으로 승인한 coverage-only guard 증명 경로는 원본 canonical blocker가 이미 정상 동작하는 필수 guard를 보호할 regression의 누락만 지적한 경우로 제한한다. 현재 accepted preflight가 지정한 source/test/선택 및 required guard와 lead 소유의 명시적 결정, 원본 review/blocker provenance를 인증한다. Implementer의 coverage-only 주장, 임의 issue 번호, producer 문자열, 선택적 플래그 또는 proof 미제출만으로 적용되지 않는다.';
const coverageSource = '.agents/skills/execute-lane/scripts/workflow-preparation.mjs';
const coverageTest = '.agents/skills/execute-lane/scripts/workflow-preparation.test.mjs';
const coverageName = 'implementation recovery: clean unchanged no-Result assignment can resume';
const coverageAdmissionName = 'review preparation: approved coverage-only proof is required and authenticated';
const coverageSignature = `${coverageTest}:unprotected-persisted-release-identity-guard:pin-first-observation-stale-release-regression`;
const coverageGuard = [
  '    requireInput(isDeepStrictEqual(store.json(state.followupDispatch).identity, identity),',
  "      'recovery: persisted binding does not release this worker');",
  '',
].join('\n');
const coverageRequired = (contract) => contract.acceptance.includes(coverageCriterion);
const coverageArgv = (name) => ['--test', '--test-reporter=tap', `--test-name-pattern=^${name}$`, coverageTest];
const coverageCommand = (contract, name) => {
  const args = coverageArgv(name);
  const remainder = `node ${args.slice(0, 2).join(' ')} '${args[2]}' ${args[3]}`;
  const matches = (contract.validation_requirements ?? []).filter(({ kind, command }) =>
    kind === 'local' && (command === remainder || command.endsWith(` ${remainder}`)));
  requireInput(matches.length === 1, 'coverage-only proof: missing exact approved named selection');
  const { command } = matches[0];
  const path = commandPath(command, remainder) ?? (process.env.PATH ?? '').split(delimiter);
  const executable = path.map((dir) => resolve(dir, 'node')).find((file) => {
    try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
  });
  requireInput(executable && realpathSync(executable) === realpathSync(process.execPath),
    'coverage-only proof: substituted Node executable');
  return { command, argv: [executable, ...args], path: path.join(delimiter) };
};

function coverageAuthority(input, refs, read) {
  exact(refs, ['assignment', 'lineage', 'review', 'decision', 'original_contract'], 'coverage-only authority');
  const originals = Object.fromEntries(Object.entries(refs).map(([key, ref]) => {
    requireInput(ref?.path?.startsWith('.omo/'), 'coverage-only proof: authority must be in owner storage');
    return [key, JSON.parse(read(ref, `coverage-only ${key}`))];
  }));
  const { assignment: prepared, lineage, review, decision, original_contract: original } = originals;
  const assignment = prepared.input;
  assertIssueImplementInput(assignment);
  validatePreflight(original);
  const blocker = assignment.blockers[0];
  const previous = assignment.starting_head_sha;
  requireInput(prepared.status === 'prepared' && prepared.kind === 'implement-input'
    && prepared.dispatch?.subagent_type === 'fluo-issue-implementer'
    && isDeepStrictEqual(prepared.contract, input.contract)
    && assignment.mode === 'fix-back' && assignment.issue_number === input.issue
    && assignment.preflight_sha256 === input.contract.sha256
    && assignment.blockers.length === 1 && blocker.signature === coverageSignature
    && blocker.reviewer === 'code' && blocker.status === 'unresolved' && blocker.fix_back_eligible === true
    && lineage.status === 'unresolved' && lineage.original_head === previous
    && lineage.new_contract_sha256 === input.contract.sha256
    && isDeepStrictEqual(lineage.original_blocker, blocker)
    && original.issue === input.issue && original.issue_sha256 === input.contract.issue_sha256
    && original.base_sha === input.contract.base_sha && original.sha256 !== input.contract.sha256
    && lineage.original_contract_path === resolve(input.root, refs.original_contract.path)
    && lineage.original_review_path === resolve(input.root, refs.review.path)
    && lineage.user_decision === resolve(input.root, refs.decision.path),
  'coverage-only proof: stale assignment or original blocker lineage');
  canonicalGit(input.root, 'merge-base', '--is-ancestor', previous, input.implementation.previous_head_sha);
  const envelope = typeof review.raw === 'string' &&
    /^st_[a-f0-9]+ \[completed\][^\n]*\n(\{[\s\S]*\})\s*$/u.exec(review.raw);
  requireInput(envelope && review.raw.startsWith(`${review.taskId} `), 'coverage-only proof: missing original review return');
  const verdict = JSON.parse(envelope[1]);
  const authoredBase = canonicalText(input.root, 'merge-base', `refs/remotes/origin/${assignment.base_branch}`, previous);
  canonicalGit(input.root, 'merge-base', '--is-ancestor', original.base_sha, authoredBase);
  const previousPaths = nulPaths(canonicalGit(input.root, 'diff', '--name-only', '--no-renames', '-z', authoredBase, previous));
  const policy = evaluatePreflight(original, { issue: input.issue, issueSha256: original.issue_sha256,
    baseSha: original.base_sha, changedFiles: previousPaths });
  requireInput(policy.valid && verdict.reviewer === 'code' && verdict.agent === 'fluo-code-reviewer'
    && verdict.reviewed_head_sha === previous && verdict.preflight_sha256 === policy.policy.sha256
    && verdict.verdict_signal === 'BLOCK' && isDeepStrictEqual(verdict.blockers, [blocker]),
  'coverage-only proof: original canonical review binding mismatch');
  requireInput(decision.source === 'user' && decision.selected === '보강용 기준 적용 (Recommended)'
    && decision.user_reply?.includes(decision.selected)
    && decision.scope === `Only coverage-only #${input.issue} blocker; baseline PASS + guard-removal FAIL; original blocker stays unresolved until tests and independent review. No general RED waiver or OMO change.`,
  'coverage-only proof: missing explicit limited user decision');
  return assignment;
}

function coverageComparison(input, checkout, failure, authority, read) {
  requireInput(coverageRequired(input.contract) && input.implementation.mode === 'fix-back'
    && input.issue === input.contract.issue && input.contract.scope.includes(coverageSource)
    && input.contract.scope.includes(coverageTest), 'coverage-only proof: contract does not authorize this guard');
  exact(failure, ['file', 'line', 'test'], 'coverage-only assertion');
  requireInput(failure.file === coverageTest && failure.test === coverageName
    && Number.isSafeInteger(failure.line) && failure.line > 0, 'coverage-only proof: wrong named assertion');
  const root = realpathSync(input.root);
  const assignment = coverageAuthority({ ...input, root }, authority, read);
  const { head_sha: head } = input.implementation;
  implementationBinding(root, input.implementation, head, input.contract);
  const previous = assignment.starting_head_sha;
  const previousTree = canonicalText(root, 'rev-parse', `${previous}^{tree}`);
  const tree = canonicalText(root, 'rev-parse', `${head}^{tree}`);
  requireInput(realpathSync(checkout) === checkout && checkout !== root
    && checkout !== resolve(root, assignment.worktree), 'coverage-only proof: requires separate execution checkout');
  const repo = (dir) => realpathSync(resolve(dir, canonicalText(dir, 'rev-parse', '--git-common-dir')));
  const clean = () => {
    requireInput(canonicalText(checkout, 'rev-parse', '--show-toplevel') === checkout && repo(root) === repo(checkout)
      && canonicalText(checkout, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${head}\n${tree}`
      && canonicalGit(checkout, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none').length === 0
      && nulPaths(canonicalGit(checkout, 'ls-files', '-v', '-z')).every((path) => path.startsWith('H '))
      && nulPaths(canonicalGit(checkout, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'))
        .every((path) => path === 'node_modules' || path === 'node_modules/'),
    'coverage-only proof: dirty, hidden or stale execution checkout');
  };
  clean();
  const binding = (sha, file) => {
    const entry = /^(100(?:644|755)) blob ([a-f0-9]{40})\t/u.exec(canonicalText(root, 'ls-tree', sha, '--', file));
    requireInput(entry, 'coverage-only proof: expected regular committed file');
    const bytes = canonicalGit(root, 'cat-file', 'blob', entry[2]);
    return { bytes, metadata: { mode: entry[1], blob: entry[2], ...bytesReference(file, bytes) } };
  };
  const oldSource = binding(previous, coverageSource);
  const source = binding(head, coverageSource);
  const oldTest = binding(previous, coverageTest);
  const test = binding(head, coverageTest);
  const region = (bytes) => {
    const source = bytes.toString('utf8');
    const end = source.indexOf('const implementationBinding =');
    requireInput(end > source.indexOf('function observeResumeRelease(')
      && source.includes('function observeRecoveryTask('), 'coverage-only proof: missing recovery region');
    // Review-fact admission is not part of recovery. Keep every other byte
    // of the protected prefix, including recovery's own imports and helpers.
    return source.slice(0, end).replace(
      /^import \{ retentionFreshAxes, validateReviewFact \} from '\.\.\/\.\.\/review-head\/scripts\/contracts\.mjs';$/mu,
      "import { retentionFreshAxes } from '../../review-head/scripts/contracts.mjs';");
  };
  requireInput(oldSource.metadata.mode === source.metadata.mode && oldTest.metadata.mode === test.metadata.mode
    && region(oldSource.bytes) === region(source.bytes)
    && region(source.bytes).split(coverageGuard).length === 2,
  'coverage-only proof: required guard or recovery region changed');
  const paths = nulPaths(canonicalGit(root, 'diff', '--name-only', '--no-renames', '-z', previous, head));
  requireInput(paths.includes(coverageSource) && paths.includes(coverageTest)
    && paths.every(path => input.contract.scope.includes(path)
      && (path === coverageSource || path === coverageTest || path.endsWith('.md'))),
  'coverage-only proof: unexpected executable delta');
  const patch = canonicalGit(root, 'diff', '--binary', '--full-index', '--no-renames', previous, head, '--', coverageTest);
  regressionPatch(root, { previous_head_sha: previous, head_sha: head }, patch, failure);
  const mutated = Buffer.from(source.bytes.toString('utf8').replace(coverageGuard, ''));
  const checkBytes = (expected = source.bytes) => {
    requireInput(checkoutFile(checkout, coverageSource, coverageStage).equals(expected)
      && checkoutFile(checkout, coverageTest, coverageStage).equals(test.bytes)
      && (statSync(resolve(checkout, coverageSource)).mode & 0o111 ? '100755' : '100644') === source.metadata.mode
      && (statSync(resolve(checkout, coverageTest)).mode & 0o111 ? '100755' : '100644') === test.metadata.mode,
    'coverage-only proof: source/test bytes or mode changed');
  };
  checkBytes();
  return { root, checkout, clean, checkBytes, source: source.bytes, mutated, patch,
    files: [oldSource.bytes, source.bytes, oldTest.bytes, test.bytes],
    delta: canonicalGit(root, 'diff', '--binary', '--full-index', '--no-renames', previous, head),
    binding: { previous_head_sha: previous, previous_tree_sha: previousTree, head_sha: head, tree_sha: tree,
      repository: repo(root), checkout, files: [oldSource.metadata, source.metadata, oldTest.metadata, test.metadata] } };
}

function coverageTap(run, stdout, failure, passed) {
  requireInput(run.exit_code === (passed ? 0 : 1) && run.signal === null
    && Number.isFinite(run.duration_ms) && run.duration_ms >= 0
    && /^# tests 1$/mu.test(stdout) && /^# cancelled 0$/mu.test(stdout)
    && /^# skipped 0$/mu.test(stdout) && /^# todo 0$/mu.test(stdout)
    && [...stdout.matchAll(/^(?:not )?ok \d+ - (.+)$/gmu)].map(match => match[1]).join('\n') === failure.test,
  'coverage-only proof: expected one completed named test');
  if (passed) requireInput(/^# pass 1$/mu.test(stdout) && /^# fail 0$/mu.test(stdout)
    && /^ok 1 - /mu.test(stdout), 'coverage-only proof: baseline did not pass');
  else {
    requireInput(/^# pass 0$/mu.test(stdout) && /error: 'Missing expected exception\.'/u.test(stdout),
      'coverage-only proof: expected missing persisted-binding rejection assertion');
    redAssertion({ version: 1, complete: true, producer: 'lead', failure, ...run }, stdout);
  }
}

function captureCoverage(input) {
  exact(input, ['version', 'stage', 'root', 'checkout', 'artifact_root', 'accepted_contract_path',
    'issue', 'contract', 'implementation', 'authority', 'failure'], coverageStage);
  requireInput(input.version === 1 && input.stage === coverageStage
    && [input.root, input.checkout, input.artifact_root, input.accepted_contract_path].every(path => typeof path === 'string' && isAbsolute(path))
    && isDeepStrictEqual(JSON.parse(readFileSync(input.accepted_contract_path)), input.contract),
  'coverage-only proof: stale accepted contract or capture input');
  validatePreflight(input.contract);
  const read = (ref, label) => readPreparationArtifact(input.root, ref, label);
  const comparison = coverageComparison(input, input.checkout, input.failure, input.authority, read);
  const execution = coverageCommand(input.contract, coverageName);
  const artifactRoot = resolve(realpathSync(dirname(input.artifact_root)), basename(input.artifact_root));
  requireInput(!inside(input.checkout, artifactRoot), 'coverage-only proof: artifacts must be outside execution checkout');
  mkdirSync(artifactRoot);
  const store = artifactWriter(artifactRoot);
  const authority = Object.fromEntries(Object.entries(input.authority).map(([key, ref]) =>
    [key, store(`authority-${key}.json`, read(ref, `coverage-only ${key}`))]));
  const environment = { PATH: execution.path, CI: 'true', TZ: 'UTC', LANG: 'C' };
  const run = (name, passed) => {
    const started = performance.now();
    const result = spawnSync(execution.argv[0], execution.argv.slice(1),
      { cwd: input.checkout, env: environment, timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
    const receipt = { exit_code: result.status, signal: result.signal, duration_ms: performance.now() - started,
      stdout: store(`${name}.stdout`, result.stdout ?? Buffer.alloc(0)),
      stderr: store(`${name}.stderr`, result.stderr ?? Buffer.alloc(0)) };
    requireInput(!result.error, `coverage-only proof: ${name} execution failed`);
    coverageTap(receipt, result.stdout.toString(), input.failure, passed);
    return receipt;
  };
  const baseline = run('baseline', true);
  comparison.clean();
  comparison.checkBytes();
  let mutation;
  let mutationPatch;
  try {
    writeFileSync(resolve(input.checkout, coverageSource), comparison.mutated);
    comparison.checkBytes(comparison.mutated);
    mutationPatch = store('mutation.patch', canonicalGit(input.checkout, 'diff', '--binary', '--full-index', '--no-renames'));
    mutation = run('mutation', false);
    comparison.checkBytes(comparison.mutated);
    requireInput(canonicalGit(input.checkout, 'diff', '--binary', '--full-index', '--no-renames')
      .equals(readPreparationArtifact(artifactRoot, mutationPatch, 'coverage-only mutation')),
    'coverage-only proof: execution changed mutation delta');
  } finally {
    writeFileSync(resolve(input.checkout, coverageSource), comparison.source);
    comparison.clean();
    comparison.checkBytes();
  }
  const receipt = { version: 1, kind: coverageStage, complete: true, producer: 'lead',
    issue: input.issue, contract_sha256: input.contract.sha256, ...comparison.binding,
    authority: input.authority, retained_authority: authority, failure: input.failure, execution, environment,
    runner: { version: process.version, sha256: sha256(readFileSync(execution.argv[0])) },
    committed_files: comparison.files.map((bytes, index) => store(`committed-${index}`, bytes)),
    delta: store('delta.patch', comparison.delta), projection: store('projection.patch', comparison.patch),
    mutation_patch: mutationPatch, mutated_source: store('mutated.source', comparison.mutated),
    baseline, mutation, restored: comparison.binding };
  const proof = store('receipt.json', Buffer.from(JSON.stringify(receipt)));
  return { status: 'captured', kind: coverageStage, proof };
}

function admitCoverage(input, reference, readEvidence) {
  const receipt = JSON.parse(readEvidence(reference, coverageStage));
  exact(receipt, ['version', 'kind', 'complete', 'producer', 'issue', 'contract_sha256',
    'previous_head_sha', 'previous_tree_sha', 'head_sha', 'tree_sha', 'repository', 'checkout', 'files',
    'authority', 'retained_authority', 'failure', 'execution', 'environment', 'runner', 'committed_files',
    'delta', 'projection', 'mutation_patch', 'mutated_source', 'baseline', 'mutation', 'restored'], coverageStage);
  const directory = dirname(reference.path);
  requireInput(directory !== '.' && basename(reference.path) === 'receipt.json'
    && receipt.version === 1 && receipt.kind === coverageStage && receipt.complete === true
    && receipt.producer === 'lead' && receipt.issue === input.issue
    && receipt.contract_sha256 === input.contract.sha256, 'coverage-only proof: stale or incomplete receipt');
  const read = (name, ref) => {
    requireInput(ref?.path === name, 'coverage-only proof: rebound artifact name');
    return readEvidence({ ...ref, path: `${directory}/${name}` }, coverageStage);
  };
  const authority = (ref, label) => {
    const key = Object.keys(receipt.authority).find(key => isDeepStrictEqual(receipt.authority[key], ref));
    const original = readPreparationArtifact(input.root, ref, label);
    requireInput(key && original.equals(read(`authority-${key}.json`, receipt.retained_authority[key])),
      'coverage-only proof: original authority changed');
    return original;
  };
  const comparison = coverageComparison(input, receipt.checkout, receipt.failure, receipt.authority, authority);
  requireInput(receipt.checkout !== input.checkout && !inside(receipt.checkout, realpathSync(input.artifact_root))
    && Object.entries(comparison.binding).every(([key, value]) => isDeepStrictEqual(receipt[key], value))
    && isDeepStrictEqual(receipt.restored, comparison.binding)
    && isDeepStrictEqual(receipt.execution, coverageCommand(input.contract, coverageName))
    && isDeepStrictEqual(receipt.runner, { version: process.version, sha256: sha256(readFileSync(receipt.execution.argv[0])) })
    && isDeepStrictEqual(receipt.environment, { PATH: receipt.execution.path, CI: 'true', TZ: 'UTC', LANG: 'C' })
    && read('delta.patch', receipt.delta).equals(comparison.delta)
    && read('projection.patch', receipt.projection).equals(comparison.patch)
    && read('mutated.source', receipt.mutated_source).equals(comparison.mutated)
    && Array.isArray(receipt.committed_files) && receipt.committed_files.length === comparison.files.length
    && comparison.files.every((bytes, index) => read(`committed-${index}`, receipt.committed_files[index]).equals(bytes)),
  'coverage-only proof: rebound source, runner, restoration or delta');
  const mutation = read('mutation.patch', receipt.mutation_patch);
  const removed = mutation.toString().split('\n').filter(line => line.startsWith('-') && !line.startsWith('---'));
  const added = mutation.toString().split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++'));
  const modifiedBlob = execFileSync('git', ['hash-object', '--stdin'], { cwd: comparison.root, input: comparison.mutated }).toString().trim();
  requireInput(added.length === 0 && isDeepStrictEqual(removed, coverageGuard.trimEnd().split('\n').map(line => `-${line}`))
    && mutation.toString().startsWith(`diff --git a/${coverageSource} b/${coverageSource}\n`)
    && mutation.toString().split('\n')[1] === `index ${comparison.binding.files[1].blob}..${modifiedBlob} ${comparison.binding.files[1].mode}`
    && [...mutation.toString().matchAll(/^diff --git /gmu)].length === 1,
  'coverage-only proof: mutation was not the required guard only');
  execFileSync('git', ['apply', '--check', '-'], { cwd: receipt.checkout, input: mutation, stdio: ['pipe', 'pipe', 'pipe'] });
  for (const [name, passed] of [['baseline', true], ['mutation', false]]) {
    const run = receipt[name];
    exact(run, ['exit_code', 'signal', 'duration_ms', 'stdout', 'stderr'], 'coverage-only run');
    const stdout = read(`${name}.stdout`, run.stdout).toString();
    read(`${name}.stderr`, run.stderr);
    coverageTap(run, stdout, receipt.failure, passed);
  }
  return { reference, receipt };
}

function existingToolchain(version) {
  const modules = realpathSync(fileURLToPath(new URL('../../../../node_modules', import.meta.url)));
  const entrypoint = realpathSync(resolve(modules, 'vitest/vitest.mjs'));
  const runtime = createRequire(entrypoint);
  const manifest = JSON.parse(readFileSync(resolve(dirname(entrypoint), 'package.json')));
  const runner = realpathSync(vitestBodyRunner());
  const body = sha256(readFileSync(runner));
  requireInput(manifest.name === 'vitest' && manifest.version === version && body === vitestBodyRunnerHash
    && runner === realpathSync(resolve(dirname(runtime.resolve('@vitest/runner')), 'chunk-artifact.js')),
  `${existingLabel}: requires approved Vitest ${version} and audited runner body`);
  const packageFiles = (root, path = '') => readdirSync(resolve(root, path), { withFileTypes: true })
    .sort((left, right) => left.name < right.name ? -1 : Number(left.name > right.name))
    .flatMap((entry) => {
      const name = path ? `${path}/${entry.name}` : entry.name;
      requireInput(entry.isFile() || entry.isDirectory(), `${existingLabel}: non-regular toolchain file ${name}`);
      return entry.isDirectory() ? packageFiles(root, name) : [[name, sha256(readFileSync(resolve(root, name)))]];
    });
  const executable = realpathSync(process.execPath);
  return { modules, entrypoint, executable, node_version: process.version, node_sha256: sha256(readFileSync(executable)),
    version: manifest.version, vitest_sha256: contractDigest(packageFiles(dirname(entrypoint))),
    runner_sha256: contractDigest(packageFiles(dirname(dirname(runner)))), body_sha256: body,
    vite_sha256: contractDigest(packageFiles(dirname(runtime.resolve('vite/package.json')))), reporter_sha256: reporterHash() };
}

function existingComparison(input, kind = existingStage) {
  const testAssumption = kind === testAssumptionStage;
  requireInput([input.root, input.checkout, input.previous_checkout, input.accepted_contract_path]
    .every((path) => typeof path === 'string' && isAbsolute(path)), `${existingLabel}: invalid absolute paths`);
  validatePreflight(input.contract);
  const { previous_head_sha: previous, head_sha: head } = input.implementation ?? {};
  requireInput(input.issue === input.contract.issue && input.implementation?.mode === 'fix-back'
    && commit(previous) && commit(head), `${existingLabel}: wrong issue/mode/head`);
  requireInput(declaredVitestVersion(input.vitest_version), `${existingLabel}: unsupported explicit Vitest version`);
  const root = realpathSync(input.root);
  const oldCheckout = realpathSync(input.previous_checkout);
  const checkout = realpathSync(input.checkout);
  requireInput(new Set([root, oldCheckout, checkout]).size === 3,
    `${existingLabel}: requires two separate exact-head checkouts`);
  const previousTree = implementationBinding(root, input.implementation, head, input.contract);
  canonicalGit(root, 'merge-base', '--is-ancestor', input.contract.base_sha, previous);
  canonicalGit(root, 'merge-base', '--is-ancestor', previous, head);
  const tree = canonicalText(root, 'rev-parse', `${head}^{tree}`);
  requireInput(canonicalText(root, 'rev-parse', `${previous}^{commit}`, `${previous}^{tree}`, `${head}^{commit}`)
    === `${previous}\n${previousTree}\n${head}` && previousTree !== tree,
  `${existingLabel}: invalid commits/trees`);
  const repo = (path) => realpathSync(resolve(path, canonicalText(path, 'rev-parse', '--git-common-dir')));
  const selected = input.selections;
  requireInput(Array.isArray(selected) && selected.length >= 1 && selected.length <= (testAssumption ? 1 : 4),
    `${existingLabel}: expected one to four selections`);
  for (const failure of selected) {
    exact(failure, ['file', 'line', 'test', ...(testAssumption ? ['missing_directory'] : [])], `${existingLabel} selection`);
    requireInput(pathSafe(failure.file) && /^tooling\/[A-Za-z0-9_./-]+\.test\.ts$/u.test(failure.file)
      && Number.isSafeInteger(failure.line) && failure.line > 0 && typeof failure.test === 'string'
      && failure.test.length <= 400 && failure.test.trim() === failure.test && failure.test.length > 0
      && !/[\x00-\x1f\x7f\u2028\u2029]/u.test(failure.test), `${existingLabel}: invalid selector`);
  }
  requireInput(new Set(selected.map(({file, test}) => `${file}\0${test}`)).size === selected.length,
    `${existingLabel}: duplicate test selection`);
  const testFiles = [...new Set(selected.map(({ file }) => file))].sort();
  let correction;
  if (testAssumption) {
    const [{ file, missing_directory: directory }] = selected;
    requireInput(typeof directory === 'string' && /^[A-Za-z0-9_-]+$/u.test(directory)
      && input.contract.scope.includes(file) && input.contract.predicted_files.includes(file),
    'test-assumption Vitest: expected an explicitly approved test and missing top-level directory');
    requireInput(canonicalGit(root, 'diff', '--name-status', '--no-renames', '-z', previous, head)
      .equals(Buffer.from(`M\0${file}\0`)), 'test-assumption Vitest: expected exactly one modified test file');
    const mode = (sha) => /^100(?:644|755) blob /u.exec(canonicalText(root, '--literal-pathspecs', 'ls-tree', sha, '--', file))?.[0];
    requireInput(mode(previous) && mode(previous) === mode(head),
      'test-assumption Vitest: test must retain its regular Git mode');
    correction = canonicalGit(root, 'diff', '--binary', '--full-index', '--no-renames', previous, head);
    requireInput(correction.length > 0, 'test-assumption Vitest: empty correction');
  }
  const configPaths = [existingConfig, '.env', '.env.local', '.env.test', '.env.test.local',
    'tsconfig.json', 'tsconfig.base.json', 'tsconfig.tools.json', 'tooling/ci/local-verification-manifest.json',
    'tooling/babel/babel.config.cjs', 'tooling/vitest/src', 'tooling/vite/src', 'packages/vite/src'];
  const inventory = (commitSha) => nulPaths(canonicalGit(root, '--literal-pathspecs', 'ls-tree', '-r',
    '--name-only', '-z', commitSha, '--', ...configPaths)).filter((file) => !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file));
  const configs = inventory(previous);
  requireInput(configs.includes(existingConfig) && isDeepStrictEqual(configs, inventory(head)),
    `${existingLabel}: changed or missing runner config inventory`);
  const fileBinding = (worktree, commitSha, path) => {
    requireInput(pathSafe(path), `${existingLabel}: non-local config or setup file`);
    const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t/u.exec(canonicalText(root, '--literal-pathspecs',
      'ls-tree', commitSha, '--', path));
    requireInput(entry, `${existingLabel}: expected regular tracked file ${path}`);
    const bytes = checkoutFile(worktree, path, existingLabel);
    requireInput(bytes.equals(canonicalGit(root, 'cat-file', 'blob', entry[1])),
      `${existingLabel}: ${path} differs from committed bytes`);
    return { blob_sha: entry[1], ...bytesReference(path, bytes) };
  };
  const binding = (worktree, commitSha, treeSha, runner, setupFiles) => {
    requireInput(canonicalText(worktree, 'rev-parse', '--show-toplevel') === worktree && repo(worktree) === repo(root)
      && canonicalText(worktree, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${commitSha}\n${treeSha}`
      && canonicalGit(worktree, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none').length === 0
      && nulPaths(canonicalGit(worktree, 'ls-files', '-v', '-z')).every((path) => path.startsWith('H '))
      && nulPaths(canonicalGit(worktree, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'))
        .every((path) => path === 'node_modules' || path === 'node_modules/'),
    `${existingLabel}: wrong head, dirty checkout or hidden/untracked inputs`);
    requireInput(realpathSync(resolve(worktree, 'node_modules')) === runner.modules
      && realpathSync(resolve(worktree, existingEntrypoint)) === runner.entrypoint,
    `${existingLabel}: checkout must use the same approved installed runner`);
    return { head_sha: commitSha, tree_sha: treeSha, checkout: worktree,
      tests: testFiles.map((path) => fileBinding(worktree, commitSha, path)),
      config: configs.map((path) => fileBinding(worktree, commitSha, path)),
      setup: setupFiles.map((path) => fileBinding(worktree, commitSha, path)) };
  };
  const observe = (setupFiles = []) => {
    requireInput(isDeepStrictEqual(JSON.parse(readFileSync(input.accepted_contract_path)), input.contract),
      `${existingLabel}: stale accepted contract`);
    const runner = existingToolchain(input.vitest_version);
    const red = binding(oldCheckout, previous, previousTree, runner, setupFiles);
    const green = binding(checkout, head, tree, runner, setupFiles);
    if (testAssumption) {
      const directory = selected[0].missing_directory;
      requireInput(!isDeepStrictEqual(red.tests, green.tests) &&
        [previous, head].every((sha) => canonicalGit(root, '--literal-pathspecs', 'ls-tree', sha, '--', directory).length === 0) &&
        [oldCheckout, checkout].every((worktree) => absent(resolve(worktree, directory))),
      'test-assumption Vitest: expected changed test bytes and absent committed/local directory at both heads');
    } else {
      requireInput(isDeepStrictEqual(red.tests, green.tests), `${existingLabel}: selected committed test bytes changed`);
    }
    requireInput(isDeepStrictEqual(red.config, green.config) && isDeepStrictEqual(red.setup, green.setup),
      `${existingLabel}: runner config or setup bytes changed`);
    return { runner, red, green };
  };
  return { observe, selected, root, checkout, oldCheckout, previous, previousTree, head, tree, kind, correction };
}

function existingRun(comparison, artifactRoot, issue, contract) {
  const { observe, selected, previous, previousTree, head, tree, kind, correction } = comparison;
  const testAssumption = kind === testAssumptionStage;
  const before = observe();
  const store = (path, bytes) => {
    writeFileSync(resolve(artifactRoot, path), bytes, { flag: 'wx', mode: 0o444 });
    return bytesReference(path, bytes);
  };
  const pairs = selected.map((failure, index) => {
    // Vitest's reporter joins the name chain with " > "; its name filter joins it with spaces.
    const pattern = `^${failure.test.replaceAll(' > ', ' ').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`;
    const argv = [before.runner.executable, existingEntrypoint, 'run', '--project=tooling',
      `--config=${existingConfig}`, '--configLoader=bundle', failure.file, `--testNamePattern=${pattern}`,
      `--reporter=${fileURLToPath(reporterPath)}`, `--outputFile=${reportPath}`, '--maxWorkers=1',
      '--no-file-parallelism', '--no-cache', '--no-color'];
    const command = ['node', ...argv.slice(1)].map((arg) => /^[\w./=:-]+$/u.test(arg)
      ? arg : `'${arg.replaceAll("'", "'\\''")}'`).join(' ');
    const run = (phase, state, exit) => {
      const stem = `${index}-${phase}`;
      const resultsPath = `${stem}.report.json`;
      requireInput(isDeepStrictEqual(before, observe()), `${existingLabel}: observation changed before capture`);
      const { result, runID, duration } = runEvidenceCommand(before[phase].checkout, argv, {
        runner: 'vitest', executable: before.runner.executable, existingOutput: resolve(artifactRoot, resultsPath),
      });
      const stdout = store(`${stem}.stdout`, result.stdout ?? Buffer.alloc(0));
      const stderr = store(`${stem}.stderr`, result.stderr ?? Buffer.alloc(0));
      requireInput(!result.error && result.status === exit && result.signal === null,
        `${existingLabel} ${stem}: unexpected exit=${result.status}, signal=${result.signal}: ${result.error?.message ?? ''}`);
      const { report, completion } = vitestCompletion(artifactRoot, result, runID, `${existingLabel} ${stem}`, resultsPath);
      const parsed = vitestProof(report, failure, state, testAssumption);
      requireInput(parsed.settings?.testNamePattern === new RegExp(pattern, 'u').source && Array.isArray(parsed.settings.setupFiles),
        `${existingLabel}: runner did not use the exact selector and tooling settings`);
      const observed = observe(parsed.settings.setupFiles);
      const withoutSetup = ({ setup: _setup, ...binding }) => ({ ...binding, setup: [] });
      requireInput(isDeepStrictEqual(before, { runner: observed.runner,
        red: withoutSetup(observed.red), green: withoutSetup(observed.green) }),
      `${existingLabel}: observation changed during capture`);
      return { run_id: runID, exit_code: result.status, signal: result.signal, duration_ms: duration, stdout, stderr,
        test_results: bytesReference(resultsPath, report), completion: store(`${stem}.fd3`, completion),
        settings: parsed.settings, setup: observed[phase].setup };
    };
    const red = run('red', 'failed', 1);
    const green = run('green', 'passed', 0);
    requireInput(isDeepStrictEqual(red.settings, green.settings) && isDeepStrictEqual(red.setup, green.setup),
      `${existingLabel}: RED and GREEN used different runner settings`);
    return { failure, command, argv, red, green };
  });
  const receipt = { version: 1, complete: true, producer: 'lead', kind, issue,
    evidence_scope: testAssumption ? testAssumptionEvidenceScope : existingEvidenceScope,
    contract_sha256: contract.sha256, previous_head_sha: previous, previous_tree_sha: previousTree, head_sha: head, tree_sha: tree,
    runner: before.runner, previous_checkout: before.red.checkout, checkout: before.green.checkout,
    config: before.red.config, tests: before.red.tests, pairs,
    ...(testAssumption ? { corrected_tests: before.green.tests, correction: store('correction.patch', correction) } : {}) };
  const reference = store('receipt.json', Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
  return { reference, receipt };
}

function captureExistingVitest(input, kind = existingStage) {
  exact(input, ['version', 'stage', 'root', 'checkout', 'previous_checkout', 'artifact_root', 'accepted_contract_path',
    'issue', 'contract', 'implementation', 'vitest_version', 'selections'], existingLabel);
  requireInput(input.version === 1 && input.stage === kind && typeof input.artifact_root === 'string'
    && isAbsolute(input.artifact_root), `${existingLabel}: invalid stage/artifact root`);
  const comparison = existingComparison(input, kind);
  const artifactRoot = resolve(realpathSync(dirname(input.artifact_root)), basename(input.artifact_root));
  requireInput(!inside(comparison.checkout, artifactRoot) && !inside(comparison.oldCheckout, artifactRoot),
    `${existingLabel}: artifacts must be outside execution checkouts`);
  mkdirSync(artifactRoot);
  const { reference } = existingRun(comparison, artifactRoot, input.issue, input.contract);
  return { status: 'captured', kind, proof: reference };
}

function observeFrozenInstallCheckout(comparison, install, sharedModules) {
  const cwd = install.cwd;
  requireInput(typeof cwd === 'string' && isAbsolute(cwd) && realpathSync(cwd) === cwd
    && ![comparison.root, comparison.checkout, comparison.oldCheckout].includes(cwd)
    && canonicalText(cwd, 'rev-parse', '--show-toplevel') === cwd
    && realpathSync(resolve(cwd, canonicalText(cwd, 'rev-parse', '--git-common-dir')))
      === realpathSync(resolve(comparison.root, canonicalText(comparison.root, 'rev-parse', '--git-common-dir')))
    && canonicalText(cwd, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${comparison.head}\n${comparison.tree}`
    && canonicalText(cwd, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') === ''
    && nulPaths(canonicalGit(cwd, 'ls-files', '-v', '-z')).every((path) => path.startsWith('H '))
    && resolve(cwd, 'node_modules') !== sharedModules
    && lstatSync(resolve(cwd, 'node_modules')).isDirectory(),
  `${existingLabel}: frozen install must use a separate clean current-head checkout with its own node_modules`);
}

function admitExistingVitest(input, reference, readEvidence, frozenInstall, kind = existingStage) {
  const testAssumption = kind === testAssumptionStage;
  const receipt = JSON.parse(readEvidence(reference, existingLabel));
  const directory = dirname(reference.path);
  requireInput(directory !== '.' && basename(reference.path) === 'receipt.json' && Array.isArray(receipt?.pairs),
    `${existingLabel}: missing comparison subdirectory or receipt`);
  const comparison = existingComparison({ ...input, previous_checkout: receipt.previous_checkout,
    vitest_version: receipt.runner?.version, selections: receipt.pairs.map((pair) => pair.failure) }, kind);
  const artifactRoot = realpathSync(input.artifact_root);
  requireInput(!inside(comparison.checkout, artifactRoot) && !inside(comparison.oldCheckout, artifactRoot),
    `${existingLabel}: artifacts must be outside execution checkouts`);
  const before = comparison.observe();
  requireInput(receipt.version === 1 && receipt.complete === true && receipt.producer === 'lead'
    && receipt.kind === kind && receipt.issue === input.issue && receipt.contract_sha256 === input.contract.sha256
    && receipt.previous_head_sha === before.red.head_sha && receipt.previous_tree_sha === before.red.tree_sha
    && receipt.head_sha === before.green.head_sha && receipt.tree_sha === before.green.tree_sha
    && receipt.checkout === before.green.checkout && receipt.previous_checkout === before.red.checkout
    && isDeepStrictEqual(receipt.evidence_scope, testAssumption ? testAssumptionEvidenceScope : existingEvidenceScope)
    && isDeepStrictEqual(receipt.runner, before.runner)
    && isDeepStrictEqual(receipt.config, before.red.config) && isDeepStrictEqual(receipt.tests, before.red.tests),
  `${existingLabel}: stale receipt issue/contract/head/tree/checkout or runner`);
  if (testAssumption) {
    requireInput(isDeepStrictEqual(receipt.corrected_tests, before.green.tests) &&
      receipt.correction?.path === 'correction.patch' &&
      readEvidence({ ...receipt.correction, path: `${directory}/correction.patch` }, 'test-assumption correction')
        .equals(comparison.correction), 'test-assumption Vitest: stale or altered correction');
  }
  const inspect = (proof, prefix, read) => {
    const runs = new Set();
    return { ...proof, pairs: proof.pairs.map((pair, index) => {
      const inspectRun = (phase, state, exit) => {
        const run = pair[phase];
        const readFile = (key, suffix) => {
          const path = `${index}-${phase}.${suffix}`;
          requireInput(run[key]?.path === path, `${existingLabel}: rebound ${key} artifact`);
          return read({ ...run[key], path: `${prefix}/${path}` }, `${existingLabel} ${key}`);
        };
        readFile('stdout', 'stdout');
        readFile('stderr', 'stderr');
        const results = readFile('test_results', 'report.json');
        requireInput(readFile('completion', 'fd3').equals(results) && !runs.has(run.run_id)
          && run.exit_code === exit && run.signal === null && Number.isFinite(run.duration_ms) && run.duration_ms >= 0,
        `${existingLabel}: inconsistent runner completion`);
        requireVitestRun(results, run.run_id, existingLabel);
        runs.add(run.run_id);
        const { run_id: _id, ...report } = vitestProof(results, pair.failure, state, testAssumption);
        const { run_id: _run, duration_ms: _duration, test_results: _result, completion: _completion, ...stable } = run;
        return { ...stable, report };
      };
      return { ...pair, red: inspectRun('red', 'failed', 1), green: inspectRun('green', 'passed', 0) };
    }) };
  };
  observeFrozenInstallCheckout(comparison, frozenInstall, before.runner.modules);
  const captured = inspect(receipt, directory, readEvidence);
  const freshRoot = mkdtempSync(resolve(artifactRoot, 'existing-vitest-replay-'));
  const replay = existingRun(comparison, freshRoot, input.issue, input.contract);
  const replayDirectory = basename(freshRoot);
  requireInput(isDeepStrictEqual(captured, inspect(replay.receipt, replayDirectory,
    (ref, label) => readPreparationArtifact(artifactRoot, ref, label))),
  `${existingLabel}: stale or altered receipt differs from fresh replay`);
  observeFrozenInstallCheckout(comparison, frozenInstall, before.runner.modules);
  return { reference, receipt, frozen_install: frozenInstall,
    replay: { reference: { ...replay.reference, path: `${replayDirectory}/${replay.reference.path}` },
    receipt: replay.receipt } };
}

// This lead preparation mode is separate from issue-implement/reviewer authority.
const captureFixBackRed = (input) => {
  exact(input, ['version', 'stage', 'root', 'checkout', 'artifact_root', 'issue', 'contract',
    'implementation', 'command', 'argv', 'regression_patch', 'failure'], 'RED capture');
  requireInput(input.version === 1 && input.stage === 'fix-back-red'
    && [input.root, input.checkout, input.artifact_root].every((path) => typeof path === 'string' && isAbsolute(path)),
  'RED capture: invalid stage/paths');
  try { validatePreflight(input.contract); }
  catch (error) { throw new WorkflowPreparationError(`RED capture: ${error.message}`); }
  requireInput(input.issue === input.contract.issue && input.implementation?.mode === 'fix-back',
    'RED capture: wrong issue/mode');
  const previousTree = implementationBinding(input.root, input.implementation, input.implementation.head_sha, input.contract);
  const root = realpathSync(input.root);
  const checkout = realpathSync(input.checkout);
  requireInput(root !== checkout && text(checkout, 'rev-parse', 'HEAD') === input.implementation.previous_head_sha
    && text(checkout, 'rev-parse', 'HEAD^{tree}') === previousTree
    && text(checkout, 'status', '--porcelain=v1', '--untracked-files=all') === ''
    && realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
      === realpathSync(resolve(checkout, text(checkout, 'rev-parse', '--git-common-dir'))),
  'RED capture: requires a clean separate previous-head checkout in the same repository');
  const patch = readPreparationArtifact(root, input.regression_patch, 'RED patch');
  const paths = regressionPatch(root, input.implementation, patch, input.failure);
  const replay = checkApprovedProjection(root, input, patch);
  return runProjectedRed(input, checkout, previousTree, patch, paths, replay ? 'replay' : 'ordinary');
};

function runProjectedRed(input, checkout, previousTree, patch, paths, phase) {
  const first = phase === 'first';
  const execution = redCommand(input.command, input.argv, paths, checkout);
  const { runner } = execution;
  if (runner === 'vitest') {
    requireInput(input.argv[4] === input.failure.file, 'RED Vitest command: wrong projected file');
    freshVitestOutput(checkout, [reportPath], 'RED Vitest command');
  }
  // Exclusive creation prevents overwriting an earlier command's evidence.
  mkdirSync(input.artifact_root);
  const store = artifactWriter(input.artifact_root);
  const regression_patch = store('regression.patch', patch);
  const projection = store('projection.json', Buffer.from(JSON.stringify({
    kind: 'projection-input', issue: input.issue, previous_head_sha: input.implementation.previous_head_sha,
    previous_tree_sha: previousTree, head_sha: input.implementation.head_sha, contract_sha256: input.contract.sha256,
    command: input.command, argv: input.argv, expected_failure: input.failure, regression_patch,
  })));
  if (first) {
    // Reject mode changes, renames and noncanonical paths before touching working files.
    execFileSync('git', ['--no-replace-objects', 'apply', '--cached', '-'], { cwd: checkout, input: patch });
    requireInput(canonicalGit(checkout, 'diff', '--cached', '--binary', '--full-index', '--no-renames').equals(patch)
      && paths.every(path => /^100(?:644|755) /u.test(canonicalText(checkout, '--literal-pathspecs', 'ls-files', '-s', '--', path))),
    'first RED: noncanonical or non-regular projection');
    canonicalGit(checkout, '--literal-pathspecs', 'checkout-index', '-f', '--', ...paths);
  } else {
    execFileSync('git', ['apply', '--index', '-'], { cwd: checkout, input: patch });
  }
  if (first) {
    verifyFirstProjection(checkout, input.implementation.previous_head_sha, patch, paths);
  }
  if (runner === 'tap' && phase !== 'ordinary') execution.runner = 'first-tap';
  const { result, runID, duration } = runEvidenceCommand(checkout, input.argv, execution);
  const stdout = store('stdout', result.stdout ?? Buffer.alloc(0));
  const stderr = store('stderr', result.stderr ?? Buffer.alloc(0));
  const observation = store('observation.json', Buffer.from(JSON.stringify({ kind: 'projection-observation', projection,
    exit_code: result.status, signal: result.signal, duration_ms: duration, stdout, stderr })));
  requireInput(!result.error, `RED capture: spawn/stream failure: ${result.error?.message}`);
  requireInput(text(checkout, 'rev-parse', 'HEAD') === input.implementation.previous_head_sha
    && git(checkout, 'diff', '--cached', '--binary', '--full-index', '--no-renames').equals(patch)
    && text(checkout, 'diff', '--name-only') === ''
    && text(checkout, 'ls-files', '--others', '--exclude-standard') === '',
  'RED capture: reproduction changed beyond the regression patch');
  const receipt = { version: 1, complete: true, producer: 'lead', issue: input.issue,
    previous_head_sha: input.implementation.previous_head_sha, head_sha: input.implementation.head_sha,
    previous_tree_sha: previousTree, contract_sha256: input.contract.sha256,
    command: input.command, argv: input.argv, regression_patch,
    exit_code: result.status, signal: result.signal, duration_ms: duration, stdout, stderr, failure: input.failure };
  if (first) {
    verifyFirstProjection(checkout, input.implementation.previous_head_sha, patch, paths);
    receipt.observation = observation;
  }
  if (runner === 'vitest') {
    requireInput(receipt.exit_code === 1 && receipt.signal === null,
      'RED Vitest capture: expected completed failing runner');
    const { report, completion } = vitestCompletion(checkout, result, runID, 'RED Vitest capture');
    if (first) receipt.completion = store('vitest.fd3', completion);
    receipt.test_results = store('vitest.json', report);
    vitestProof(report, receipt.failure, 'failed');
  } else if (phase !== 'ordinary') {
    if (!first) receipt.capture_checkout = checkout;
    firstTap(receipt, result.stdout.toString(), receipt.failure, false, checkout);
  } else redAssertion(receipt, result.stdout.toString());
  const reference = store('receipt.json', Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
  return { status: 'captured', kind: 'fix-back-red', receipt: reference };
}

const firstRedStage = 'fix-back-first-red';
const firstRedDirectory = (root, issue, previous) => resolve(root, '.omo', `${firstRedStage}-${issue}-${previous}`);
const selectionOf = ({ command, argv, failure }) => ({ command, argv, failure });

function checkFirstRedBlock(root, issue, observation, input) {
  const fact = observation.facts?.review;
  if (fact?.value?.verdict !== 'block' || !commit(fact.head)) return;
  const directory = firstRedDirectory(root, issue, fact.head);
  if (absent(directory)) return;
  requireInput(input.implementation?.mode === 'fix-back' && input.implementation.previous_head_sha === fact.head
    && input.fix_back_first_red && Array.isArray(input.fix_back_red),
  'first RED: current BLOCK requires the original previous head and all projected pairs');
  return directory;
}

function checkFirstRedDelivery(root, issue, observation, common) {
  const directory = checkFirstRedBlock(root, issue, observation, common);
  if (!directory && !Object.hasOwn(common, 'fix_back_first_red')) return;
  requireInput(directory && common.fix_back_first_red.reference, 'first RED: missing current BLOCK or delivery reference');
  const { reference, ...retained } = common.fix_back_first_red;
  const original = readFirstRed(directory, null, { ...common, root, fix_back_first_red: reference }, observation);
  requireInput(isDeepStrictEqual(retained, original) && common.fix_back_red.length === original.findings.length,
    'first RED: delivered evidence differs from current BLOCK');
  const previousTree = implementationBinding(root, common.implementation, observation.headSha, observation.preflight);
  const context = { input: common, root, tree: common.tree_sha, first: original,
    read: (ref, label) => readPreparationArtifact(common.artifact_root, ref, label) };
  for (const [index, pair] of common.fix_back_red.entries()) {
    exact(pair, ['reference', 'receipt'], 'first RED delivery pair');
    const replay = readProjectedRed(common, root, common.checkout, previousTree, pair.reference, original, index);
    requireInput(isDeepStrictEqual(pair.receipt, replay.receipt), 'first RED: delivered replay receipt differs from capture');
    const matches = common.evidence.filter(check => check.command === replay.receipt.command);
    requireInput(matches.length === 1 && common.required_checks.filter(command => command === replay.receipt.command).length === 1,
      'first RED: expected one corresponding GREEN command');
    readFocusedCheck(context, matches[0], replay.receipt);
  }
}

function firstTap(run, stdout, failure, passed, checkout) {
  const entries = [...stdout.matchAll(/^(?:not )?ok \d+ - (.+)$/gmu)];
  requireInput(run.exit_code === (passed ? 0 : 1) && run.signal === null
    && entries.length === 1 && entries[0][1] === failure.test
    && /^# tests 1$/mu.test(stdout) && /^# cancelled 0$/mu.test(stdout)
    && /^# skipped 0$/mu.test(stdout) && /^# todo 0$/mu.test(stdout)
    && (passed ? /^ok 1 - /mu.test(stdout) && /^# pass 1$/mu.test(stdout) && /^# fail 0$/mu.test(stdout)
      : /^# pass 0$/mu.test(stdout)), 'first RED: expected one completed named assertion');
  if (!passed) {
    const diagnostic = redAssertion(run, stdout);
    const frame = /^  stack: \|-?\n    ([^\n]+)/mu.exec(diagnostic)?.[1];
    const source = /^(?:[^()]* \()?((?:file:\/\/)?\/.+):([1-9]\d*):[1-9]\d*\)?$/u.exec(frame);
    const expected = resolve(checkout, failure.file);
    requireInput(source && (source[1] === expected || source[1] === pathToFileURL(expected).href)
      && source[2] === String(failure.line) && realpathSync(expected) === expected && statSync(expected).isFile(),
      'first RED: assertion must originate at the selected first source frame');
  }
}

function verifyFirstProjection(checkout, previous, patch, paths) {
  requireInput(canonicalText(checkout, 'rev-parse', 'HEAD') === previous
    && canonicalGit(checkout, 'diff', '--cached', '--binary', '--full-index', '--no-renames', previous).equals(patch)
    && !canonicalGit(checkout, 'diff', '--name-only', '--ignore-submodules=none').length
    && !canonicalGit(checkout, 'ls-files', '--others', '--exclude-standard').length
    && nulPaths(canonicalGit(checkout, 'ls-files', '-v', '-z')).every(row => row.startsWith('H '))
    && paths.every(path => realpathSync(resolve(checkout, path)) === resolve(checkout, path)),
  'first RED: expected only the exact approved regular test projection');
}

function firstRedInputs(request) {
  exact(request, ['version', 'stage', 'wrapper', 'observation', 'regression_patch', 'selections',
    ...(Object.hasOwn(request, 'setup_reentry') ? ['setup_reentry'] : [])], 'first RED');
  const { wrapper, selections } = request;
  const { root, input: assignment, contract } = wrapper;
  assertIssueImplementInput(assignment);
  validatePreflight(contract);
  const { issue_number: issue, starting_head_sha: previous, blockers } = assignment;
  const owner = ref => {
    requireInput(ref?.path?.startsWith('.omo/'), 'first RED: retain original inputs in owner storage');
    return readPreparationArtifact(root, ref, 'first RED input', resolve(root, assignment.worktree));
  };
  const { issue: plannedIssue, obs, decision } = JSON.parse(owner(request.observation));
  const fact = obs.facts?.review;
  const policy = evaluatePreflight(contract, { ...obs, issue });
  const review = validateReviewFact(obs.review, previous, policy.policy);
  requireInput(request.version === 1 && request.stage === firstRedStage && assignment.mode === 'fix-back'
    && assignment.preflight_sha256 === contract.sha256 && plannedIssue === issue
    && decision.action === 'fix-back' && decision.reason === 'review-block' && decision.head === previous
    && obs.headSha === previous && obs.branch === assignment.branch && obs.laneId === assignment.lane_id
    && obs.worktree === resolve(root, assignment.worktree) && !obs.observationFailures?.length
    && isDeepStrictEqual(obs.preflight, contract) && policy.valid && isDeepStrictEqual(obs.preflightPolicy, policy.policy)
    && fact?.head === previous && isDeepStrictEqual(fact.value, obs.review)
    && Number.isFinite(Date.parse(fact.accepted_at)) && fact.accepted_at === obs.reviewAcceptedAt
    && review.verdict === 'block' && isDeepStrictEqual(review.blockers, blockers)
    && blockers.length && blockers.every(({ reviewer }) => ['code', 'contract'].includes(reviewer)
      && review.reviews.some(axis => axis.reviewer === reviewer && axis.agent === `fluo-${reviewer}-reviewer`
        && axis.verdict_signal === 'BLOCK'))
    && Array.isArray(selections) && selections.length === blockers.length
    && list(selections.map(s => s.command)) && list(selections.map(s => s.checkout))
    && list(selections.map(s => `${s.failure.file}:${s.failure.test}`)),
  'first RED: expected the original unresolved review BLOCK and one distinct selection per product finding');
  const patch = owner(request.regression_patch);
  for (const [index, selection] of selections.entries()) {
    exact(selection, ['signature', 'checkout', 'command', 'argv', 'failure'], 'first RED selection');
    const { argv, command, failure } = selection;
    const paths = regressionPaths(root, patch, failure);
    requireInput(selection.signature === blockers[index].signature
      && evaluatePreflight(contract, { ...obs, issue, changedFiles: paths }).valid
      && paths.every(path => !path.startsWith('-') && (/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path)
        || /(?:^|\/)(?:fixtures|__fixtures__|test-fixtures)\//u.test(path)))
      && Array.isArray(argv) && argv[0] === process.execPath
      && [quoteRunner(['node', ...argv.slice(1)]), quoteRunner(argv)].includes(command)
      && (argv[1] === 'node_modules/vitest/vitest.mjs' ? argv[4] === failure.file
        : argv.length === 5 && argv[3].startsWith('--test-name-pattern=') && argv[4] === failure.file),
    'first RED: wrong blocker, scope, runner or selection');
  }
  return { issue, previous, patch, fact, obs, tree: canonicalText(root, 'rev-parse', `${previous}^{tree}`) };
}

// Match run-workspace-build-closure's inherited launcher selection. Package build
// scripts also invoke pnpm directly, even when npm starts the lifecycle.
function checkFirstBuild(checkout) {
  const agent = process.env.npm_config_user_agent ?? '';
  const script = process.env.npm_execpath ?? '';
  const launcher = ['pnpm', 'yarn'].find(name => agent.startsWith(`${name}/`) || script.includes(name)) ?? 'npm';
  const directories = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  for (const name of new Set([launcher, 'node', 'pnpm'])) {
    requireInput(executableOnPath(checkout, directories, name), `first RED: missing ${name} on inherited build PATH`);
  }
  for (const name of ['babel', 'tsc']) {
    requireInput(executableOnPath(checkout, ['node_modules/.bin'], name), `first RED: missing build tool ${name}`);
  }
}

// Offline inspection only: no checkout, lane observation or execution authority.
export function readFailedSetup(directory, phase = 'start') {
  const original = resolve(directory);
  const expected = ['0', 'approved.json'];
  if (phase === 'read') expected.push('receipt.json');
  if (phase !== 'start') {
    const history = resolve(original, 'setup-reentry');
    requireInput(realpathSync(history) === history, 'first RED: redirected setup reentry');
    expected.push('setup-reentry');
  }
  const files = ['observation.json', 'projection.json', 'regression.patch', 'stderr', 'stdout', 'vitest.fd3', 'vitest.json'];
  requireInput(realpathSync(original) === original && realpathSync(resolve(original, '0')) === resolve(original, '0')
    && isDeepStrictEqual(readdirSync(original).sort(), expected)
    && isDeepStrictEqual(readdirSync(resolve(original, '0')).sort(), files),
  'first RED: expected lead approval and a single complete failed setup');
  const entries = ['approved.json', ...files.map(name => `0/${name}`)].map(path => {
    const file = resolve(original, path);
    const stat = lstatSync(file);
    requireInput(stat.isFile() && stat.nlink === 1, 'first RED: aliased setup evidence');
    return [path, readFileSync(file)];
  });
  const bytes = Object.fromEntries(entries);
  const approved = JSON.parse(bytes['approved.json']);
  const { issue_number: issue, starting_head_sha: previous, preflight_sha256 } = approved.wrapper.input;
  const { command, argv, failure } = approved.selections[0];
  const { previous_tree_sha } = JSON.parse(bytes['0/projection.json']);
  const ref = path => ({ path, bytes: bytes[`0/${path}`].length, sha256: sha256(bytes[`0/${path}`]) });
  const { duration_ms } = JSON.parse(bytes['0/observation.json']);
  const report = bytes['0/vitest.json'];
  const { run_id } = JSON.parse(report);
  const diagnostic = stripVTControlCharacters(bytes['0/stderr'].toString());
  requireInput(commit(previous_tree_sha) && argv[1] === 'node_modules/vitest/vitest.mjs'
    && ref('regression.patch').sha256 === approved.regression_patch.sha256
    && isDeepStrictEqual(JSON.parse(bytes['0/projection.json']), { kind: 'projection-input', issue,
      previous_head_sha: previous, previous_tree_sha, contract_sha256: preflight_sha256,
      command, argv, expected_failure: failure, regression_patch: ref('regression.patch') })
    && Number.isFinite(duration_ms) && duration_ms > 0
    && isDeepStrictEqual(JSON.parse(bytes['0/observation.json']), { kind: 'projection-observation',
      projection: ref('projection.json'), exit_code: 1, signal: null, duration_ms, stdout: ref('stdout'), stderr: ref('stderr') })
    && digest(run_id) && report.equals(bytes['0/vitest.fd3'])
    && report.equals(Buffer.from(JSON.stringify({ version: 1, runner: 'vitest', reporter_sha256: reporterHash(),
      run_id, complete: true, reason: 'failed', unhandled: [], modules: [], suites: [], tests: [], stats: { passed: 0, failed: 0 } })))
    && /^\s*❯ TestProject\._initializeGlobalSetup .*\/vitest\/dist\//mu.test(diagnostic)
    && /^\s*❯ Vitest\.initializeGlobalSetup .*\/vitest\/dist\//mu.test(diagnostic),
  'first RED: expected authenticated global setup failure before collection');
  return { approved, previous_tree_sha, report, sha256: sha256(JSON.stringify(entries.map(([path, file]) => [path, sha256(file)]))) };
}

function checkSetupReentry(request, { issue, previous, tree, patch }, phase) {
  const { setup_reentry: approval, selections, ...unchanged } = request;
  const { root } = request.wrapper;
  exact(approval, ['approved_by', 'sha256', ...(Object.hasOwn(approval, 'reporter_names') ? ['reporter_names'] : [])],
    'first RED setup reentry');
  const failed = readFailedSetup(firstRedDirectory(root, issue, previous), phase);
  requireInput(approval.approved_by === 'lead' && failed.sha256 === approval.sha256 && failed.previous_tree_sha === tree,
    'first RED: failed setup digest mismatch or missing lead approval');
  const { selections: prior, ...originalInput } = failed.approved;
  firstRedInputs(failed.approved);
  const identity = ({ checkout, ...selection }) => selection;
  const corrections = [];
  const expected = prior.map((original, index) => {
    const { signature, argv, failure } = original;
    const fullName = selections[index]?.failure.test;
    if (failure.test === fullName) return identity(original);
    // Only reconstruct the CLI selector. The proof still requires the exact reporter fullName.
    const parts = fullName?.split(' > ') ?? [];
    const title = parts.join(' ');
    const pattern = title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    requireInput(argv[1] === 'node_modules/vitest/vitest.mjs' && parts.length > 1
      && parts.every(part => part && part.trim() === part && !/[>\x00-\x1f\x7f\u2028\u2029]/u.test(part))
      && title === failure.test && argv[5] === `--testNamePattern=^${pattern}$`,
    'first RED: nested reporter name must reconstruct the original exact Vitest selector');
    corrections.push({ signature, full_name: fullName });
    return { ...identity(original), failure: { ...failure, test: fullName } };
  });
  requireInput(isDeepStrictEqual(approval.reporter_names, corrections.length ? corrections : undefined)
    && list(corrections.map(row => row.signature)) && list(corrections.map(row => row.full_name)),
  'first RED: expected one explicit lead approval per corrected reporter name in blocker order');
  requireInput(isDeepStrictEqual(originalInput, unchanged) && isDeepStrictEqual(expected, selections.map(identity))
    && selections.every(next => prior.every(old => next.checkout !== old.checkout)),
  'first RED: changed approval or reused setup checkout');
  const { checkout, command, argv, failure } = prior[0];
  requireInput(redCommand(command, argv, [failure.file], checkout).runner === 'vitest'
    && realpathSync(checkout) === checkout && dirname(checkout) === resolve(root, '.worktrees')
    && !canonicalText(checkout, 'branch', '--show-current')
    && canonicalText(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')
      === canonicalText(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    && failed.report.equals(checkoutFile(checkout, reportPath, 'first RED setup')),
  'first RED: invalid original setup checkout');
  verifyFirstProjection(checkout, previous, patch, regressionPaths(root, patch, failure));
  return prior.map(selection => selection.checkout);
}

function captureFirstRed(request) {
  const { wrapper, selections } = request;
  const { root, contract } = wrapper;
  prepareImplement(wrapper);
  const binding = firstRedInputs(request);
  const { issue, previous, patch, tree, obs } = binding;
  const original = firstRedDirectory(root, issue, previous);
  const reentry = Object.hasOwn(request, 'setup_reentry');
  const prefix = reentry ? 'setup-reentry/' : '';
  const directory = resolve(original, prefix);
  if (reentry) checkSetupReentry(request, binding, 'start');
  const base = canonicalText(root, 'merge-base', `refs/remotes/origin/${wrapper.input.base_branch}`, previous);
  canonicalGit(root, 'merge-base', '--is-ancestor', contract.base_sha, base);
  requireInput(realpathSync(dirname(directory)) === dirname(directory)
    && isDeepStrictEqual(nulPaths(canonicalGit(root, 'diff', '--name-only', '--no-renames', '-z', base, previous)), obs.changedFiles)
    && !Object.keys(process.env).some(key => ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'].includes(key)),
  'first RED: stale reviewed delta, Git override or aliased owner storage');
  const clean = checkout => {
    requireInput(realpathSync(checkout) === checkout && dirname(checkout) === resolve(root, '.worktrees')
      && checkout !== obs.worktree && canonicalText(checkout, 'rev-parse', '--show-toplevel') === checkout
      && !canonicalText(checkout, 'branch', '--show-current')
      && canonicalText(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')
        === canonicalText(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')
      && canonicalText(checkout, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${previous}\n${tree}`
      && !canonicalGit(checkout, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none').length
      && nulPaths(canonicalGit(checkout, 'ls-files', '-v', '-z')).every(row => row.startsWith('H '))
      && nulPaths(canonicalGit(checkout, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'))
        .every(path => /^node_modules\/?$/u.test(path)), 'first RED: expected separate clean detached previous HEAD');
  };
  const untouched = () => {
    prepareImplement(wrapper);
    requireInput(canonicalText(obs.worktree, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${previous}\n${tree}`
      && nulPaths(canonicalGit(obs.worktree, 'ls-files', '-v', '-z')).every(row => row.startsWith('H '))
      && !canonicalGit(obs.worktree, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none').length,
    'first RED: assignment drift or concealed changes');
  };
  untouched();
  for (const selection of selections) {
    clean(selection.checkout);
    const execution = redCommand(selection.command, selection.argv, [selection.failure.file], selection.checkout);
    if (execution.runner === 'vitest') {
      freshVitestOutput(selection.checkout, [reportPath], 'first RED');
      checkFirstBuild(selection.checkout);
    }
  }
  // An unsuccessful first observation is durable too. Never replace it with a retry.
  mkdirSync(directory, { mode: 0o700 });
  const store = artifactWriter(directory);
  const approved = { ...store('approved.json', Buffer.from(JSON.stringify(request))), path: `${prefix}approved.json` };
  const findings = selections.map((selection, index) => {
    untouched();
    clean(selection.checkout);
    const capture = runProjectedRed({ ...selectionOf(selection), issue, contract,
      implementation: { previous_head_sha: previous }, artifact_root: resolve(directory, String(index)) },
    selection.checkout, tree, patch, regressionPaths(root, patch, selection.failure), 'first');
    untouched();
    return { ...capture.receipt, path: `${prefix}${index}/receipt.json` };
  });
  firstRedInputs(request);
  if (reentry) checkSetupReentry(request, binding, 'finish');
  const receipt = artifactWriter(original)('receipt.json', Buffer.from(JSON.stringify({ approved, findings })));
  return { status: 'captured', kind: firstRedStage, receipt: { ...receipt, path: relative(root, resolve(original, receipt.path)) } };
}

function readFirstRed(directory, wrapper, reviewInput, current) {
  const read = (ref, label) => readPreparationArtifact(directory, ref, `first RED ${label}`);
  const path = resolve(directory, 'receipt.json');
  requireInput(realpathSync(directory) === directory && realpathSync(path) === path,
    'first RED: aliased observation directory');
  const bytes = readFileSync(path);
  const { approved, findings } = JSON.parse(bytes);
  const request = JSON.parse(read(approved, 'approval'));
  const { root, contract } = request.wrapper;
  const reentry = !absent(resolve(directory, 'setup-reentry'));
  const prefix = reentry ? 'setup-reentry/' : '';
  requireInput(approved.path === `${prefix}approved.json` && (wrapper ? isDeepStrictEqual(wrapper, request.wrapper)
    : root === reviewInput.root && isDeepStrictEqual(contract, reviewInput.contract)
      && request.wrapper.accepted_contract_path === reviewInput.accepted_contract_path
      && readPreparationArtifact(root, reviewInput.fix_back_first_red, 'first RED receipt').equals(bytes)
      && reviewInput.fix_back_first_red.path === relative(root, path)),
  'first RED: stale or rebound approval');
  const binding = firstRedInputs(request);
  const { issue, previous, tree, patch, fact, obs } = binding;
  requireInput(reentry === Object.hasOwn(request, 'setup_reentry'), 'first RED: missing or misplaced setup approval');
  const setupCheckouts = reentry ? checkSetupReentry(request, binding, 'read') : [];
  requireInput(directory === firstRedDirectory(root, issue, previous)
    && findings.length === request.selections.length, 'first RED: incomplete original findings');
  if (reviewInput) {
    requireInput(reviewInput.implementation.mode === 'fix-back'
      && isDeepStrictEqual(current.facts?.review, fact)
      && ['laneId', 'branch', 'worktree'].every(key => current[key] === obs[key]),
    'first RED: original BLOCK provenance changed');
    const checkDelta = (from, to) => {
      const delta = nulPaths(canonicalGit(root, 'diff', '--name-only', '-z', '--no-renames', from, to));
      const tests = delta.filter(regressionPath);
      requireInput(tests.length && delta.length > tests.length &&
        canonicalGit(root, '--literal-pathspecs', 'diff', '--binary', '--full-index', '--no-renames',
          from, to, '--', ...tests).equals(patch),
      'first RED: committed test/fixture delta differs from approved projection or lacks product correction');
    };
    const head = reviewInput.head_sha;
    const parents = canonicalText(root, 'show', '-s', '--format=%P', head).split(' ');
    if (parents.length === 1) checkDelta(previous, head);
    else {
      // Compare the fix both before and after applying the same upstream tree
      // to the blocked head. Never exempt files merely because main touched them.
      const [fix, upstream] = parents;
      const tracking = `refs/remotes/origin/${request.wrapper.input.base_branch}`;
      requireInput(parents.length === 2 && canonicalText(root, 'merge-base', '--all', previous, fix) === previous
        && canonicalText(root, 'merge-base', '--all', tracking, head) === upstream
        && canonicalText(root, 'merge-tree', '--write-tree', fix, upstream) === canonicalText(root, 'rev-parse', `${head}^{tree}`),
      'first RED: expected clean tracked base integration');
      checkDelta(previous, fix);
      checkDelta(canonicalText(root, 'merge-tree', '--write-tree', previous, upstream), head);
    }
  }
  const evidence = findings.map((reference, index) => {
    const selection = request.selections[index];
    const receipt = JSON.parse(read(reference, 'receipt'));
    const nested = ref => read({ ...ref, path: `${prefix}${index}/${ref.path}` }, 'observation');
    const observation = JSON.parse(nested(receipt.observation));
    const projection = JSON.parse(nested(observation.projection));
    const { command, argv, failure, regression_patch, exit_code, signal, duration_ms, stdout, stderr } = receipt;
    requireInput(reference.path === `${prefix}${index}/receipt.json` && receipt.version === 1 && receipt.producer === 'lead'
      && receipt.complete === true && receipt.issue === issue && receipt.previous_head_sha === previous
      && receipt.previous_tree_sha === tree && receipt.contract_sha256 === contract.sha256
      && !Object.hasOwn(receipt, 'head_sha') && isDeepStrictEqual(selectionOf(receipt), selectionOf(selection))
      && nested(regression_patch).equals(patch) && exit_code === 1 && signal === null
      && Number.isFinite(duration_ms) && duration_ms >= 0
      && isDeepStrictEqual(projection, { kind: 'projection-input', issue, previous_head_sha: previous,
        previous_tree_sha: tree, contract_sha256: contract.sha256, command, argv, expected_failure: failure, regression_patch })
      && isDeepStrictEqual(observation, { kind: 'projection-observation', projection: observation.projection,
        exit_code, signal, duration_ms, stdout, stderr }), 'first RED: inconsistent original execution');
    const output = nested(stdout);
    nested(stderr);
    const execution = redCommand(command, argv, [failure.file], reviewInput?.checkout ?? selection.checkout);
    if (execution.runner === 'vitest') {
      const report = nested(receipt.test_results);
      requireInput(report.equals(nested(receipt.completion)), 'first RED: private completion mismatch');
      vitestProof(report, failure, 'failed');
    } else firstTap(receipt, output.toString(), failure, false, selection.checkout);
    return { signature: selection.signature, checkout: selection.checkout, reference, receipt };
  });
  return { approved, observation: request.observation, original_blockers: fact.value.blockers, findings: evidence,
    ...(reentry ? { setup_reentry: request.setup_reentry, setup_checkouts: setupCheckouts } : {}) };
}

function checkApprovedProjection(root, input, patch) {
  const initial = firstRedDirectory(root, input.issue, input.implementation.previous_head_sha);
  if (absent(initial)) return false;
  const proof = JSON.parse(readFileSync(resolve(initial, 'receipt.json')));
  const request = JSON.parse(readPreparationArtifact(initial, proof.approved, 'first RED approval'));
  const checkout = realpathSync(input.checkout);
  if (!absent(resolve(initial, 'setup-reentry')) || Object.hasOwn(request, 'setup_reentry')) {
    const first = readFirstRed(initial, request.wrapper);
    requireInput(!first.setup_checkouts.includes(checkout), 'first RED: reused setup checkout');
  }
  requireInput(request.selections.every(selection => selection.checkout !== checkout),
    'first RED: expected an independent checkout');
  requireInput(isDeepStrictEqual(request.wrapper.contract, input.contract)
    && request.selections.some(selection => isDeepStrictEqual(selectionOf(selection), selectionOf(input)))
    && readPreparationArtifact(root, request.regression_patch, 'first RED patch').equals(patch),
  'first RED: replay selection or patch differs');
  return true;
}

const correctedCheckout = (root, checkout, head, tree) => {
  requireInput(realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
    === realpathSync(resolve(checkout, text(checkout, 'rev-parse', '--git-common-dir')))
    && text(checkout, 'rev-parse', 'HEAD') === head
    && text(checkout, 'rev-parse', 'HEAD^{tree}') === tree
    && text(checkout, 'status', '--porcelain=v1') === '', 'GREEN Vitest capture: wrong/dirty corrected checkout');
};

function authenticateBiomeFixBack(input, root, checkout, previousTree, tree, request) {
  exact(request, ['previous_checkout', 'failure'], 'Biome fix-back');
  const { failure } = request;
  exact(failure, ['file', 'line', 'rule'], 'Biome fix-back diagnostic');
  requireInput(input.implementation.mode === 'fix-back'
    && typeof request.previous_checkout === 'string' && isAbsolute(request.previous_checkout)
    && pathSafe(failure.file) && /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(failure.file)
    && /^[A-Za-z0-9_./-]+$/u.test(failure.file) && !failure.file.startsWith('-')
    && Number.isSafeInteger(failure.line) && failure.line > 0
    && /^lint\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/u.test(failure.rule),
  'Biome fix-back: expected a single test-file lint diagnostic');
  const previous = input.implementation.previous_head_sha;
  const head = input.head_sha;
  const oldCheckout = realpathSync(request.previous_checkout);
  requireInput(oldCheckout !== root && oldCheckout !== checkout, 'Biome fix-back: previous checkout must be separate');
  const delta = git(root, '--no-replace-objects', 'diff', '--name-status', '--no-renames', '-z', previous, head);
  requireInput(delta.equals(Buffer.from(`M\0${failure.file}\0`)) && input.changed_paths.includes(failure.file),
    'Biome fix-back: expected exactly one modified authored test file');
  const patch = git(root, '--no-replace-objects', 'diff', '--binary', '--full-index', '--no-renames', previous, head);
  const patchText = patch.toString('utf8');
  requireInput(patch.length > 0 && Buffer.from(patchText).equals(patch),
    'Biome fix-back: expected a complete UTF-8 correction patch');
  const binding = (worktree, commitSha, treeSha) => {
    requireInput(realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
      === realpathSync(resolve(worktree, text(worktree, 'rev-parse', '--git-common-dir')))
      && text(worktree, '--no-replace-objects', 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${commitSha}\n${treeSha}`
      && text(worktree, 'status', '--porcelain=v1', '--untracked-files=all') === '',
    'Biome fix-back: wrong or dirty checkout');
    const file = (path) => {
      requireInput(/^100(?:644|755) blob /u.test(text(root, '--no-replace-objects', '--literal-pathspecs',
        'ls-tree', commitSha, '--', path)), `Biome fix-back: ${path} must be a regular committed file`);
      const bytes = checkoutFile(worktree, path, 'Biome fix-back');
      requireInput(bytes.equals(git(root, '--no-replace-objects', 'cat-file', 'blob', `${commitSha}:${path}`)),
        `Biome fix-back: ${path} differs from its committed bytes`);
      return sha256(bytes);
    };
    const config = JSON.parse(checkoutFile(worktree, 'biome.json', 'Biome fix-back'));
    requireInput(config && !config.extends && !config.plugins && !config.overrides,
      'Biome fix-back: the repository config must not import settings or plugins');
    return { head_sha: commitSha, tree_sha: treeSha, file_sha256: file(failure.file), config_sha256: file('biome.json') };
  };
  const red = binding(oldCheckout, previous, previousTree);
  const green = binding(checkout, head, tree);
  requireInput(red.config_sha256 === green.config_sha256 && red.file_sha256 !== green.file_sha256,
    'Biome fix-back: configuration or file change does not match the expected diagnostic correction');
  const runner = biomeRunner();
  const args = ['lint', '--config-path=biome.json', '--reporter=json', '--diagnostic-level=error',
    '--max-diagnostics=none', '--', failure.file];
  const redRun = captureBiomeDiagnostic(oldCheckout, runner.executable, args, failure, 'RED');
  const greenRun = captureBiomeDiagnostic(checkout, runner.executable, args, failure, 'GREEN');
  requireInput(isDeepStrictEqual(red, binding(oldCheckout, previous, previousTree))
    && isDeepStrictEqual(green, binding(checkout, head, tree))
    && isDeepStrictEqual(runner, biomeRunner()), 'Biome fix-back: checkout or runner changed during capture');
  return { version: 1, kind: 'biome-lint', issue: input.issue, contract_sha256: input.contract.sha256,
    failure, runner, command: ['biome', ...args].join(' '), argv: [runner.executable, ...args],
    correction: { patch: patchText, bytes: patch.length, sha256: sha256(patch) },
    red: { ...red, ...redRun }, green: { ...green, ...greenRun } };
}

const captureFixBackGreen = (input) => {
  exact(input, ['version', 'stage', 'root', 'checkout', 'artifact_root', 'issue', 'contract',
    'implementation', 'command', 'argv', 'regression_patch', 'failure'], 'GREEN capture');
  requireInput(input.version === 1 && input.stage === 'fix-back-green'
    && [input.root, input.checkout, input.artifact_root].every((path) => typeof path === 'string' && isAbsolute(path)),
  'GREEN capture: invalid stage/paths');
  validatePreflight(input.contract);
  requireInput(input.issue === input.contract.issue && input.implementation?.mode === 'fix-back',
    'GREEN capture: wrong issue/mode');
  const root = realpathSync(input.root);
  const checkout = realpathSync(input.checkout);
  const head = input.implementation.head_sha;
  implementationBinding(root, input.implementation, head, input.contract);
  const tree = text(root, 'rev-parse', `${head}^{tree}`);
  correctedCheckout(root, checkout, head, tree);
  const patch = readPreparationArtifact(root, input.regression_patch, 'GREEN projection');
  const paths = regressionPatch(root, input.implementation, patch, input.failure);
  const execution = redCommand(input.command, input.argv, paths, checkout);
  if (checkApprovedProjection(root, input, patch)) {
    const prefix = `green-${sha256(input.command)}`;
    const directory = resolve(realpathSync(input.artifact_root), prefix);
    mkdirSync(directory);
    const save = artifactWriter(realpathSync(input.artifact_root));
    const store = (name, bytes) => save(`${prefix}/${name}`, bytes);
    if (execution.runner === 'vitest') return captureVitestGreen(input, root, checkout, head, tree, paths, execution, store);
    const { result, duration } = runEvidenceCommand(checkout, input.argv, { ...execution, runner: 'first-tap' });
    const stdout = store('stdout', result.stdout ?? Buffer.alloc(0));
    const stderr = store('stderr', result.stderr ?? Buffer.alloc(0));
    requireInput(!result.error, 'first RED: incomplete TAP GREEN execution');
    const receipt = { version: 1, complete: true, command: input.command, argv: input.argv,
      head_sha: head, tree_sha: tree, contract_sha256: input.contract.sha256,
      status: 'passed', exit_code: result.status, signal: result.signal, duration_ms: duration, stdout, stderr };
    firstTap(receipt, result.stdout.toString(), input.failure, true);
    correctedCheckout(root, checkout, head, tree);
    return { status: 'captured', kind: 'fix-back-green', receipt: store('receipt.json', Buffer.from(JSON.stringify(receipt))) };
  }
  return captureVitestGreen(input, root, checkout, head, tree, paths, execution);
};

function captureVitestGreen(input, root, checkout, head, tree, paths, execution, scopedStore) {
  requireInput(execution.runner === 'vitest'
    && input.argv[4] === input.failure.file, 'GREEN Vitest command: expected the projected Vitest file');
  freshVitestOutput(checkout, [reportPath, greenSealPath], 'GREEN Vitest capture');
  const artifactRoot = realpathSync(input.artifact_root);
  if (!scopedStore) {
    for (const name of ['vitest-green.json', 'vitest-green.stdout', 'vitest-green.stderr', 'vitest-green.report',
      'vitest-green.fd3']) {
      requireInput(absent(resolve(artifactRoot, name)), 'GREEN Vitest capture: pre-existing evidence');
    }
  }
  const store = scopedStore ?? artifactWriter(artifactRoot);
  const { result, runID, duration } = runEvidenceCommand(checkout, input.argv, execution);
  const stdout = store('vitest-green.stdout', result.stdout ?? Buffer.alloc(0));
  const stderr = store('vitest-green.stderr', result.stderr ?? Buffer.alloc(0));
  requireInput(!result.error && result.status === 0 && result.signal === null,
    `GREEN Vitest capture: incomplete or unsuccessful runner (exit=${result.status}, signal=${result.signal}): ${result.error?.message ?? ''}`);
  const { report, completion } = vitestCompletion(checkout, result, runID, 'GREEN Vitest capture');
  vitestProof(report, input.failure, 'passed');
  correctedCheckout(root, checkout, head, tree);
  redCommand(input.command, input.argv, paths, checkout);
  const receipt = { version: 1, complete: true, command: input.command, argv: input.argv,
    head_sha: head, tree_sha: tree, contract_sha256: input.contract.sha256,
    status: 'passed', exit_code: result.status, signal: result.signal, duration_ms: duration, stdout, stderr,
    test_results: store('vitest-green.report', report), completion: store('vitest-green.fd3', completion),
    capture_checkout: checkout, run_id: runID };
  const bytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`);
  // The live checkout anchors the exact collector receipt independently of
  // references carried by the review evidence package.
  writeFileSync(resolve(checkout, greenSealPath), bytes, { flag: 'wx' });
  return { status: 'captured', kind: 'fix-back-green', receipt: store('vitest-green.json', bytes) };
}

function checkVerificationBlock(root, issue, obs, input) {
  try {
    if (Object.hasOwn(input, 'fix_back_verification')) {
      // The normal collector/replay authenticates this proof against its exact lane.
      requireInput(input.fix_back_verification &&
        Object.keys(input).every(key => !key.startsWith('fix_back_') || key === 'fix_back_verification'),
      'missing or mixed verification-only proof');
    } else {
      requireInput(!requiresVerificationOnly(root, issue, obs, canonicalGit),
        'unresolved verification BLOCK requires the original verification-only proof');
    }
  } catch (error) {
    throw new WorkflowPreparationError(`verification-only: ${error.message}`);
  }
}

function verificationOnlyEvidence(input, obs, tree, retained) {
  try {
    const { root, head_sha: head, artifact_root: evidence } = input;
    const request = retained ? retained.request : input.fix_back_verification;
    const plan = verificationOnlyPlan(input, obs, request, canonicalGit);
    const { file, selections } = plan.authority;
    requireInput(realpathSync(evidence).startsWith(`${realpathSync(root)}/.omo/`), 'non-local evidence');
    const read = ref => readPreparationArtifact(evidence, ref, 'verification-only');
    const runs = selections.map(({ checkout, test }, i) => {
      correctedCheckout(root, checkout, head, tree);
      requireInput(canonicalText(checkout, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${head}\n${tree}` &&
        nulPaths(canonicalGit(checkout, 'ls-files', '-v', '-z')).every(row => row.startsWith('H ')) &&
        checkoutFile(checkout, file, 'verification-only').equals(canonicalGit(root, 'cat-file', 'blob', `${head}:${file}`)),
      'expected exact committed test bytes and visible index');
      const pattern = test.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      const argv = [process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '--project=packages', file,
        `--testNamePattern=^${pattern}$`, `--reporter=${fileURLToPath(reporterPath)}`,
        `--outputFile=${reportPath}`, '--maxWorkers=1', '--no-file-parallelism'];
      const command = quoteRunner(argv);
      const execution = redCommand(command, argv, [file], checkout);
      const failure = { file, test };
      let reference;
      if (retained) {
        reference = retained.runs[i].reference;
      } else {
        const prefix = basename(mkdtempSync(resolve(evidence, 'verification-')));
        const save = artifactWriter(evidence);
        reference = captureVitestGreen({ ...input, command, argv, failure }, root, checkout, head, tree, [file],
          execution, (name, bytes) => save(`${prefix}/${name}`, bytes)).receipt;
      }
      const bytes = read(reference);
      const run = JSON.parse(bytes);
      const report = read(run.test_results);
      requireInput(run.command === command && isDeepStrictEqual(run.argv, argv) && run.capture_checkout === checkout &&
        run.head_sha === head && run.tree_sha === tree && run.contract_sha256 === input.contract.sha256 &&
        run.complete === true && run.status === 'passed' && run.exit_code === 0 && run.signal === null &&
        checkoutFile(checkout, greenSealPath, 'verification-only').equals(bytes) &&
        checkoutFile(checkout, reportPath, 'verification-only').equals(report) && read(run.completion).equals(report),
      'changed capture');
      read(run.stdout);
      read(run.stderr);
      requireVitestRun(report, run.run_id, 'verification-only');
      vitestProof(report, failure, 'passed');
      return { reference, ...run };
    });
    const proof = { request, ...plan, runs };
    requireInput(list(runs.map(run => run.run_id)) && (!retained || isDeepStrictEqual(proof, retained)),
      'changed or repeated selection');
    return proof;
  } catch (error) {
    throw new WorkflowPreparationError(`verification-only: ${error.message}`);
  }
}

function migrationEvidenceForReview(input) {
  try {
    return authenticateMigrationFixBack(input, input.fix_back_migration_receipt, {
      readReviewTransfer, readPreparationArtifact, prepareImplementResult,
      authorityPath: process.env.FLUO_MIGRATION_RECEIPT_AUTHORITY });
  } catch (error) {
    throw new WorkflowPreparationError(`migration receipt proof: ${error.message}`);
  }
}

/**
 * The lead calls this after canonical plan observes "review", before spawning
 * any reviewer. It is preparation, not an engine, dispatcher or ledger writer.
 */
const packArgv = ['npm', 'pack', '--dry-run', '--ignore-scripts', '--json'];

function affectsExport(checkout, directory, declaration, changed) {
  if (!changed.some(path => path.startsWith('src/') && !/\.(?:spec|test)\.[cm]?tsx?$/u.test(path))) return false;
  const ts = createRequire(import.meta.url)('typescript');
  const pending = [declaration.replace(/^dist\//u, 'src/').replace(/\.d\.([cm]?ts)$/u, '.$1')];
  const visited = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (!pathSafe(path) || visited.has(path)) continue;
    if (changed.includes(path)) return true;
    visited.add(path);
    const file = resolve(checkout, directory, path);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile() || realpathSync(file) !== file) continue;
    const source = ts.createSourceFile(path, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      if (!(ts.isExportDeclaration(statement) || ts.isImportDeclaration(statement))) continue;
      const target = statement.moduleSpecifier?.text;
      if (!target?.startsWith('.')) continue;
      const subpath = relative(resolve(checkout, directory), resolve(dirname(file), target));
      if (!pathSafe(subpath)) continue;
      if (/\.[cm]?js$/u.test(subpath)) pending.push(subpath.replace(/\.([cm]?)js$/u, '.$1ts'));
      else pending.push(subpath, subpath + '.ts', subpath + '/index.ts');
    }
  }
  return false;
}

function publicTypes(manifest) {
  const result = new Set();
  function visit(node, types = false) {
    if (typeof node === 'string' && (types || /\.d\.[cm]?ts$/u.test(node))) {
      const target = node.replace(/^\.\//u, '');
      requireInput(pathSafe(target), 'pack: unsafe public declaration path');
      result.add(target);
    } else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) visit(value, types || key === 'types');
    }
  }
  visit(manifest.types ?? manifest.typings, true);
  visit(manifest.exports);
  return [...result].sort();
}

// Use the authored diff and committed public entrypoints, not a list of
// packages supplied by the worker. A declaration-shaped test fixture is not
// evidence that the package publishes that file.
function requiredPacks(checkout, paths) {
  const packages = new Map();
  for (const path of paths) {
    const match = /^(packages\/[a-z0-9._-]+)\/(.+)$/u.exec(path);
    if (!match) continue;
    if (!packages.has(match[1])) packages.set(match[1], []);
    packages.get(match[1]).push(match[2]);
  }
  const required = new Map();
  for (const [directory, changed] of packages) {
    const file = `${directory}/package.json`;
    if (!canonicalText(checkout, 'ls-tree', 'HEAD', '--', file)) continue;
    const manifest = JSON.parse(canonicalText(checkout, 'cat-file', 'blob', `HEAD:${file}`));
    const [name] = publicWorkspacePackageNames([{ manifest }]);
    if (!name) continue;
    const types = publicTypes(manifest);
    const readmes = changed.filter(path => /^README(?:\.[^/]+)?$/iu.test(path));
    const declarations = types.filter(path => changed.includes(path) || changed.includes('package.json') ||
      affectsExport(checkout, directory, path, changed));
    if (!readmes.length && !declarations.length) continue;
    const command = `cd ${directory} && ${packArgv.join(' ')}`;
    const expected = [...readmes, ...declarations].filter(path => !readmes.includes(path) ||
      canonicalText(checkout, 'ls-tree', 'HEAD', '--', `${directory}/${path}`));
    required.set(command, { directory, name, version: manifest.version, expected, readmes });
  }
  return required;
}

function verifyPack(input, tree, requirement, receipt, stdout) {
  const { directory, name, version, expected, readmes } = requirement;
  const cwd = receipt.cwd;
  requireInput(isDeepStrictEqual(receipt.argv, packArgv) && typeof cwd === 'string' && isAbsolute(cwd)
    && realpathSync(cwd) === cwd, 'pack: missing package cwd or incorrect argv');
  const producer = canonicalText(cwd, 'rev-parse', '--show-toplevel');
  requireInput(relative(producer, cwd) === directory && canonicalText(producer, 'rev-parse', 'HEAD') === input.head_sha
    && canonicalText(producer, 'rev-parse', 'HEAD^{tree}') === tree
    && realpathSync(resolve(producer, canonicalText(producer, 'rev-parse', '--git-common-dir'))) ===
      realpathSync(resolve(input.root, canonicalText(input.root, 'rev-parse', '--git-common-dir')))
    && canonicalText(producer, 'status', '--porcelain=v1', '--untracked-files=all') === '',
  'pack: wrong or dirty producer checkout');
  const output = JSON.parse(stdout);
  requireInput(Array.isArray(output) && output.length === 1 && output[0]?.name === name && output[0].version === version &&
    Array.isArray(output[0].files) && output[0].files.every(file => pathSafe(file?.path) && Number.isSafeInteger(file.size) && file.size >= 0),
  'pack: wrong package or invalid inventory');
  const files = new Map(output[0].files.map(file => [file.path, file.size]));
  requireInput(files.size === output[0].files.length && files.has('package.json') &&
    expected.every(path => files.has(path)) && readmes.every(path => files.has(path) === expected.includes(path)),
  'pack: missing, duplicate or obsolete published files');
  return { name, cwd, files: [...files.keys()].sort() };
}

function readProjectedRed(input, root, checkout, previousTree, reference, first, index) {
  const original = first?.findings[index].receipt;
  requireInput(input.implementation.mode === 'fix-back', 'RED receipt is only valid for fix-back');
  let red;
  try { red = JSON.parse(readPreparationArtifact(input.artifact_root, reference, original ? 'first RED replay' : 'fix-back RED')); }
  catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`fix-back RED: invalid receipt: ${error.message}`);
  }
  exact(red, ['version', 'complete', 'producer', 'issue', 'previous_head_sha', 'head_sha',
    'previous_tree_sha', 'contract_sha256', 'command', 'argv', 'regression_patch', 'exit_code',
    'signal', 'duration_ms', 'stdout', 'stderr', 'failure',
    ...(red.argv?.[1] === 'node_modules/vitest/vitest.mjs' ? ['test_results'] : original ? ['capture_checkout'] : [])], 'RED receipt');
  requireInput(red.issue === input.issue && red.previous_head_sha === input.implementation.previous_head_sha
    && red.head_sha === input.head_sha && red.previous_tree_sha === previousTree
    && red.contract_sha256 === input.contract.sha256, 'RED receipt: stale issue/head/tree/contract');
  const redRoot = dirname(resolve(input.artifact_root, reference.path));
  const patch = readPreparationArtifact(redRoot, red.regression_patch, 'RED patch');
  const paths = regressionPatch(root, input.implementation, patch, red.failure);
  const { runner } = redCommand(red.command, red.argv, paths, checkout);
  readPreparationArtifact(redRoot, red.stderr, 'RED stderr');
  const stdout = readPreparationArtifact(redRoot, red.stdout, 'RED stdout').toString();
  if (original) {
    requireInput(isDeepStrictEqual(selectionOf(original), selectionOf(red))
      && original.regression_patch.sha256 === red.regression_patch.sha256
      && original.regression_patch.bytes === red.regression_patch.bytes
      && (runner === 'vitest' || original.stdout.sha256 !== red.stdout.sha256),
    'first RED: projection differs from approved selection or patch');
  }
  if (runner === 'vitest') {
    requireInput(red.version === 1 && red.complete === true && red.producer === 'lead'
      && red.exit_code === 1 && red.signal === null && Number.isFinite(red.duration_ms) && red.duration_ms >= 0
      && red.argv[4] === red.failure.file, 'RED Vitest receipt: incomplete capture');
    const report = vitestProof(readPreparationArtifact(redRoot, red.test_results, 'RED Vitest results'), red.failure, 'failed');
    if (original) {
      const initial = firstRedDirectory(root, input.issue, red.previous_head_sha);
      requireInput(original.test_results.sha256 !== red.test_results.sha256
        && report.run_id !== JSON.parse(readPreparationArtifact(resolve(initial, dirname(first.findings[index].reference.path)),
          original.test_results, 'first RED report')).run_id, 'first RED: expected independent Vitest replay');
    }
  } else if (original) {
    const replay = red.capture_checkout;
    requireInput(!first.setup_checkouts?.includes(replay) && first.findings.every(finding => finding.checkout !== replay),
      'first RED: expected an independent checkout');
    requireInput(typeof replay === 'string' && isAbsolute(replay) && realpathSync(replay) === replay
      && canonicalText(replay, 'rev-parse', '--show-toplevel') === replay
      && canonicalText(replay, 'rev-parse', '--path-format=absolute', '--git-common-dir')
        === canonicalText(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    'first RED: invalid replay checkout');
    verifyFirstProjection(replay, red.previous_head_sha, patch, paths);
    firstTap(red, stdout, red.failure, false, replay);
  } else redAssertion(red, stdout);
  return { reference, receipt: red, redRoot };
}

function readFocusedCheck({ input, root, tree, first, read }, check, selected) {
  exact(check, ['command', 'receipt'], 'focused evidence');
  const receiptBytes = read(check.receipt, 'focused receipt');
  let receipt;
  try { receipt = JSON.parse(receiptBytes); }
  catch (error) { throw new WorkflowPreparationError(`focused receipt: incomplete JSON: ${error.message}`); }
  requireInput(receipt.version === 1 && receipt.complete === true && receipt.command === check.command
    && receipt.head_sha === input.head_sha && receipt.tree_sha === tree
    && receipt.contract_sha256 === input.contract.sha256, 'focused receipt: stale head/tree/contract or incomplete receipt');
  requireInput(receipt.status === 'passed' && receipt.exit_code === 0 && receipt.signal === null
    && Number.isFinite(receipt.duration_ms) && receipt.duration_ms >= 0,
  'focused receipt: no completed passing command');
  if (selected) {
    requireInput(isDeepStrictEqual(receipt.argv, selected.argv), 'RED receipt: passing focused argv differs');
  }
  const stdout = read(receipt.stdout, 'focused stdout').toString();
  read(receipt.stderr, 'focused stderr');
  if (!selected?.test_results) {
    if (first && selected) firstTap(receipt, stdout, selected.failure, true);
    return { receipt, stdout };
  }
  const witness = first ? realpathSync(receipt.capture_checkout) : realpathSync(input.checkout);
  requireInput(receipt.test_results && receipt.completion && digest(receipt.run_id)
    && receipt.capture_checkout === witness, 'GREEN Vitest proof: missing captured completion for the corrected checkout');
  if (first) {
    correctedCheckout(root, witness, input.head_sha, tree);
    redCommand(selected.command, selected.argv, [selected.failure.file], witness);
  }
  const report = read(receipt.test_results, 'test results');
  const completion = read(receipt.completion, 'GREEN Vitest private completion');
  requireInput(receipt.test_results.path !== receipt.completion.path && completion.equals(report),
    'GREEN Vitest proof: reporter output differs from private completion');
  requireVitestRun(report, receipt.run_id, 'GREEN Vitest proof');
  requireInput(checkoutFile(witness, reportPath, 'GREEN Vitest proof').equals(report)
    && checkoutFile(witness, greenSealPath, 'GREEN Vitest proof').equals(receiptBytes),
  'GREEN Vitest proof: evidence does not match the retained corrected-checkout capture');
  return { receipt, stdout, green: vitestProof(report, selected.failure, 'passed') };
}

export function prepareReviewInput(input) {
  const footprint = authenticatedFootprint(input.root, input.footprint);
  const { readable_index: suppliedIndex, fix_back_red: redReference, fix_back_biome: biomeRequest,
    fix_back_first_red: firstReference,
    fix_back_existing_vitest: existingReference, fix_back_test_assumption_vitest: assumptionReference,
    fix_back_migration_receipt: migrationRequest, fix_back_coverage: coverageReference,
    fix_back_verification: verificationRequest,
    fix_back_sensitivity: sensitivityRequest, coverage_completion: completionObservation, ...preparation } = input;
  exact(preparation, ['version', 'stage', 'root', 'checkout', 'issue', 'issue_sha256', 'contract',
    'policy', 'base_ref', 'base_head_sha', 'head_sha', 'artifact_root', 'diff',
    'changed_paths', 'required_checks', 'evidence', 'footprint', 'accepted_contract_path', 'observation',
    'implementation'], 'review preparation');
  requireInput(input.version === 1 && input.stage === 'review', 'review preparation: invalid stage');
  requireInput([input.root, input.checkout, input.artifact_root].every((path) => typeof path === 'string' && isAbsolute(path)),
    'review preparation: paths must be absolute');
  let root;
  let checkout;
  try {
    root = realpathSync(input.root);
    checkout = realpathSync(input.checkout);
  } catch (error) {
    throw new WorkflowPreparationError(`review preparation: checkout/root unavailable: ${error.message}`);
  }
  requireInput(realpathSync(resolve(root, text(root, 'rev-parse', '--git-common-dir')))
    === realpathSync(resolve(checkout, text(checkout, 'rev-parse', '--git-common-dir'))),
  'review preparation: wrong repository checkout');
  requireInput(commit(input.head_sha) && text(checkout, 'rev-parse', 'HEAD') === input.head_sha,
    'review preparation: wrong checkout/head');
  requireInput(text(checkout, 'status', '--porcelain=v1') === '', 'review preparation: dirty checkout');
  try { validatePreflight(input.contract); }
  catch (error) { throw new WorkflowPreparationError(`review preparation: ${error.message}`); }
  requireInput(typeof input.accepted_contract_path === 'string' && isAbsolute(input.accepted_contract_path),
    'review preparation: missing authoritative accepted contract path');
  let accepted;
  let observation;
  try {
    accepted = JSON.parse(readFileSync(input.accepted_contract_path, 'utf8'));
    observation = JSON.parse(readPreparationArtifact(input.artifact_root, input.observation, 'canonical plan observation'));
  } catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`review preparation: accepted contract/observation unavailable: ${error.message}`);
  }
  requireInput(isDeepStrictEqual(accepted, input.contract), 'review preparation: stale accepted contract');
  requireInput(observation.issue === input.issue && observation.decision?.action === 'review'
    && isDeepStrictEqual(observation.obs?.preflight, accepted)
    && observation.obs.issueSha256 === input.issue_sha256 && observation.obs.headSha === input.head_sha
    && observation.obs.baseSha === accepted.base_sha && isDeepStrictEqual(observation.obs.preflightPolicy, input.policy)
    && isDeepStrictEqual(observation.obs.changedFiles, input.changed_paths),
  'review preparation: stale canonical plan observation');
  requireInput(input.contract.issue === input.issue && input.contract.issue_sha256 === input.issue_sha256,
    'review preparation: stale issue/contract binding');
  const previousTree = implementationBinding(root, input.implementation, input.head_sha, input.contract);
  checkFirstRedBlock(root, input.issue, observation.obs, input);
  checkVerificationBlock(root, input.issue, observation.obs, input);
  const initial = firstRedDirectory(root, input.issue, input.implementation.previous_head_sha);
  const hasFirst = !absent(initial);
  requireInput(hasFirst === Object.hasOwn(input, 'fix_back_first_red')
    && (!hasFirst || (firstReference && Array.isArray(redReference) && input.implementation.mode === 'fix-back')),
  'first RED: original observation and subsequent projected pairs required');
  const first = hasFirst ? readFirstRed(initial, null, input, observation.obs) : undefined;
  const hasRed = Object.hasOwn(input, 'fix_back_red');
  const hasBiome = Object.hasOwn(input, 'fix_back_biome');
  const hasExisting = Object.hasOwn(input, 'fix_back_existing_vitest');
  const hasAssumption = Object.hasOwn(input, 'fix_back_test_assumption_vitest');
  const hasMigration = Object.hasOwn(input, 'fix_back_migration_receipt');
  const hasCoverage = Object.hasOwn(input, 'fix_back_coverage');
  const hasSensitivity = Object.hasOwn(input, 'fix_back_sensitivity');
  const hasVerification = Object.hasOwn(input, 'fix_back_verification');
  requireInput(!hasVerification || (verificationRequest && input.implementation.mode === 'fix-back' &&
    !hasRed && !hasBiome && !hasExisting && !hasAssumption && !hasMigration && !hasSensitivity &&
    !hasCoverage && !coverageRequired(accepted) && !Object.hasOwn(input, 'coverage_completion')),
  'verification-only: requires a separate approved test-only fix-back');
  requireInput(!hasSensitivity || (input.implementation.mode === 'fix-back' && sensitivityRequest &&
    !hasRed && !hasBiome && !hasExisting && !hasAssumption && !hasMigration && !hasCoverage &&
    !Object.hasOwn(input, 'coverage_completion')), 'test sensitivity: requires a separate test-only fix-back');
  let completedCoverage = false;
  if (Object.hasOwn(input, 'coverage_completion') || (coverageRequired(accepted) && !hasCoverage)) {
    const previous = input.implementation.previous_head_sha;
    try {
      let fact = observation.obs.facts?.review;
      if (Object.hasOwn(input, 'coverage_completion')) {
        requireInput(coverageRequired(accepted) && !hasCoverage && commit(fact?.head)
          && Number.isFinite(Date.parse(fact.accepted_at))
          && validateReviewFact(fact.value, fact.head, input.policy).verdict === 'block',
        'coverage-only proof: historical completion requires a superseding BLOCK');
        const prior = JSON.parse(readPreparationArtifact(input.artifact_root, completionObservation, 'coverage completion plan'));
        const historical = prior.obs?.facts?.review;
        requireInput(prior.issue === input.issue && isDeepStrictEqual(prior.obs?.preflight, accepted)
          && ['laneId', 'branch', 'worktree'].every(key => typeof prior.obs[key] === 'string'
            && prior.obs[key].length > 0 && prior.obs[key] === observation.obs[key])
          && prior.obs.issueSha256 === input.issue_sha256 && prior.obs.baseSha === accepted.base_sha
          && isDeepStrictEqual(prior.obs.preflightPolicy, input.policy)
          && commit(historical?.head) && prior.obs.headSha === historical.head
          && isDeepStrictEqual(prior.obs.review, historical.value) && historical.head !== fact.head
          && prior.obs.reviewAcceptedAt === historical.accepted_at
          && Date.parse(historical.accepted_at) < Date.parse(fact.accepted_at),
        'coverage-only proof: unrelated historical completion');
        canonicalGit(root, 'merge-base', '--is-ancestor', historical.head, fact.head);
        canonicalGit(root, 'merge-base', '--is-ancestor', fact.head, previous);
        fact = historical;
      }
      requireInput(commit(fact?.head) && Number.isFinite(Date.parse(fact.accepted_at))
        && !Object.hasOwn(fact.value, 'retention') && validateReviewFact(fact.value, fact.head, input.policy).verdict === 'pass'
        && fact.value.reviews.every(review => review.agent && review.evidence?.length)
        && fact.head !== accepted.base_sha, 'coverage-only proof: missing completed independent review');
      canonicalGit(root, 'merge-base', '--is-ancestor', accepted.base_sha, fact.head);
      canonicalGit(root, 'merge-base', '--is-ancestor', fact.head, previous);
      completedCoverage = true;
    } catch (error) {
      throw new WorkflowPreparationError(`coverage-only proof: ${error.message}`);
    }
  }
  requireInput(coverageRequired(accepted) && !completedCoverage
    ? input.implementation.mode === 'fix-back' && hasCoverage && coverageReference && hasRed && redReference
    : !hasCoverage, 'coverage-only proof: both approved coverage and admission RED are required');
  const coverageSelections = hasCoverage ? [coverageName, coverageAdmissionName].map(name => ({
    ...coverageCommand(accepted, name), name,
  })) : [];
  requireInput(Number(hasRed) + Number(hasBiome) + Number(hasExisting) + Number(hasAssumption) + Number(hasMigration) <= 1,
    'fix-back: cannot combine Biome and assertion proofs');
  requireInput(!hasMigration || (input.implementation.mode === 'fix-back' && migrationRequest),
    'fix-back: migration receipt proof must be non-null and bound to fix-back');
  requireInput(!hasExisting || (input.implementation.mode === 'fix-back' && existingReference),
    'fix-back: existing tooling Vitest proof must be non-null and bound to fix-back');
  requireInput(!hasAssumption || (input.implementation.mode === 'fix-back' && assumptionReference),
    'fix-back: test-assumption Vitest proof must be non-null and bound to fix-back');
  if (first) requireInput(redReference.length === first.findings.length, 'first RED: missing projected RED');
  const pairs = (first ? redReference : hasRed ? [redReference] : []).map((reference, index) =>
    readProjectedRed(input, root, checkout, previousTree, reference, first, index));
  const red = pairs.at(-1)?.receipt;
  requireInput(typeof input.base_ref === 'string' && /^origin\/[^ \x00-\x1f]+$/u.test(input.base_ref)
    && commit(input.base_head_sha), 'review preparation: invalid origin/base observation');
  const baseHead = text(root, 'rev-parse', '--verify', `${input.base_ref}^{commit}`);
  requireInput(baseHead === input.base_head_sha, 'review preparation: stale origin/base observation');
  const pinned = input.contract.base_sha;
  git(root, 'merge-base', '--is-ancestor', pinned, baseHead);
  git(root, 'merge-base', '--is-ancestor', pinned, input.head_sha);
  const mergeBase = text(root, 'merge-base', baseHead, input.head_sha);
  const changedPaths = git(root, 'diff', '--name-only', '--no-renames', '-z', mergeBase, input.head_sha)
    .toString().split('\0').filter(Boolean);
  requireInput(changedPaths.length > 0 && isDeepStrictEqual(changedPaths, input.changed_paths),
    'review preparation: missing or stale changed paths');
  const evaluation = evaluatePreflight(input.contract, {
    issue: input.issue, issueSha256: input.issue_sha256, baseSha: pinned, changedFiles: changedPaths,
    reviewAxisFloor: input.policy?.active_axes,
  });
  requireInput(evaluation.valid, `review preparation: ${evaluation.reason}: ${evaluation.files?.join(', ') ?? ''}`);
  requireInput(isDeepStrictEqual(evaluation.policy, input.policy), 'review preparation: stale effective policy digest');
  const proof = observation.obs.reviewRetention;
  const retention = proof === undefined ? undefined : observeReviewRetention(root, {
    previousReview: proof.previous_review, previousAcceptedAt: proof.previous_accepted_at,
    headSha: input.head_sha, baseHeadSha: baseHead, policy: input.policy, worktree: checkout,
  });
  requireInput(isDeepStrictEqual(proof, retention), 'review preparation: unauthenticated retention');
  const freshAxes = retentionFreshAxes(retention, input.head_sha, input.policy);
  const dispatch = dispatchFor('review', freshAxes);
  // Legacy observations may omit dispatch; narrowed dispatch always needs proof.
  requireInput(observation.decision.dispatch === undefined
    ? retention === undefined
    : isDeepStrictEqual(observation.decision.dispatch, dispatch),
  'review preparation: stale or narrowed dispatch');
  const actualDiff = git(root, 'diff', '--binary', '--full-index', '--no-renames', mergeBase, input.head_sha);
  const capturedDiff = readPreparationArtifact(input.artifact_root, input.diff, 'review diff');
  requireInput(actualDiff.equals(capturedDiff), 'review diff: does not match complete merge-base-to-head authored diff');
  requireInput(footprint.issue === input.issue
    && footprint.issue_sha256 === input.issue_sha256 && footprint.base_sha === pinned,
  'review preparation: stale source footprint binding');
  requireInput(list(input.required_checks) && input.required_checks.length > 0
    && Array.isArray(input.evidence),
  'review preparation: missing required focused evidence inventory');
  requireInput(!hasBiome || input.required_checks.includes('pnpm lint'),
    'Biome fix-back: original pnpm lint also requires a passing focused receipt');
  let frozenInstallCheck;
  if (hasExisting || hasAssumption) {
    const approvedInstalls = (accepted.validation_requirements ?? [])
      .filter(({ kind, command }) => kind === 'local' && matchesFrozenInstall(command));
    requireInput(approvedInstalls.length > 0,
    `${existingLabel}: accepted preflight must declare the canonical local frozen install command`);
    frozenInstallCheck = input.required_checks.find((command) => approvedInstalls.some((entry) => entry.command === command));
    requireInput(frozenInstallCheck !== undefined,
      `${existingLabel}: missing required frozen install focused receipt`);
  }
  let assumptionSuite;
  if (hasAssumption) {
    let receipt;
    try { receipt = JSON.parse(readPreparationArtifact(input.artifact_root, assumptionReference, 'test-assumption proof')); }
    catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`test-assumption proof: invalid receipt: ${error.message}`);
    }
    const file = receipt?.pairs?.[0]?.failure?.file;
    requireInput(pathSafe(file) && /^tooling\/[A-Za-z0-9_./-]+\.test\.ts$/u.test(file) && changedPaths.includes(file),
      'test-assumption Vitest: invalid full-file suite selection');
    const argv = ['pnpm', 'exec', 'vitest', 'run', '--project', 'tooling', file, '--maxWorkers=1'];
    const approved = (accepted.validation_requirements ?? []).find(({ kind, command }) =>
      kind === 'local' && matchesAssumptionSuite(command, argv) && input.required_checks.includes(command));
    requireInput(approved, 'test-assumption Vitest: missing approved full-file suite focused receipt');
    assumptionSuite = { command: approved.command, argv };
  }
  const tree = text(checkout, 'rev-parse', 'HEAD^{tree}');
  const releaseMetadata = input.implementation.mode === 'fix-back' && !hasRed && !hasBiome && !hasExisting && !hasAssumption && !hasMigration && !hasSensitivity && !hasVerification
    ? authenticateFixBackReleaseMetadata(input, baseHead, { previousTree, tree }) : undefined;
  let packs;
  try { packs = requiredPacks(checkout, changedPaths); }
  catch (error) { throw new WorkflowPreparationError(`pack requirements: ${error.message}`); }
  const missing = [...new Set([...input.required_checks, ...packs.keys()])].filter(command =>
    !input.required_checks.includes(command) || !input.evidence.some(item => item?.command === command && item.receipt));
  requireInput(!missing.length, `review preparation: missing required focused evidence inventory: ${missing.join('; ')}`);
  requireInput(input.evidence.length === input.required_checks.length, 'review preparation: unexpected focused evidence inventory');
  const observedCommands = new Set();
  const indexCommands = [];
  const authenticated = [];
  const readEvidence = (reference, label) => {
    const bytes = readPreparationArtifact(input.artifact_root, reference, label);
    authenticated.push({ reference, label });
    return bytes;
  };
  if (completionObservation) readEvidence(completionObservation, 'coverage completion plan');
  const readReport = (reference, label) => {
    try { return JSON.parse(readEvidence(reference, label)); }
    catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`${label}: invalid JSON: ${error.message}`);
    }
  };
  const focused = { input, root, tree, first, read: readEvidence };
  const nodeSummary = (stdout, source) => {
    const summary = {};
    for (const match of stdout.matchAll(/^(?:#|\u2139)\s+(tests|suites|pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$/gmu)) {
      summary[match[1]] = Number(match[2]);
    }
    return Object.hasOwn(summary, 'tests') ? { source, summary } : null;
  };
  let frozenInstall;
  let fullFileSuite;
  for (const check of input.evidence) {
    requireInput(input.required_checks.includes(check.command) && !observedCommands.has(check.command),
      'review preparation: unexpected/duplicate focused command');
    observedCommands.add(check.command);
    const selectedRed = pairs.find(pair => pair.receipt.command === check.command)?.receipt;
    const { receipt, stdout, green } = readFocusedCheck(focused, check, selectedRed);
    const selectedCoverage = coverageSelections.find(selection => selection.command === check.command);
    if (selectedCoverage) {
      requireInput(isDeepStrictEqual(receipt.argv, selectedCoverage.argv),
        'coverage-only proof: passing focused argv differs');
      coverageTap(receipt, stdout, { test: selectedCoverage.name }, true);
    }
    if ((hasExisting || hasAssumption) && check.command === frozenInstallCheck) {
      requireInput(isDeepStrictEqual(receipt.argv, frozenInstallArgv),
        `${existingLabel}: frozen install receipt argv must match the canonical command`);
      frozenInstall = { command: check.command, receipt: check.receipt, cwd: receipt.cwd };
    }
    if (hasAssumption && check.command === assumptionSuite.command) {
      requireInput(isDeepStrictEqual(receipt.argv, assumptionSuite.argv),
        'test-assumption Vitest: full-file suite receipt argv differs');
      requireInput(typeof receipt.cwd === 'string' && isAbsolute(receipt.cwd) && realpathSync(receipt.cwd) === receipt.cwd &&
        canonicalText(receipt.cwd, 'rev-parse', '--show-toplevel') === receipt.cwd &&
        realpathSync(resolve(receipt.cwd, canonicalText(receipt.cwd, 'rev-parse', '--git-common-dir'))) ===
          realpathSync(resolve(root, canonicalText(root, 'rev-parse', '--git-common-dir'))) &&
        canonicalText(receipt.cwd, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${input.head_sha}\n${tree}` &&
        canonicalGit(receipt.cwd, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none').length === 0 &&
        nulPaths(canonicalGit(receipt.cwd, 'ls-files', '-v', '-z')).every((path) => path.startsWith('H ')) &&
        nulPaths(canonicalGit(receipt.cwd, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'))
          .every((path) => path === 'node_modules' || path === 'node_modules/'),
      'test-assumption Vitest: full-file suite requires a clean exact-head checkout');
      fullFileSuite = { command: check.command, receipt: check.receipt };
    }
    let testResults = null;
    if (green) {
      testResults = { source: receipt.test_results, stats: green.stats };
    } else if (receipt.test_results) {
      const report = readReport(receipt.test_results, 'test results');
      requireInput(report && Array.isArray(report.suites) && report.stats && typeof report.stats === 'object',
        'test results: missing actual reporter metadata');
      testResults = { source: receipt.test_results, stats: report.stats };
    } else {
      testResults = nodeSummary(stdout, receipt.stdout);
    }
    const packedCommands = [];
    if (receipt.packed_receipt) {
      const packed = readReport(receipt.packed_receipt, 'packed receipt');
      requireInput(packed.head === input.head_sha && packed.source?.head === input.head_sha
        && packed.source.tree === tree && packed.status === 'passed' && Array.isArray(packed.commands)
        && packed.commands.length > 0,
      'packed receipt: stale head/tree or incomplete inventory');
      const producerRoot = dirname(packed.authoring?.generatedArtifact ?? packed.commands[0]?.log ?? '');
      requireInput(isAbsolute(producerRoot), 'packed receipt: missing producer artifact root');
      const rawReference = (reference) => {
        requireInput(reference && typeof reference.path === 'string' && isAbsolute(reference.path),
          'packed receipt: missing absolute raw source reference');
        const inside = relative(producerRoot, reference.path);
        requireInput(pathSafe(inside), 'packed receipt: source escaped producer root');
        return { ...reference, path: relative(input.artifact_root,
          resolve(dirname(resolve(input.artifact_root, receipt.packed_receipt.path)), inside)) };
      };
      const labels = new Set();
      for (const entry of packed.commands) {
        requireInput(typeof entry.label === 'string' && !labels.has(entry.label)
          && Array.isArray(entry.command) && entry.command.every((arg) => typeof arg === 'string')
          && entry.command.length > 0 && typeof entry.cwd === 'string' && entry.env
          && Number.isInteger(entry.exit) && entry.signal === null && Number.isFinite(entry.elapsedMs)
          && entry.elapsedMs >= 0 && entry.evidence, 'packed receipt: incomplete command metadata');
        labels.add(entry.label);
        const commandReceiptRef = rawReference(entry.evidence.receipt);
        const commandReceipt = readReport(commandReceiptRef, 'packed command receipt');
        requireInput(commandReceipt.complete === true && commandReceipt.closed === true
          && commandReceipt.executable === entry.command[0]
          && isDeepStrictEqual(commandReceipt.args, entry.command.slice(1))
          && commandReceipt.cwd === entry.cwd && isDeepStrictEqual(commandReceipt.env, entry.env)
          && commandReceipt.exit_code === entry.exit && commandReceipt.signal === entry.signal,
        'packed command receipt: rebound command metadata');
        let packedStdout;
        for (const name of ['stdout', 'stderr', 'log']) {
          requireInput(isDeepStrictEqual(commandReceipt[name], entry.evidence[name]),
            'packed command receipt: rebound raw artifact');
          const bytes = readEvidence(rawReference(commandReceipt[name]), `packed ${name}`);
          if (name === 'stdout') packedStdout = bytes.toString();
        }
        requireInput(commandReceipt.log.path === entry.log && commandReceipt.log.sha256 === entry.logSha256,
          'packed command receipt: rebound combined log');
        let report = nodeSummary(packedStdout, rawReference(commandReceipt.stdout));
        if (entry.browserReport) {
          const reportRef = { path: rawReference({ path: entry.browserReport }).path,
            sha256: entry.browserReportSha256, bytes: entry.browserReportBytes };
          const browser = readReport(reportRef, 'packed browser report');
          requireInput(browser.stats && Array.isArray(browser.suites), 'packed browser report: missing reporter metadata');
          report = { source: reportRef, stats: browser.stats };
        }
        packedCommands.push({ label: entry.label, command: entry.command, cwd: entry.cwd, env: entry.env,
          exit_code: entry.exit, signal: entry.signal, duration_ms: entry.elapsedMs,
          expected_rejection: entry.expectedRejection, receipt: commandReceiptRef, test_results: report });
      }
    }
    let pack;
    if (packs.has(check.command)) {
      try { pack = verifyPack(input, tree, packs.get(check.command), receipt, stdout); }
      catch (error) { throw new WorkflowPreparationError(`pack evidence: ${check.command}: ${error.message}`); }
    }
    indexCommands.push({ ...(pack ? { pack } : {}), command: check.command, receipt: check.receipt, status: receipt.status,
      exit_code: receipt.exit_code, signal: receipt.signal, duration_ms: receipt.duration_ms,
      stdout: receipt.stdout, stderr: receipt.stderr, test_results: testResults, packed_commands: packedCommands });
  }
  let migrationReceipt;
  if (hasMigration) {
    requireInput(retention === undefined, 'migration receipt: fresh independent review required');
    requireInput(canonicalText(checkout, 'rev-parse', 'HEAD', 'HEAD^{tree}') === `${input.head_sha}\n${tree}` &&
      nulPaths(canonicalGit(checkout, 'ls-files', '-v', '-z')).every((path) => path.startsWith('H ')) &&
      observeImplementProcesses(checkout, input.root).length === 0, 'migration receipt: active or stale review checkout');
    migrationReceipt = migrationEvidenceForReview(input);
  }
  let coverage;
  if (hasCoverage) {
    requireInput(retention === undefined && coverageSelections.every(selection => observedCommands.has(selection.command)),
      'coverage-only proof: fresh review and healthy focused command required');
    try { coverage = admitCoverage(input, coverageReference, readEvidence); }
    catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`coverage-only proof: ${error.message}`);
    }
    if (coverage.receipt.previous_head_sha === input.implementation.previous_head_sha) {
      const admission = coverageCommand(accepted, coverageAdmissionName);
      requireInput(red.failure.file === coverageTest && red.failure.test === coverageAdmissionName
        && red.command === admission.command && isDeepStrictEqual(red.argv, admission.argv),
      'coverage-only proof: independent admission RED selection required');
    } else {
      const prior = observation.obs.facts?.review;
      try {
        requireInput(prior?.head === input.implementation.previous_head_sha
          && validateReviewFact(prior.value, prior.head, input.policy).verdict === 'block',
        'coverage-only proof: later fix-back requires the observed previous-head BLOCK');
      } catch (error) {
        throw new WorkflowPreparationError(`coverage-only proof: ${error.message}`);
      }
    }
  }
  const readable = { version: 1, head_sha: input.head_sha, tree_sha: tree,
    contract_sha256: input.contract.sha256, policy_sha256: input.policy.sha256, commands: indexCommands,
    ...(coverage === undefined ? {} : { coverage_proof: coverageReference }),
    ...(migrationReceipt === undefined ? {} : { migration_receipt_capture: migrationReceipt.capture }) };
  const readableIndex = { ...readable, sha256: contractDigest(readable) };
  if (Object.hasOwn(input, 'readable_index')) {
    requireInput(isDeepStrictEqual(readReport(suppliedIndex, 'readable index'), readableIndex),
      'readable index: rebound or stale source metadata');
  }
  let biome;
  if (hasBiome) {
    try { biome = authenticateBiomeFixBack(input, root, checkout, previousTree, tree, biomeRequest); }
    catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`Biome fix-back: ${error.message}`);
    }
  }
  let existingVitest;
  if (hasExisting) {
    try { existingVitest = admitExistingVitest(input, existingReference, readEvidence, frozenInstall); }
    catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`${existingLabel}: ${error.message}`);
    }
  }
  let testAssumptionVitest;
  if (hasAssumption) {
    try {
      requireInput(fullFileSuite, 'test-assumption Vitest: missing full-file suite focused receipt');
      const comparison = admitExistingVitest(input, assumptionReference, readEvidence, frozenInstall, testAssumptionStage);
      testAssumptionVitest = { ...comparison, full_file_suite: fullFileSuite };
    } catch (error) {
      if (error instanceof WorkflowPreparationError) throw error;
      throw new WorkflowPreparationError(`test-assumption Vitest: ${error.message}`);
    }
  }
  let sensitivity;
  if (hasSensitivity) {
    try {
      sensitivity = captureSensitivity(input, observation);
      checkSensitivityArtifacts({ artifact_root: input.artifact_root, fix_back_sensitivity: sensitivity }, observation.obs);
    } catch (error) {
      throw new WorkflowPreparationError(`test sensitivity: ${error.message}`);
    }
  }
  const verification = hasVerification ? verificationOnlyEvidence(input, observation.obs, tree) : undefined;
  if (verification) verificationOnlyEvidence(input, observation.obs, tree, verification);
  for (const { reference, label } of authenticated) readPreparationArtifact(input.artifact_root, reference, label);
  if (first) requireInput(isDeepStrictEqual(first, readFirstRed(initial, null, input, observation.obs)),
    'first RED: original evidence changed during admission');
  for (const { receipt: red, reference, redRoot } of pairs) {
    requireInput(observedCommands.has(red.command), 'RED receipt: no matching passing focused command');
    readPreparationArtifact(input.artifact_root, reference, 'fix-back RED');
    for (const name of ['regression_patch', 'stdout', 'stderr', ...(red.test_results ? ['test_results'] : [])]) {
      readPreparationArtifact(redRoot, red[name], `RED ${name}`);
    }
    if (red.test_results) {
      redCommand(red.command, red.argv, [red.failure.file], checkout);
      readFocusedCheck({ ...focused, read: (ref, label) => readPreparationArtifact(input.artifact_root, ref, label) },
        input.evidence.find(check => check.command === red.command), red);
    }
  }
  // Recheck after reading evidence: moving the checkout during preparation is blocked.
  requireInput(text(checkout, 'rev-parse', 'HEAD') === input.head_sha
    && text(root, 'rev-parse', `${input.base_ref}^{commit}`) === baseHead
    && text(checkout, 'status', '--porcelain=v1') === ''
    && isDeepStrictEqual(JSON.parse(readFileSync(input.accepted_contract_path, 'utf8')), accepted),
  'review preparation: observation changed during preparation');
  if (retention !== undefined) {
    requireInput(isDeepStrictEqual(retention, observeReviewRetention(root, {
      previousReview: retention.previous_review, previousAcceptedAt: retention.previous_accepted_at,
      headSha: input.head_sha, baseHeadSha: baseHead, policy: input.policy, worktree: checkout,
    })), 'review preparation: retention changed during preparation');
  }
  if (migrationReceipt !== undefined) {
    requireInput(isDeepStrictEqual(migrationReceipt, migrationEvidenceForReview(input)),
      'migration receipt: authority changed during preparation');
  }
  const common = { version: 1, stage: 'review', issue: input.issue, checkout,
    head_sha: input.head_sha, tree_sha: tree, contract: input.contract,
    contract_sha256: input.contract.sha256, policy: input.policy, preflight_sha256: input.policy.sha256,
    verification_base_sha: pinned, authored_merge_base_sha: mergeBase, base_head_sha: baseHead,
    accepted_contract_path: input.accepted_contract_path, observation: input.observation,
    changed_paths: changedPaths, diff: input.diff, artifact_root: input.artifact_root,
    required_checks: input.required_checks, evidence: input.evidence, readable_index: readableIndex, footprint,
    implementation: input.implementation,
    ...(observation.obs.facts?.['review-readiness']?.value?.active
      ? { review_sequence: observation.obs.facts['review-readiness'].value.sequence } : {}),
    ...(first ? { fix_back_first_red: { reference: firstReference, ...first },
      fix_back_red: pairs.map(({ reference, receipt }) => ({ reference, receipt })) }
      : red === undefined ? {} : { fix_back_red: { reference: redReference, receipt: red } }),
    ...(biome === undefined ? {} : { fix_back_biome: biome }),
    ...(sensitivity === undefined ? {} : { fix_back_sensitivity: sensitivity }),
    ...(verification === undefined ? {} : { fix_back_verification: verification }),
    ...(existingVitest === undefined ? {} : { fix_back_existing_vitest: existingVitest }),
    ...(testAssumptionVitest === undefined ? {} : { fix_back_test_assumption_vitest: testAssumptionVitest }),
    ...(coverage === undefined ? {} : { fix_back_coverage: coverage }),
    ...(completionObservation === undefined ? {} : { coverage_completion: completionObservation }),
    ...(releaseMetadata === undefined ? {} : { fix_back_release_metadata: releaseMetadata }),
    ...(migrationReceipt === undefined ? {} : { fix_back_migration_receipt: migrationReceipt }),
    ...(retention === undefined ? {} : { retention, fresh_axes: freshAxes }) };
  return { status: 'prepared', kind: 'review-input', common,
    reviewers: freshAxes.map((reviewer) => ({
      reviewer, dispatch: registeredDispatch(root, reviewerTargets[reviewer]), input: common,
    })) };
}

// Bounds apply to serialized UTF-8 files, including JSON escaping and wrappers.
export const reviewTransferLimits = Object.freeze({
  unit_bytes: 49999, unit_lines: 1500, prepared_bytes: 2 * 1024 * 1024,
  total_bytes: 8 * 1024 * 1024, chunk_bytes: 16000, max_units: 132,
});
const boundedReviewUnit = (bytes) => requireInput(bytes.length <= reviewTransferLimits.unit_bytes
  && bytes.toString('utf8').split('\n').length <= reviewTransferLimits.unit_lines,
'review transfer: unit exceeds byte/line limit');
const reviewBinding = (prepared) => ({
  issue: prepared.common.issue, head_sha: prepared.common.head_sha, tree_sha: prepared.common.tree_sha,
  contract_sha256: prepared.common.contract_sha256, policy_sha256: prepared.common.preflight_sha256,
  axes: prepared.reviewers.map(({ reviewer }) => reviewer),
});

// Only the wire representation shares common and refers to pinned lines. Keep
// an independent bound on expansion, including all repeated reviewer inputs.
const callerProjection = 'pinned-caller-lines-v1';
const expandedReviewLimit = 64 * 1024 * 1024;
function projectCallerLines(repository, common, restoring = false) {
  const { footprint } = common;
  const base = footprint.base_sha;
  requireInput(commit(base) && base === common.verification_base_sha && base === common.contract.base_sha
    && common.issue === footprint.issue && common.contract.issue_sha256 === footprint.issue_sha256
    && Array.isArray(footprint.caller_searches), 'review transfer: wrong caller base');
  const lines = [];
  const blobs = new Map();
  const rows = new Map();
  let sourceBudget = expandedReviewLimit;
  let textBudget = expandedReviewLimit;
  let contextBudget = reviewTransferLimits.prepared_bytes;
  const searches = footprint.caller_searches.map(search => {
    const { symbol } = search;
    requireInput(typeof symbol === 'string' && symbol.length && Array.isArray(search.matches),
      'review transfer: invalid caller search');
    const matches = search.matches.map(match => {
      const { path, line } = match;
      if (typeof match.text === 'string' && Buffer.byteLength(match.text) <= reviewTransferLimits.chunk_bytes) {
        return match;
      }
      requireInput(pathSafe(path) && Number.isSafeInteger(line) && line > 0,
        'review transfer: invalid caller position');
      const key = `${path}\0${line}`;
      if (!rows.has(key)) {
        if (!blobs.has(path)) {
          const bytes = canonicalGit(repository, 'cat-file', 'blob', `${base}:${path}`);
          sourceBudget -= bytes.length;
          requireInput(sourceBudget >= 0, 'review transfer: pinned sources exceed limit');
          blobs.set(path, { bytes, sha256: sha256(bytes) });
        }
        const blob = blobs.get(path);
        let start = 0;
        for (let n = 1; n < line; n++) {
          start = blob.bytes.indexOf(10, start) + 1;
          requireInput(start > 0, 'review transfer: missing pinned caller line');
        }
        const end = blob.bytes.indexOf(10, start);
        const bytes = blob.bytes.subarray(start, end < 0 ? undefined : end);
        const text = bytes.toString('utf8');
        requireInput(bytes.length > reviewTransferLimits.chunk_bytes && Buffer.from(text).equals(bytes),
          'review transfer: invalid pinned caller line');
        rows.set(key, { text, index: lines.length });
        lines.push({ path, line, blob_sha256: blob.sha256, bytes: bytes.length, sha256: sha256(bytes) });
      }
      const { text, index } = rows.get(key);
      textBudget -= lines[index].bytes;
      requireInput(textBudget >= 0, 'review transfer: expanded matches exceed limit');
      // Include even overlapping literal hits, not just the first word hit.
      const occurrences = [];
      let byte = 0;
      let previous = 0;
      for (let at = text.indexOf(symbol); at !== -1; at = text.indexOf(symbol, at + 1)) {
        byte += Buffer.byteLength(text.slice(previous, at));
        previous = at;
        const context = text.slice(Math.max(0, at - 96), at + symbol.length + 96);
        contextBudget -= Buffer.byteLength(context) + 20;
        requireInput(contextBudget >= 0, 'review transfer: caller contexts exceed limit');
        occurrences.push({ byte, context });
      }
      const reference = { line_index: index, occurrences };
      requireInput(occurrences.length && (restoring ? isDeepStrictEqual(match.text, reference) : match.text === text),
        'review transfer: pinned caller match mismatch');
      return { ...match, text: restoring ? text : reference };
    });
    return { ...search, matches };
  });
  return { lines, common: { ...common, footprint: { ...footprint, caller_searches: searches } } };
}

function reviewWireInput(prepared, root) {
  const searches = prepared.common.footprint.caller_searches;
  if (!searches || Buffer.byteLength(JSON.stringify(searches)) <= reviewTransferLimits.chunk_bytes) return prepared;
  const original = JSON.stringify(prepared);
  const bytes = Buffer.byteLength(original);
  // Dense hits can cost more in repeated context than the complete original wire.
  if (bytes <= reviewTransferLimits.prepared_bytes) return prepared;
  requireInput(bytes <= expandedReviewLimit, 'review transfer: expanded input exceeds limit');
  const repository = realpathSync(root);
  const projected = projectCallerLines(repository, prepared.common);
  return { kind: callerProjection, repository, original: { bytes, sha256: sha256(original) },
    ...projected, reviewers: prepared.reviewers.map(({ reviewer, dispatch }) => ({ reviewer, dispatch })) };
}

function restoreReview(wire, total) {
  exact(wire, ['kind', 'repository', 'original', 'lines', 'common', 'reviewers'], 'review projection');
  requireInput(total <= reviewTransferLimits.prepared_bytes && isAbsolute(wire.repository)
    && Array.isArray(wire.reviewers) && wire.reviewers.length <= Object.keys(reviewerTargets).length
    && Number.isSafeInteger(wire.original?.bytes) && wire.original.bytes <= expandedReviewLimit,
  'review transfer: invalid projection bounds');
  const { common, lines } = projectCallerLines(wire.repository, wire.common, true);
  const { sha256: expected, ...footprint } = common.footprint;
  requireInput(isDeepStrictEqual(lines, wire.lines) && expected === contractDigest(footprint),
    'review transfer: pinned caller footprint mismatch');
  const prepared = { status: 'prepared', kind: 'review-input', common,
    reviewers: wire.reviewers.map(entry => {
      exact(entry, ['reviewer', 'dispatch'], 'review projection reviewer');
      return { ...entry, input: common };
    }) };
  const original = JSON.stringify(prepared);
  requireInput(Buffer.byteLength(original) === wire.original.bytes && sha256(original) === wire.original.sha256,
    'review transfer: original prepared digest mismatch');
  return prepared;
}

/** Authenticate the complete transfer before returning any reconstructed input. */
function consumeReviewTransfer(root, transfer) {
  exact(transfer, ['version', 'manifest', 'prepared', 'binding'], 'review transfer');
  requireInput(transfer.version === 1, 'review transfer: unsupported version');
  exact(transfer.prepared, ['bytes', 'sha256'], 'review transfer prepared');
  requireInput(Number.isSafeInteger(transfer.prepared.bytes) && transfer.prepared.bytes > 0
    && transfer.prepared.bytes <= reviewTransferLimits.prepared_bytes && digest(transfer.prepared.sha256),
  'review transfer: prepared size/digest invalid');
  requireInput(transfer.manifest?.bytes <= reviewTransferLimits.unit_bytes,
    'review transfer: manifest exceeds byte limit');
  const manifestBytes = readPreparationArtifact(root, transfer.manifest, 'review transfer manifest');
  boundedReviewUnit(manifestBytes);
  let manifest;
  try { manifest = JSON.parse(manifestBytes); }
  catch (error) { throw new WorkflowPreparationError(`review transfer: unreadable manifest JSON: ${error.message}`); }
  exact(manifest, ['version', 'binding', 'prepared', 'limits', 'total_bytes', 'units'], 'review transfer manifest');
  requireInput(manifest.version === 1 && isDeepStrictEqual(manifest.binding, transfer.binding)
    && isDeepStrictEqual(manifest.prepared, transfer.prepared)
    && isDeepStrictEqual(manifest.limits, reviewTransferLimits),
  'review transfer: manifest binding mismatch');
  requireInput(Array.isArray(manifest.units) && manifest.units.length > 0
    && manifest.units.length <= reviewTransferLimits.max_units,
  'review transfer: incomplete unit inventory');
  requireInput(Number.isSafeInteger(manifest.total_bytes) && manifest.total_bytes > 0
    && manifest.total_bytes <= reviewTransferLimits.total_bytes,
  'review transfer: total exceeds limit');
  let offset = 0;
  let total = manifestBytes.length;
  const paths = new Set([transfer.manifest.path]);
  const units = manifest.units.map((entry, index) => {
    exact(entry, ['index', 'offset', 'content_bytes', 'lines', 'reference'], 'review transfer unit entry');
    requireInput(entry.index === index && entry.offset === offset
      && Number.isSafeInteger(entry.content_bytes) && entry.content_bytes > 0
      && entry.content_bytes <= reviewTransferLimits.chunk_bytes
      && entry.lines === 1 && entry.reference?.bytes <= reviewTransferLimits.unit_bytes
      && !paths.has(entry.reference?.path),
    'review transfer: duplicate, reordered or invalid unit');
    paths.add(entry.reference.path);
    const bytes = readPreparationArtifact(root, entry.reference, 'review transfer unit');
    boundedReviewUnit(bytes);
    requireInput(bytes.toString('utf8').split('\n').length === entry.lines,
      'review transfer: wrong unit line count');
    let unit;
    try { unit = JSON.parse(bytes); }
    catch (error) { throw new WorkflowPreparationError(`review transfer: unreadable unit JSON: ${error.message}`); }
    exact(unit, ['version', 'index', 'offset', 'text'], 'review transfer unit');
    requireInput(unit.version === 1 && unit.index === index && unit.offset === offset
      && typeof unit.text === 'string' && Buffer.byteLength(unit.text) === entry.content_bytes,
    'review transfer: unit length/position mismatch');
    offset += entry.content_bytes;
    total += bytes.length;
    requireInput(total <= reviewTransferLimits.total_bytes, 'review transfer: total exceeds limit');
    return unit;
  });
  requireInput(total === manifest.total_bytes && offset === transfer.prepared.bytes,
    'review transfer: incomplete total length');
  const bytes = Buffer.from(units.map(({ text }) => text).join(''));
  requireInput(sha256(bytes) === transfer.prepared.sha256, 'review transfer: prepared digest mismatch');
  let prepared;
  try { prepared = JSON.parse(bytes); }
  catch (error) { throw new WorkflowPreparationError(`review transfer: unreadable prepared JSON: ${error.message}`); }
  if (prepared?.kind === callerProjection) prepared = restoreReview(prepared, total);
  requireInput(prepared?.status === 'prepared' && prepared.kind === 'review-input'
    && Array.isArray(prepared.reviewers) && prepared.common
    && isDeepStrictEqual(reviewBinding(prepared), transfer.binding)
    && prepared.reviewers.every(({ reviewer, dispatch, input }) =>
      isDeepStrictEqual(input, prepared.common) && isDeepStrictEqual(dispatch, reviewerTargets[reviewer])),
  'review transfer: reconstructed binding mismatch');
  return { prepared, manifest, units };
}

export function readReviewTransfer(root, transfer) {
  try { return consumeReviewTransfer(root, transfer).prepared; }
  catch (error) {
    if (error instanceof WorkflowPreparationError) throw error;
    throw new WorkflowPreparationError(`review transfer: unreadable input: ${error.message}`);
  }
}

export function readReviewPage(root, transfer, index) {
  const { manifest, units } = consumeReviewTransfer(root, transfer);
  requireInput(index === null || (Number.isSafeInteger(index) && index >= 0 && index < units.length),
    'review transfer read: invalid unit index');
  const output = JSON.stringify(index === null ? manifest : units[index]);
  boundedReviewUnit(Buffer.from(output));
  return output;
}

const deliveryPath = (root, issue, head, policy) =>
  resolve(root, '.omo', 'review-delivery', String(issue), `${head}-${policy}.json`);

function parseReviewReturn(response) {
  try {
    return JSON.parse(response);
  } catch (error) {
    const wrapper = response.trim().match(/^```json\s*([\s\S]*)```$/u);
    if (!wrapper) throw error;
    return JSON.parse(wrapper[1]);
  }
}

/** Re-read the lead's prepared binding and the actual assigned reviewer sessions at each writer. */
export function verifyReviewerDelivery(root, issue, observation, fact, authorityPath) {
  inspectDelivery(root, issue, observation, fact, authorityPath, false);
}

export function pendingReviewAxes(root, issue, observation, authorityPath) {
  return inspectDelivery(root, issue, observation, null, authorityPath, true);
}

function inspectDelivery(root, issue, observation, fact, authorityPath, inspect) {
  const path = deliveryPath(root, issue, observation.headSha, observation.preflightPolicy.sha256);
  try {
    const stored = readFileSync(path);
    requireInput(realpathSync(path) === path, 'review delivery: redirected binding');
    const envelope = JSON.parse(stored);
    const inline = envelope.kind === 'review-input';
    const prepared = inline ? envelope : readReviewTransfer(envelope.artifact_root, envelope.transfer);
    const common = prepared.common;
    checkFirstRedDelivery(root, issue, observation, common);
    checkVerificationBlock(root, issue, observation, common);
    checkSensitivityArtifacts(common, observation);
    if (common.fix_back_verification) {
      verificationOnlyEvidence({ ...common, root }, observation, common.tree_sha, common.fix_back_verification);
    }
    const axes = observation.freshReviewAxes ?? observation.preflightPolicy.active_axes;
    requireInput(prepared.status === 'prepared' && common.issue === issue && common.head_sha === observation.headSha &&
      common.tree_sha === text(root, 'rev-parse', `${common.head_sha}^{tree}`) &&
      isDeepStrictEqual(common.contract, observation.preflight) &&
      isDeepStrictEqual(common.policy, observation.preflightPolicy) &&
      isDeepStrictEqual(prepared.reviewers.map(entry => entry.reviewer), axes),
    'review delivery: stale prepared binding');
    if (inline) {
      boundedReviewUnit(stored);
      requireInput(prepared.reviewers.every(({ input }) => isDeepStrictEqual(input, common)),
        'review delivery: incomplete inline handoff');
      if (inspect) throw new WorkflowPreparationError('inline input has no authenticated transfer history');
      return;
    }
    const grant = sha256(stored);
    const grantPath = resolve(root, '.omo/review-read-grants', grant);
    requireInput(realpathSync(grantPath) === grantPath && readFileSync(grantPath).equals(stored),
      'review delivery: missing or changed reader grant');
    const { transfer, artifact_root } = envelope;
    const manifest = JSON.parse(readPreparationArtifact(artifact_root, transfer.manifest, 'review delivery manifest'));
    requireInput(typeof authorityPath === 'string' && isAbsolute(authorityPath) &&
      realpathSync(authorityPath) === authorityPath && authorityPath.startsWith(`${root}/.omo/`) &&
      lstatSync(authorityPath).isFile() && lstatSync(authorityPath).uid === process.geteuid() &&
      (lstatSync(authorityPath).mode & 0o022) === 0, 'review delivery: lead authority unavailable');
    const authority = JSON.parse(readFileSync(authorityPath));
    requireInput(authority.grant === grant && isAbsolute(authority.native_root) &&
      realpathSync(authority.native_root) === authority.native_root &&
      !authority.native_root.startsWith(`${common.checkout}/`) && authority.native_root !== common.checkout &&
      Array.isArray(authority.reviewers) && (inspect || authority.reviewers.length === prepared.reviewers.length),
    'review delivery: incomplete assigned reviewers or wrong transfer');
    const pending = [];
    const retained = [];
    const reviews = [];
    for (const { reviewer, dispatch } of prepared.reviewers) {
      try {
      const matches = authority.reviewers.filter((record) => record.reviewer === reviewer);
      requireInput(matches.length === 1, `review delivery: missing or duplicate ${reviewer} assignment`);
      const [assignment] = matches;
      const parent = Object.hasOwn(assignment, 'parent_session_id') ? assignment.parent_session_id : authority.parent_session_id;
      requireInput(typeof parent === 'string' && parent.length > 0, `review delivery: missing ${reviewer} parent`);
      const record = native(assignment, dispatch.subagent_type, parent, authority.native_root, parseReviewReturn);
      nativePages(record.events, grant, manifest, transfer.manifest, root);
      assertReview(record.result, observation.headSha, observation.preflightPolicy.sha256);
      requireInput(record.result.reviewer === reviewer && record.result.agent === dispatch.subagent_type &&
        (inspect || isDeepStrictEqual(record.result, fact.reviews.find((entry) => entry.reviewer === reviewer))),
      `review delivery: ${reviewer} native verdict mismatch`);
      retained.push(reviewer);
      reviews.push(record.result);
      } catch (error) {
        if (!inspect) throw error;
        pending.push({ reviewer, dispatch, reason: error.message });
      }
    }
    requireInput(readFileSync(path).equals(stored) && readFileSync(grantPath).equals(stored),
      'review delivery: prepared input or grant changed during admission');
    if (inspect) {
      const readiness = observation.facts?.['review-readiness'];
      const current = readiness ? readiness.value.active && readiness.head === common.head_sha
        && readiness.value.policy_sha256 === common.preflight_sha256 && common.review_sequence === readiness.value.sequence
        : common.review_sequence === undefined && !observation.facts?.['retired-review-sequence'];
      const submission = current && !pending.length && authority.reviewers.length === reviews.length
        ? { head_sha: common.head_sha, preflight_sha256: common.preflight_sha256,
          active_axes: common.policy.active_axes, reviews } : null;
      return { grant, pending, retained, sequence: common.review_sequence ?? null, submission };
    }
  } catch (error) {
    throw new WorkflowPreparationError(`review delivery: ${error.message}`);
  }
}

function retainDelivery(input, bytes) {
  let owned;
  try {
    const path = deliveryPath(realpathSync(input.root), input.issue, input.head_sha, input.policy.sha256);
    mkdirSync(dirname(path), { recursive: true });
    requireInput(realpathSync(dirname(path)) === dirname(path), 'review delivery: redirected binding directory');
    const pending = `${path}.${randomBytes(16).toString('hex')}`;
    const fd = openSync(pending, 'wx', 0o600);
    owned = pending;
    try {
      writeFileSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
    renameSync(pending, path);
  } catch (error) {
    if (owned) {
      try { unlinkSync(owned); } catch (cleanup) {
        throw new WorkflowPreparationError(`review delivery retention: ${error.message}; cleanup: ${cleanup.message}`);
      }
    }
    throw new WorkflowPreparationError(`review delivery retention: ${error.message}`);
  }
}

/** Keep small CLI results unchanged; retain large results as bounded authenticated files. */
export function prepareReviewTransfer(input) {
  const prepared = prepareReviewInput(input);
  const inline = Buffer.from(`${JSON.stringify(prepared, null, 2)}\n`);
  if (inline.length <= reviewTransferLimits.unit_bytes
    && inline.toString('utf8').split('\n').length <= reviewTransferLimits.unit_lines) {
    retainDelivery(input, inline);
    return prepared;
  }
  const wire = reviewWireInput(prepared, input.root);
  const serialized = JSON.stringify(wire);
  const bytes = Buffer.from(serialized);
  requireInput(bytes.length <= reviewTransferLimits.prepared_bytes,
    'review transfer: prepared size exceeds total allowance');
  const binding = reviewBinding(prepared);
  const content = { bytes: bytes.length, sha256: sha256(bytes) };
  const directory = `review-transfer-${content.sha256}`;
  const store = (path, value) => {
    const data = Buffer.from(JSON.stringify(value));
    boundedReviewUnit(data);
    return { data, reference: { path: `${directory}/${path}`, bytes: data.length, sha256: sha256(data) } };
  };
  const files = [];
  let fragment = '';
  let size = 0;
  let offset = 0;
  const flush = () => {
    const index = files.length;
    const stored = store(`unit-${index}.json`, { version: 1, index, offset, text: fragment });
    files.push({ ...stored, entry: { index, offset, content_bytes: size, lines: 1, reference: stored.reference } });
    offset += size;
    fragment = '';
    size = 0;
  };
  for (const character of serialized) {
    const length = Buffer.byteLength(character);
    if (size + length > reviewTransferLimits.chunk_bytes) flush();
    fragment += character;
    size += length;
  }
  if (size) flush();
  requireInput(files.length <= reviewTransferLimits.max_units, 'review transfer: too many units');
  const manifest = { version: 1, binding, prepared: content, limits: reviewTransferLimits,
    total_bytes: 0, units: files.map(({ entry }) => entry) };
  const unitBytes = files.reduce((sum, { data }) => sum + data.length, 0);
  // Account for the decimal total's own serialized width.
  let manifestFile = store('manifest.json', manifest);
  while (manifest.total_bytes !== unitBytes + manifestFile.data.length) {
    manifest.total_bytes = unitBytes + manifestFile.data.length;
    manifestFile = store('manifest.json', manifest);
  }
  const limit = wire.kind === callerProjection
    ? reviewTransferLimits.prepared_bytes : reviewTransferLimits.total_bytes;
  requireInput(manifest.total_bytes <= limit, 'review transfer: total exceeds limit');
  const transfer = { version: 1, manifest: manifestFile.reference, prepared: content, binding };
  const result = { status: 'prepared', kind: 'review-transfer', artifact_root: input.artifact_root, transfer,
    reviewers: prepared.reviewers.map(({ reviewer, dispatch }) => ({ reviewer, dispatch, transfer })) };
  boundedReviewUnit(Buffer.from(`${JSON.stringify(result, null, 2)}\n`));
  try {
    mkdirSync(resolve(input.artifact_root, directory), { recursive: true });
    requireInput(realpathSync(resolve(input.artifact_root, directory))
      === resolve(realpathSync(input.artifact_root), directory), 'review transfer: directory escaped artifact root');
    for (const file of [...files, manifestFile]) {
      try { writeFileSync(resolve(input.artifact_root, file.reference.path), file.data, { flag: 'wx' }); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        readPreparationArtifact(input.artifact_root, file.reference, 'retained review transfer');
      }
    }
  } catch (error) {
    throw new WorkflowPreparationError(`review transfer: cannot retain complete transfer: ${error.message}`);
  }
  readReviewTransfer(input.artifact_root, transfer);
  requireInput(text(input.checkout, 'rev-parse', 'HEAD') === input.head_sha
    && text(input.checkout, 'status', '--porcelain=v1') === ''
    && text(input.root, 'rev-parse', `${input.base_ref}^{commit}`) === prepared.common.base_head_sha
    && isDeepStrictEqual(JSON.parse(readFileSync(input.accepted_contract_path, 'utf8')), input.contract),
  'review transfer: observation changed during transfer');
  if (prepared.common.fix_back_migration_receipt !== undefined) {
    requireInput(isDeepStrictEqual(prepared.common.fix_back_migration_receipt, migrationEvidenceForReview(input)),
      'migration receipt: authority changed during transfer');
  }
  if (prepared.common.fix_back_coverage !== undefined) {
    requireInput(isDeepStrictEqual(prepared.common.fix_back_coverage,
      admitCoverage(input, input.fix_back_coverage,
        (reference, label) => readPreparationArtifact(input.artifact_root, reference, label))),
    'coverage-only proof: authority changed during transfer');
  }
  if (prepared.common.coverage_completion) {
    readPreparationArtifact(input.artifact_root, prepared.common.coverage_completion, 'coverage completion plan');
  }
  if (prepared.common.fix_back_sensitivity) {
    const plan = JSON.parse(readPreparationArtifact(input.artifact_root, input.observation, 'test sensitivity plan'));
    checkSensitivityArtifacts(prepared.common, plan.obs);
  }
  if (prepared.common.fix_back_verification) {
    const plan = JSON.parse(readPreparationArtifact(input.artifact_root, input.observation, 'verification-only plan'));
    verificationOnlyEvidence(input, plan.obs, prepared.common.tree_sha, prepared.common.fix_back_verification);
  }
  retainDelivery(input, Buffer.from(`${JSON.stringify(result, null, 2)}\n`));
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [stage, path] = process.argv.slice(2);
    requireInput(['preflight', 'finalize-preflight', 'implement', 'implement-inspect', 'implement-result', 'review', 'review-read', 'fix-back-red',
      'fix-back-green', firstRedStage, existingStage, testAssumptionStage, coverageStage].includes(stage) && path && process.argv.length === 4,
    `Usage: node workflow-preparation.mjs <preflight|finalize-preflight|implement|implement-inspect|implement-result|review|review-read|fix-back-red|fix-back-green|${firstRedStage}|${existingStage}|${testAssumptionStage}|${coverageStage}> <input.json>`);
    const input = JSON.parse(readFileSync(path, 'utf8'));
    if (stage === 'preflight') {
      exact(input, ['version', 'stage', 'root', 'footprint'], 'preflight preparation');
      requireInput(input.version === 1 && input.stage === 'preflight' && isAbsolute(input.root),
        'preflight preparation: invalid stage/root');
      requireInput(Object.hasOwn(input.footprint ?? {}, 'caller_searches'), 'preflight preparation: caller_searches required');
    }
    let result;
    switch (stage) {
      case 'review': result = prepareReviewTransfer(input); break;
      case 'review-read': {
        exact(input, ['version', 'stage', 'artifact_root', 'transfer', 'index'], 'review transfer read');
        requireInput(input.version === 1 && input.stage === stage && typeof input.artifact_root === 'string'
          && isAbsolute(input.artifact_root), 'review transfer read: invalid version/stage/root');
        process.stdout.write(readReviewPage(input.artifact_root, input.transfer, input.index));
        break;
      }
      case 'finalize-preflight': result = finalizePreflight(input); break;
      case 'implement': result = prepareImplementDispatch(input); break;
      case 'implement-inspect': result = prepareImplement(input); break;
      case 'implement-result': result = prepareImplementResult(input); break;
      case 'fix-back-red': result = captureFixBackRed(input); break;
      case firstRedStage: result = captureFirstRed(input); break;
      case 'fix-back-green': result = captureFixBackGreen(input); break;
      case existingStage: result = captureExistingVitest(input); break;
      case testAssumptionStage: result = captureExistingVitest(input, testAssumptionStage); break;
      case coverageStage: result = captureCoverage(input); break;
      case 'preflight':
        result = { status: 'prepared', kind: 'preflight-input',
          dispatch: registeredDispatch(input.root, dispatchFor('preflight')),
          footprint: prepareSourceFootprint(input.root, input.footprint) };
        break;
    }
    if (stage === 'review-read') {
      // Output was already bounded above; pretty-printing can exceed its line bound.
    } else if (result.kind === 'incomplete-run') {
      process.stderr.write(`${JSON.stringify(result, null, 2)}\n`);
      process.exitCode = 2;
    } else {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ status: 'blocked', kind: 'input-preparation',
      fix_back_eligible: false, error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error instanceof DispatchPreparationError ? { subagent_type: error.subagent_type } : {}) })}\n`);
    process.exitCode = 1;
  }
}
