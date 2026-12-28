import { createHash } from 'node:crypto';

export const REVIEW_AXES = ['contract', 'code', 'verification'];
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const canonical = (v) => Array.isArray(v) ? v.map(canonical)
  : record(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
export const contractDigest = (v) => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
export const issueDigest = ({ title, body }) => contractDigest({ title, body });
const strings = (v) => Array.isArray(v) && v.length > 0
  && v.every((s) => typeof s === 'string' && s.trim().length > 0) && new Set(v).size === v.length;
const safePath = (p) => typeof p === 'string' && p.length > 0 && !p.startsWith('/')
  && !p.includes('\\') && !/[\x00-\x1f*?]/u.test(p)
  && p.replace(/\/$/u, '').split('/').every((part) => part && part !== '.' && part !== '..');

// Enforcement and agent instruction surfaces never inherit a docs/test exemption.
export const classifyReviewAxes = (files) => {
  if (!strings(files) || files.some((p) => !safePath(p) || p.endsWith('/'))) return [...REVIEW_AXES];
  if (files.some((p) => /^(?:\.agents\/|\.github\/|\.claude\/|\.cursor\/|\.changeset\/|tooling\/(?:governance|ci|release)\/)/u.test(p)
    || /(?:^|\/)(?:AGENTS|CLAUDE|SKILL|CONTEXT|CONTRIBUTING|CODE_OF_CONDUCT|SECURITY|copilot-instructions)(?:\.[^/]*)?\.md$/u.test(p)
    || /\.instructions\.md$/u.test(p)
    || /(?:^|[/-])governance(?:[/.\-]|$)/u.test(p))) return [...REVIEW_AXES];
  // MDX executes JS/JSX; executable docs/examples cannot use a prose exemption.
  if (files.some((p) => /\.mdx$/u.test(p) || /^docs\/(?:.*\/)?examples?\/.*\.(?:[cm]?[jt]sx?|vue|svelte|sh)$/u.test(p))) return [...REVIEW_AXES];
  const isTest = (p) => /\.(?:test|spec|test-fixture)\.[cm]?[jt]sx?$/u.test(p)
    || /(?:^|\/)(?:__tests__|__fixtures__|tests?|fixtures|test-fixtures|test-types)\//u.test(p);
  if (files.every(isTest)) return ['code', 'verification'];
  if (files.every((p) => !isTest(p) && (/\.(?:md|rst)$/u.test(p)
    || /^docs\/.*\.txt$/u.test(p)
    || /(?:^|\/)(?:README|LICENSE|LICENCE)$/u.test(p)))) return ['contract'];
  return [...REVIEW_AXES];
};
