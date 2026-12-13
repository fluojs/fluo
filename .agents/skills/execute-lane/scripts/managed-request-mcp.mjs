import { createInterface } from 'node:readline';
import { createSubmission, readDelivery } from './managed-request.mjs';

const objectInput = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const definitions = [
  { name: 'submit', description: 'Submit a literal command for the lead to service; this never launches it.',
    inputSchema: objectInput({ command: { type: 'string' } }) },
  { name: 'result', description: 'Read lead-published status and output preview for this submission handle.',
    inputSchema: objectInput({ handle: { type: 'string', pattern: '^[a-f0-9]{64}$' } }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
];

function blocks(value) {
  const content = [];
  let text = '';
  let bytes = 0;
  for (const character of JSON.stringify(value)) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 4096) {
      content.push({ type: 'text', text });
      text = '';
      bytes = 0;
    }
    text += character;
    bytes += size;
  }
  content.push({ type: 'text', text });
  return content;
}

function respond({ id, method, params }) {
  if (id === undefined) return;
  let result;
  switch (method) {
    case 'initialize':
      result = { protocolVersion: '2025-11-25', capabilities: { tools: {} },
        serverInfo: { name: 'fluo-managed', version: '2' } };
      break;
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools: definitions }; break;
    case 'tools/call':
      try {
        if (params?.name === 'submit') result = { content: blocks(createSubmission(params.arguments)) };
        else if (params?.name === 'result') result = { content: blocks(readDelivery(process.cwd(), params.arguments)) };
        else return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } };
      } catch (error) {
        result = { isError: true, content: blocks({ kind: 'input-preparation',
          fix_back_eligible: false, error: error.message }) };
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
