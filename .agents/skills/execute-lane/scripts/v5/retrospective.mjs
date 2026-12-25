import { readRetroEvents, recordRetroEvent } from '../../../retrospective-lane/scripts/retro.mjs';
import { dispatchFor, readRegisteredAgents, validateDispatchTarget } from '../dispatch-targets.mjs';
import { digest, parseIntake } from './contract.mjs';
import { decideNext } from './decision.mjs';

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
/** @param {string} root @param {string} text @param {string} repository
 * @param {{facts:Facts, obs:Observation}[]} snapshots */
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
    const { facts, obs } = matches[0];
    const decision = decideNext(text, facts, obs);
    if (!['retrospective', 'finished'].includes(decision.action)) {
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
