import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { readReviewPage } from './workflow-preparation.mjs';

const name = 'read_page';
const schema = {
  type: 'object',
  properties: { grant: { type: 'string', pattern: '^[a-f0-9]{64}$' }, index: { type: ['integer', 'null'], minimum: 0 } },
  required: ['grant', 'index'], additionalProperties: false,
};

function splitTextBlocks(value) {
  const content = [];
  let text = '';
  let bytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character);
    // Context pruning preserves text blocks at or below 4096 UTF-8 bytes.
    if (bytes + characterBytes > 4096) {
      content.push({ type: 'text', text });
      text = '';
      bytes = 0;
    }
    text += character;
    bytes += characterBytes;
  }
  content.push({ type: 'text', text });
  return content;
}

function page(args) {
  if (!args || Object.keys(args).sort().join(',') !== 'grant,index'
    || typeof args.grant !== 'string' || !/^[a-f0-9]{64}$/u.test(args.grant)
    || !(args.index === null || (Number.isSafeInteger(args.index) && args.index >= 0))) throw Error('Invalid page request');
  const file = resolve('.omo/review-read-grants', args.grant);
  if (realpathSync(file) !== file) throw Error('Redirected grant');
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== args.grant) throw Error('Changed grant');
  const { kind, status, artifact_root, transfer } = JSON.parse(bytes);
  if (kind !== 'review-transfer' || status !== 'prepared') throw Error('Unprepared grant');
  return readReviewPage(artifact_root, transfer, args.index);
}

const info = { name: 'fluo-review', version: '1' };
function respond(request) {
  const { id, method, params } = request;
  if (id === undefined) return;
  let result;
  switch (method) {
    case 'initialize':
      result = { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: info };
      break;
    case 'ping': result = {}; break;
    case 'tools/list':
      result = { tools: [{ name, inputSchema: schema, description: 'Read one authenticated review transfer page; null selects its manifest.',
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }] };
      break;
    case 'tools/call':
      if (params?.name !== name) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } };
      try { result = { content: splitTextBlocks(page(params.arguments)) }; }
      catch (error) {
        result = { isError: true, content: splitTextBlocks(JSON.stringify({
          kind: 'input-preparation', fix_back_eligible: false, error: error.message,
        })) };
      }
      break;
    default: return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  }
  return { jsonrpc: '2.0', id, result };
}

for await (const line of createInterface({ input: process.stdin })) {
  let response;
  try { response = respond(JSON.parse(line)); }
  catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid request' } }; }
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
