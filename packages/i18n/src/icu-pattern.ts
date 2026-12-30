import { IntlMessageFormat } from 'intl-messageformat';
import type { translateI18nWithOrigin } from './service.js';

type RawInterpolation = NonNullable<ReturnType<typeof translateI18nWithOrigin>['rawMessage']>;
function expectsBranch(prefix: string): boolean {
  try {
    // A non-brace token at a fragment boundary produces a parser error at
    // that token. Earlier interpolation (including quoting) stays intact.
    new IntlMessageFormat(`${prefix}!`);
  } catch (error) {
    return (
      error instanceof SyntaxError &&
      (error.message === 'EXPECT_SELECT_ARGUMENT_SELECTOR_FRAGMENT' ||
        error.message === 'EXPECT_PLURAL_ARGUMENT_SELECTOR_FRAGMENT') &&
      'location' in error &&
      (error.location as { start: { offset: number } }).start.offset === prefix.length
    );
  }
  return false;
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

  let pattern = '';
  let cursor = 0;
  for (const { start, end, value } of raw.replacements) {
    const literal = raw.pattern.slice(cursor, start);
    pattern += literal;
    if (expectsBranch(pattern)) {
      const placeholder = raw.pattern.slice(start, end);
      try {
        // Core interpolation names are not necessarily valid ICU identifiers.
        new IntlMessageFormat(placeholder.slice(1, -1));
        pattern += placeholder;
      } catch {
        pattern += value;
      }
    } else {
      pattern += value;
    }
    cursor = end;
  }
  const suffix = raw.pattern.slice(cursor);

  try {
    new IntlMessageFormat(pattern + suffix);
  } catch {
    // Keep the existing interpolation-then-format behavior for patterns that
    // require interpolation to become parseable. The final parser owns errors.
    return message;
  }

  return pattern + suffix;
}
