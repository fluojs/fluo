import { IntlMessageFormat } from 'intl-messageformat';
import type { translateI18nWithOrigin } from './service.js';

type RawInterpolation = NonNullable<ReturnType<typeof translateI18nWithOrigin>['rawMessage']>;
type MessageAst = ReturnType<IntlMessageFormat['getAst']>;

function collectBranchStarts(ast: MessageAst, branches: Map<number, number>): void {
  for (const element of ast) {
    if ('options' in element) {
      for (const option of Object.values(element.options)) {
        if (option.location !== undefined) {
          branches.set(option.location.start.offset, option.location.end.offset);
        }
        collectBranchStarts(option.value, branches);
      }
    } else if ('children' in element) {
      collectBranchStarts(element.children, branches);
    }
  }
}

/**
 * Preserves ICU branch braces that overlap a core interpolation placeholder.
 *
 * @param message Actual result of the core translation.
 * @param raw Original pattern and the replacements performed by the core.
 * @returns The pattern to pass to MessageFormat.
 * @internal
 */
export function preserveIcuBranchArguments(message: string, raw: RawInterpolation | undefined): string {
  if (raw === undefined || raw.replacements.length === 0) {
    return message;
  }

  // Collapse each double-brace match to one brace pair without moving source offsets.
  // In the resulting syntax tree, an exact option span identifies the outer branch
  // delimiter rather than an ordinary simple interpolation placeholder.
  let masked = '';
  let cursor = 0;
  for (const { start, end } of raw.replacements) {
    masked += `${raw.pattern.slice(cursor, start)}{${'x'.repeat(end - start - 2)}}`;
    cursor = end;
  }
  masked += raw.pattern.slice(cursor);

  const branches = new Map<number, number>();
  try {
    collectBranchStarts(new IntlMessageFormat(masked, undefined, undefined, { captureLocation: true }).getAst(), branches);
  } catch {
    // Keep the existing interpolation-then-format behavior for patterns that
    // require interpolation to become parseable. The final parser owns errors.
    return message;
  }

  let pattern = '';
  cursor = 0;
  for (const { start, end, value } of raw.replacements) {
    pattern += raw.pattern.slice(cursor, start) + (branches.get(start) === end ? raw.pattern.slice(start, end) : value);
    cursor = end;
  }
  return pattern + raw.pattern.slice(cursor);
}
