import { readRetroEvents, recordRetroEvent } from '../../../retrospective-lane/scripts/retro.mjs';
import { dispatchFor, readRegisteredAgents, validateDispatchTarget } from '../dispatch-targets.mjs';
import { evaluate, hasHistory } from './admission.mjs';
import { digest, parseIntake } from './contract.mjs';
import { inspectInputs, UnverifiedInput } from './inputs.mjs';

/** @import {Intake} from './contract.mjs' */
/** @import {Facts, Observation} from './decision.mjs' */

// Keep the immutable event writer, but never share a history with another intake.
/** @param {Intake} intake */
const collection = intake => `v5-${intake.intakeDigest}`;

/** @param {string} root @param {Intake} intake @param {number} issue
 * @param {string} kind @param {unknown} evidence */
export function recordObservation(root, intake, issue, kind, evidence) {
  if (!intake.issues.some(member => member.issue === issue)) {
    throw new TypeError('Unknown retrospective issue');
  }
  return recordRetroEvent(root, collection(intake), issue, kind, evidence);
}

// Decide from the complete lane before opening any reporting evidence. Only
// the lead can record completion, independently of the analyst's findings.
// For a retired attempt history the lead retains its executionOwner descriptor
// and the exact observed cleanup result. Neither is a live ownership token.
/** @param {string} root @param {string} text @param {string} repository
 * @param {Array<Partial<import('./publish.mjs').State> & {facts:Facts, obs:Observation,
 *   cleanup?:import('./publish.mjs').Result, executionOwner?:import('./ownership.mjs').Owner}>} snapshots */
export function retrospective(root, text, repository, snapshots) {
  const intake = parseIntake(text, repository);
  const remaining = [];
  const subjects = [];
  for (const { issue } of intake.issues) {
    const matches = snapshots.filter(snapshot => snapshot.facts.issue === issue);
    if (matches.length !== 1) {
      remaining.push(issue);
      continue;
    }
    const snapshot = matches[0];
    const { obs, executionOwner } = snapshot;
    const historical = hasHistory(snapshot);
    if (snapshot.pending || snapshot.attempt || (historical && executionOwner?.root !== root)) {
      remaining.push(issue);
      continue;
    }
    const active = historical ? snapshot.active : snapshot.active ?? obs.approvals;
    let decision;
    try {
      const { result } = inspectInputs(() => evaluate({ ...snapshot, text, active }, executionOwner, obs));
      decision = result.decision;
    } catch (error) {
      if (!(error instanceof UnverifiedInput) && error.code !== 'ENOENT') { throw error; }
    }
    if (!['retrospective', 'finished'].includes(decision?.action)) {
      remaining.push(issue);
      continue;
    }
    subjects.push({ issue, outcome: decision.outcome, pr: obs.pr?.number, head: obs.pr?.head, mergeSha: obs.pr?.mergeSha });
  }
  if (remaining.length) { return { remaining }; }
  const dispatch = dispatchFor('retro');
  validateDispatchTarget(dispatch, readRegisteredAgents(root));
  const subject = digest({ intakeDigest: intake.intakeDigest, subjects });
  return { subject, subjects, dispatch, events: readRetroEvents(root, collection(intake)) };
}
