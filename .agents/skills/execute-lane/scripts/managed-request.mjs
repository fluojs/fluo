import { createHash, randomBytes } from 'node:crypto';
export const quoteManagedArgument = value => `'${value.replaceAll("'", "'\\''")}'`;
export const isManagedToken = token => typeof token === 'string' && /^[0-9a-f]{32}$/u.test(token);
export const isManagedCommand = command => typeof command === 'string' && command.trim() !== '' &&
  !command.includes('\0') && Buffer.from(command, 'utf8').toString('utf8') === command;

export function parseManagedRequest(args, prefix, binding, callId) {
  if (!args || typeof args.command !== 'string' || !Object.keys(args).every(key =>
    ['command', 'description', 'timeout', 'run_in_background', 'auto_reap_minutes', 'cols', 'rows'].includes(key))) {
    throw new TypeError('managed execution: unknown bash transport option');
  }
  const separator = args.command.indexOf(' ', prefix.length);
  const selector = args.command.slice(prefix.length, separator);
  const quoted = args.command.slice(separator + 1);
  const command = quoted.slice(1, -1).replaceAll("'\\''", "'");
  const automatic = selector === 'auto';
  if (!isManagedCommand(command) || !(automatic || isManagedToken(selector)) ||
    args.command !== `${prefix}${selector} ${quoteManagedArgument(command)}` ||
    (automatic && args.run_in_background !== undefined && args.run_in_background !== false)) {
    throw new TypeError('managed execution: unmatched bash transport');
  }
  const token = automatic ? createHash('sha256').update(
    JSON.stringify(['fluo-managed-auto-v1', binding.key, binding.id, callId, command]),
  ).digest('hex').slice(0, 32) : selector;
  return { token, command, automatic, call_id: callId };
}

export function automaticRequest(prefix, binding, command) {
  const encoded = `${prefix}auto ${quoteManagedArgument(command)}`;
  const parsed = parseManagedRequest({ command: encoded }, prefix, binding, 'encoding-check');
  if (parsed.command !== command || !parsed.automatic) throw new TypeError('managed execution: encoding mismatch');
  return encoded;
}
