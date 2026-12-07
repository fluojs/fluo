import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';

const requireEvidence = (condition, reason) => {
  if (!condition) throw new TypeError(`migration receipt: ${reason}`);
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const parseMigrationReturn = response => JSON.parse(response.match(/```json\s*([\s\S]*?)```/u)?.[1] ?? response);

export const native = (record, agent, parent, root, parseReturn = parseMigrationReturn) => {
  requireEvidence(isAbsolute(record.task) && realpathSync(record.task) === record.task && lstatSync(record.task).isFile(),
    'missing canonical lead record');
  const task = JSON.parse(readFileSync(record.task));
  requireEvidence(/^st_[a-f0-9]+$/u.test(task.task_id) &&
    record.task === resolve(root, 'tasks', `${task.task_id}.json`) &&
    typeof record.session === 'string' && realpathSync(record.session) === record.session &&
    record.session === resolve(root, 'children', task.task_id, 'sessions', task.task_id, basename(record.session)) &&
    basename(record.session).endsWith(`_${task.child_session_id}.jsonl`), 'native record location mismatch');
  const events = readFileSync(record.session, 'utf8').trimEnd().split('\n').map(JSON.parse);
  const header = events[0];
  requireEvidence(task.status === 'completed' && task.agent_type === agent &&
    task.parent_session_id === parent && header.type === 'session' &&
    header.id === task.child_session_id && header.spawnedBy?.taskId === task.task_id &&
    header.spawnedBy?.parentSessionId === parent && typeof task.root_session_id === 'string' &&
    header.spawnedBy?.rootSessionId === task.root_session_id, 'native task/session identity mismatch');
  const response = task.final_response;
  requireEvidence(typeof response === 'string', 'missing native return');
  const finalText = events.flatMap(({ message }) => message?.role === 'assistant'
    ? message.content.filter(({ type }) => type === 'text').map(({ text }) => text) : []).at(-1);
  requireEvidence(finalText === response, 'native return unavailable');
  return { task, events, result: parseReturn(response) };
};

export const nativePages = (events, grant, manifest, reference) => {
  const calls = new Set();
  let pending = null;
  let delivered = 0;
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content ?? []) {
        if (item.type === 'toolCall' && item.name === 'mcp_fluo_review_read_page' &&
          item.arguments?.grant === grant) {
          requireEvidence(typeof item.id === 'string' && item.id.length > 0 &&
            pending === null && delivered <= manifest.units.length && !calls.has(item.id) &&
            item.arguments.index === (delivered === 0 ? null : delivered - 1), 'native review page order');
          calls.add(item.id);
          pending = { id: item.id, index: item.arguments.index };
        }
      }
    } else if (message?.role === 'toolResult' && calls.has(message.toolCallId)) {
      requireEvidence(pending?.id === message.toolCallId && !message.isError, 'native review page order or incomplete delivery');
      const index = pending.index;
      const expected = index === null ? reference : manifest.units[index]?.reference;
      const text = Array.isArray(message.content) && message.content.every(block =>
        block?.type === 'text' && typeof block.text === 'string')
        ? message.content.map(({ text }) => text).join('') : undefined;
      requireEvidence(expected && typeof text === 'string' && Buffer.byteLength(text) === expected.bytes &&
        hash(text) === expected.sha256, 'native review page mismatch');
      pending = null;
      delivered++;
    }
  }
  requireEvidence(pending === null && delivered === manifest.units.length + 1, 'incomplete native review delivery');
};
