import { MIGRATION_TRANSFORMS, type MigrationTransformKind } from '../transforms/nestjs-migrate.js';

/**
 * Provides canonical migration transform tokens accepted by CLI options.
 */
export const MIGRATION_TRANSFORM_CLI_TOKENS = MIGRATION_TRANSFORMS;

/** Maps accepted legacy CLI input tokens to canonical migration transform kinds. */
const LEGACY_MIGRATION_TRANSFORM_ALIASES: Readonly<Record<string, MigrationTransformKind>> = {
  'inject-params': 'injectable',
  tests: 'testing',
};

/**
 * Parse canonical or legacy migration transform tokens from one CLI option.
 *
 * @param rawValue Comma-separated transform tokens passed to the CLI.
 * @param optionName CLI option that supplied the transform tokens.
 * @returns Canonical migration transform kinds.
 * @throws When the option has no tokens or includes an unsupported token.
 */
export function parseMigrationTransformList(
  rawValue: string,
  optionName: '--only' | '--skip',
): MigrationTransformKind[] {
  const values = rawValue
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (values.length === 0) {
    throw new Error(`${optionName} requires a non-empty comma-separated transform list.`);
  }

  const transforms: MigrationTransformKind[] = [];
  const invalid: string[] = [];
  for (const value of values) {
    const transform =
      MIGRATION_TRANSFORMS.find((candidate) => candidate === value) ??
      (Object.hasOwn(LEGACY_MIGRATION_TRANSFORM_ALIASES, value)
        ? LEGACY_MIGRATION_TRANSFORM_ALIASES[value]
        : undefined);
    if (transform) {
      transforms.push(transform);
    } else {
      invalid.push(value);
    }
  }

  if (invalid.length > 0) {
    throw new Error(
      `Unknown transform(s): ${invalid.join(', ')}. Available transforms: ${MIGRATION_TRANSFORM_CLI_TOKENS.join(', ')}.`,
    );
  }

  return transforms;
}
