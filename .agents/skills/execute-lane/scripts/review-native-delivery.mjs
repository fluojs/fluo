import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { terminalAnswer } from './managed-execution.mjs';
import { reviewChallenge, reviewPageDirectory, validReadContext, verifyReviewChallenge } from './review-binding.mjs';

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
    record.task === resolve(root, 'tasks', `${task.task_id}.json`), 'native record location mismatch');
  const challenge = reviewChallenge(record, task, root);
  if (!challenge) {
    requireEvidence(typeof record.session === 'string' && realpathSync(record.session) === record.session &&
      record.session === resolve(root, 'children', task.task_id, 'sessions', task.task_id, basename(record.session)) &&
      basename(record.session).endsWith(`_${task.child_session_id}.jsonl`), 'native record location mismatch');
  }
  const events = readFileSync(record.session, 'utf8').trimEnd().split('\n').map(JSON.parse);
  const header = events[0];
  requireEvidence(task.status === 'completed' && task.agent_type === agent &&
    task.parent_session_id === parent && header.type === 'session' &&
    header.id === task.child_session_id && header.spawnedBy?.taskId === task.task_id &&
    header.spawnedBy?.parentSessionId === parent && typeof task.root_session_id === 'string' &&
    header.spawnedBy?.rootSessionId === task.root_session_id, 'native task/session identity mismatch');
  if (challenge) verifyReviewChallenge(challenge, events);
  const response = task.final_response;
  requireEvidence(typeof response === 'string', 'missing native return');
  if (challenge) {
    const answer = terminalAnswer(events, task);
    requireEvidence(answer !== null, 'missing final reviewer answer');
    return { task, events, result: parseReturn(answer === undefined ? response : answer.text) };
  }
  const finalText = events.flatMap(({ message }) => message?.role === 'assistant'
    ? message.content.filter(({ type }) => type === 'text').map(({ text }) => text) : []).at(-1);
  requireEvidence(finalText === response, 'native return unavailable');
  return { task, events, result: parseReturn(response) };
};

// Compact JSON has no literal line breaks. Wrap only the display copy, keeping
// every tool result below the context pruning threshold even for escaped JSON.
export function readParts(text, group) {
  const parts = [];
  let part = '';
  let size = 0;
  let column = 0;
  for (const character of text) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > 4000) {
      parts.push(part);
      part = '';
      size = column = 0;
    }
    if (column + bytes > 500) {
      part += '\n';
      column = 0;
    }
    part += character;
    size += bytes;
    column += bytes;
  }
  if (part) parts.push(part);
  if (group === undefined) return parts;
  const label = group === 0 ? 'manifest' : `unit ${group - 1}`;
  return parts.map((payload, index) => {
    const end = index + 1 === parts.length ? '[end group]' : '[continue]';
    return `[${label} part ${index + 1}/${parts.length}]\n${payload}\n${end}`;
  });
}

function readText(message, root) {
  const [body, ...context] = message.content ?? [];
  requireEvidence(message.toolName === 'read' && message.isError === false &&
    body?.type === 'text' && typeof body.text === 'string' && Buffer.byteLength(body.text) <= 4096 &&
    validReadContext(context, root),
  'invalid native read response');
  return body.text;
}

function* deliveredParts(events, grant, root) {
  let directory;
  const calls = new Set();
  let pending = null;
  let transport;
  let file = 0;
  let page = 0;
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content ?? []) {
        if (item.type !== 'toolCall') continue;
        const args = item.arguments;
        const legacy = item.name === 'mcp_fluo_review_read_page' && args?.grant === grant;
        // Match the reserved namespace conservatively even on case-insensitive
        // hosts. Only the unmodified, canonical path can count as evidence.
        const read = root && item.name === 'read' && typeof args?.path === 'string' &&
          args.path.normalize('NFKC').toLowerCase().split(/[\\/]/u).slice(0, -1)
            .some(component => component === 'review-read-pages' || component === grant);
        if (!legacy && !read) continue;
        transport ??= item.name;
        requireEvidence(item.name === transport && typeof item.id === 'string' && item.id.length > 0 &&
          !pending && !calls.has(item.id), 'native review page order');
        if (legacy) {
          requireEvidence(args.index === (page === 0 ? null : page - 1), 'native review page order');
          page++;
        } else {
          directory ??= reviewPageDirectory(root, grant, args.path);
          requireEvidence(args.path === resolve(directory, `${file}.txt`) && args.offset === 1 &&
            args.limit === 2000 && Object.keys(args).length === 3, 'native review file order or range');
          file++;
        }
        calls.add(item.id);
        pending = item.id;
      }
    } else if (message?.role === 'toolResult' && calls.has(message.toolCallId)) {
      requireEvidence(pending === message.toolCallId && !message.isError &&
        (message.toolName === undefined || message.toolName === transport), 'native review page order or incomplete delivery');
      pending = null;
      if (transport === 'read') yield { text: readText(message, root), wrapped: true };
      else {
        requireEvidence(Array.isArray(message.content) && message.content.every(block =>
          block?.type === 'text' && typeof block.text === 'string'), 'native review page mismatch');
        yield { text: message.content.map(block => block.text).join(''), wrapped: false };
      }
    }
  }
  requireEvidence(!pending, 'incomplete native review delivery');
}

export const nativePages = (events, grant, manifest, reference, root) => {
  const references = [reference, ...manifest.units.map(unit => unit.reference)];
  let page = 0;
  let parts = [];
  let framed;
  let payload = '';
  for (const { text, wrapped } of deliveredParts(events, grant, root)) {
    const expected = references[page];
    requireEvidence(expected && text.length, 'native review page mismatch');
    framed ??= wrapped && text.startsWith('[manifest part ');
    parts.push(text);
    const body = framed ? text.split('\n').slice(1, -1).join('') : text.replaceAll('\n', '');
    requireEvidence(!framed || body.length, 'native review page missing payload');
    payload += wrapped ? body : text;
    if (wrapped && Buffer.byteLength(payload) < expected.bytes) continue;
    requireEvidence(Buffer.byteLength(payload) === expected.bytes && hash(payload) === expected.sha256 &&
      (!wrapped || isDeepStrictEqual(parts, readParts(payload, framed ? page : undefined))),
    `native review page mismatch at group ${page}`);
    parts = [];
    payload = '';
    page++;
  }
  requireEvidence(page === references.length && !parts.length, 'incomplete native review delivery');
};
