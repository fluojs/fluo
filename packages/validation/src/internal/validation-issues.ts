import type { ValidationIssueMetadata, ValidationRuleResult } from '@fluojs/core/request-pipeline';

import type { ValidationIssue } from '../types.js';

function normalizeIssue(
  issue: ValidationIssueMetadata,
  field: string | undefined,
  source: ValidationIssue['source'],
): ValidationIssue {
  return {
    code: issue.code,
    field: issue.field ?? field,
    message: issue.message,
    source: issue.source ?? source,
  };
}

/**
 * Convert a validation rule result to normalized issues.
 *
 * @param result Result returned by the rule.
 * @param field Default field path for issues without one.
 * @param source Default input source for issues without one.
 * @param fallback Code and message to use when the rule returns false.
 * @returns The normalized issues, or an empty array when the rule passes.
 */
export function normalizeResult(
  result: ValidationRuleResult,
  field: string | undefined,
  source: ValidationIssue['source'],
  fallback: { readonly code: string; readonly message: string },
): ValidationIssue[] {
  if (result === undefined || result === true) {
    return [];
  }

  if (result === false) {
    return [{ code: fallback.code, field, message: fallback.message, source }];
  }

  if (Array.isArray(result)) {
    return result.map((issue) => normalizeIssue(issue, field, source));
  }

  return [normalizeIssue(result as ValidationIssueMetadata, field, source)];
}

/**
 * Join field paths without inserting a dot before a bracketed index.
 *
 * @param parent Existing field path.
 * @param child Optional nested field path or bracketed index.
 * @returns The combined path, or the parent path when the child is empty.
 */
export function joinFieldPath(parent: string, child?: string): string {
  if (!child) return parent;
  return child.startsWith('[') ? `${parent}${child}` : `${parent}.${child}`;
}

/**
 * Qualify nested issues with their parent field path.
 *
 * @param issues Issues from the nested validation.
 * @param fieldPrefix Parent path to prepend.
 * @param source Default input source for issues without one.
 * @returns New issues with qualified paths and their existing sources preserved.
 */
export function prefixIssues(
  issues: readonly ValidationIssue[],
  fieldPrefix: string,
  source: ValidationIssue['source'],
): ValidationIssue[] {
  return issues.map((issue) => ({
    ...issue,
    field: joinFieldPath(fieldPrefix, issue.field),
    source: issue.source ?? source,
  }));
}

/**
 * Create an issue from a validation failure's code and message.
 *
 * @param fallback Code and message describing the failure.
 * @param field Path of the field that failed validation.
 * @param source Input source for the field, if known.
 * @returns The issue at the supplied field path.
 */
export function buildIssue(
  fallback: { readonly code: string; readonly message: string },
  field: string,
  source: ValidationIssue['source'],
): ValidationIssue {
  return {
    code: fallback.code,
    field,
    message: fallback.message,
    source,
  };
}
