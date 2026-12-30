import { findExportedApplicationOptions } from './express-application-ownership-exports.mjs';
import { enforceAdapterOwnedApplicationSource } from './express-application-ownership-source.mjs';
import { readGovernanceText } from './package-documentation.mjs';

const adapterSourcePath = 'packages/platform-express/src/adapter.ts';
const governedDocuments = [
  ['packages/platform-express/README.md', 'en'],
  ['packages/platform-express/README.ko.md', 'ko'],
  ['docs/getting-started/migrate-from-nestjs.md', 'en'],
  ['docs/getting-started/migrate-from-nestjs.ko.md', 'ko'],
  ['docs/guides/express-listener.md', 'en'],
  ['docs/guides/express-listener.ko.md', 'ko'],
  ['docs/reference/package-surface.md', 'en'],
  ['docs/reference/package-surface.ko.md', 'ko'],
  ['docs/reference/package-chooser.md', 'en'],
  ['docs/reference/package-chooser.ko.md', 'ko'],
  ['docs/CONTEXT.md', 'en'],
  ['docs/CONTEXT.ko.md', 'ko'],
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Express application ownership contract check failed: ${message}`);
  }
}

function clauses(content) {
  return content
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/^```[\s\S]*?^```\s*$/gmu, '')
    .replace(/\*\*|__/gu, '')
    .replace(/([^\n])\n(?=[^\n])/gu, '$1 ')
    .split(/(?<=[.!?;。！？；])\s+|\n+/u)
    .map((clause) => clause.replace(/\s+/gu, ' ').trim())
    .filter(Boolean);
}

function hasAll(clause, patterns) {
  return patterns.every((pattern) => pattern.test(clause));
}

function findGuidance(content, locale) {
  const documentClauses = clauses(content);
  const languagePatterns =
    locale === 'en'
      ? {
          adoptionAction: /\b(?:adopt|accept|attach|pass|reuse|supply)\w*\b/iu,
          constructionTime:
            /\b(?:construction-time|at construction time|during adapter construction|when the adapter is (?:created|constructed))\b/iu,
          lateBoundary: /\b(?:after\s+bootstrap|post-bootstrap)\b/iu,
          negative: /\b(?:cannot|does not|do not|never|no|not (?:a )?supported|unsupported)\b/iu,
          portableAction: /\b(?:prefer|rewrite|rewritten|move)\w*\b/iu,
        }
      : {
          adoptionAction: /(?:채택|전달|연결|재사용|받)/u,
          constructionTime: /(?:construction-time|adapter (?:생성|구성) 시점|adapter를 (?:생성|구성)할 때)/u,
          lateBoundary: /(?:bootstrap (?:이후|후)|post-bootstrap)/u,
          negative: /(?:지원하지|할 수 없|불가|금지|아니|않|없)/u,
          portableAction: /(?:우선|재작성|옮기|바꾸)/u,
        };
  const existingApplication =
    locale === 'en' ? /existing Express (?:app(?:lication)?)/iu : /기존 Express (?:app(?:lication)?)/iu;
  const nativeMiddleware = /`?nativeMiddleware`?/u;
  const nativeUse = /`?use\(\.\.\.\)`?/u;
  const portableMiddleware = /fluo `Middleware`/u;

  return {
    adoption: documentClauses.some((clause) =>
      hasAll(clause, [existingApplication, languagePatterns.adoptionAction, languagePatterns.negative]),
    ),
    construction: documentClauses.some((clause) =>
      hasAll(clause, [nativeMiddleware, languagePatterns.constructionTime]),
    ),
    lateMutation: documentClauses.some((clause) =>
      hasAll(clause, [nativeUse, languagePatterns.lateBoundary, languagePatterns.negative]),
    ),
    portability: documentClauses.some((clause) =>
      hasAll(clause, [portableMiddleware, languagePatterns.portableAction]),
    ),
  };
}

function contradictionMessage(content, locale) {
  const existingApplication =
    locale === 'en' ? /existing Express (?:app(?:lication)?)/iu : /기존 Express (?:app(?:lication)?)/iu;
  const languagePatterns =
    locale === 'en'
      ? {
          adoptionAction: /\b(?:adopt|accept|attach|pass|reuse|supply)\w*\b/iu,
          lateAction: /\b(?:append|attach|call|mutate|register|use)\w*\b/iu,
          negative: /\b(?:cannot|does not|do not|never|no|not supported|unsupported)\b/iu,
          positive: /\b(?:allows?|can|may|supports?|is available|is supported)\b/iu,
        }
      : {
          adoptionAction: /(?:채택|전달|연결|재사용|받)/u,
          lateAction: /(?:추가|연결|호출|변경|등록|사용)/u,
          negative: /(?:지원하지|할 수 없|불가|금지|아니|않|없)/u,
          positive: /(?:할 수 있|지원(?:합니다|된다|됩니다)|허용|가능)/u,
        };

  for (const clause of clauses(content)) {
    const connectivePropositions = clause.split(/(?:,\s*|\s+)(?:and|but|however|yet)\s+|(?<=지만)\s*|(?<=않으며)\s*/iu);
    const propositions = connectivePropositions.flatMap((proposition) =>
      languagePatterns.negative.test(proposition) && languagePatterns.positive.test(proposition)
        ? proposition.split(/,\s*/u)
        : [proposition],
    );
    for (const proposition of propositions) {
      const isNegative = languagePatterns.negative.test(proposition);
      if (
        existingApplication.test(proposition) &&
        languagePatterns.adoptionAction.test(proposition) &&
        languagePatterns.positive.test(proposition) &&
        !isNegative
      ) {
        return 'must not claim that an existing Express application can be adopted.';
      }
      if (
        /(?:\b(?:after\s+bootstrap|post-bootstrap)\b|bootstrap (?:이후|후))/iu.test(proposition) &&
        /`?use\(\.\.\.\)`?/u.test(proposition) &&
        languagePatterns.lateAction.test(proposition) &&
        languagePatterns.positive.test(proposition) &&
        !isNegative
      ) {
        return 'must not claim that native middleware can be appended after bootstrap through use(...).';
      }
    }
  }

  return undefined;
}

export function enforceExpressApplicationOwnershipDocs(readText = readGovernanceText) {
  const adapterSource = readText(adapterSourcePath);
  const exposedOptions = findExportedApplicationOptions({
    content: adapterSource,
    readText,
    sourcePath: adapterSourcePath,
  });
  assert(
    exposedOptions.length === 0,
    `${adapterSourcePath} must not expose existing Express application adoption options; found ${exposedOptions.join(', ')}.`,
  );
  enforceAdapterOwnedApplicationSource(adapterSource, adapterSourcePath);
  enforceExpressMiddlewareDocs(readText);

  for (const [relativePath, locale] of governedDocuments) {
    const content = readText(relativePath);
    const guidance = findGuidance(content, locale);
    const missing = Object.entries(guidance)
      .filter(([, present]) => !present)
      .map(([name]) => name);
    assert(
      missing.length === 0,
      `${relativePath} must document adapter-owned Express application construction, construction-time nativeMiddleware, unsupported post-bootstrap use(...), and portable fluo Middleware guidance; missing ${missing.join(', ')}.`,
    );

    const contradiction = contradictionMessage(content, locale);
    assert(!contradiction, `${relativePath} ${contradiction ?? ''}`);
  }
}

export function enforceExpressMiddlewareDocs(readText = readGovernanceText) {
  for (const base of [
    'packages/platform-express/README',
    'docs/reference/package-surface',
    'docs/getting-started/migrate-from-nestjs',
  ]) {
    for (const suffix of ['.md', '.ko.md']) {
      const path = `${base}${suffix}`;
      const markdown = readText(path).replace(/<!--[\s\S]*?-->/gu, '');
      const guidance =
        base === 'docs/reference/package-surface'
          ? (markdown.match(/^\|[^\n]*@fluojs\/platform-express[^\n]*$/gmu) ?? []).join('\n')
          : base === 'docs/getting-started/migrate-from-nestjs'
            ? (markdown.match(/^- [^\n]*@fluojs\/platform-express[^\n]*(?:\n[ \t]+[^\n]+)*/gmu) ?? []).join('\n')
            : markdown;
      const statements = clauses(guidance).map((clause) => clause.replace(/`/gu, ''));
      const negative =
        /(?:does not|do not|not portable|not an implicit|cannot|unsupported|never|아닙|아니|않|안 됩니다|금지)/iu;
      const native = /(?:Express\/Connect|native Express)/iu;
      const portable = /fluo.*(?:middleware|MiddlewareContext)|Middleware.*fluo/iu;
      assert(
        statements.some(
          (statement) =>
            negative.test(statement) &&
            ((native.test(statement) && portable.test(statement)) ||
              (/@fluojs\/platform-express/u.test(statement) &&
                /implicit middleware translation layer/u.test(statement))),
        ),
        `${path}: EXPRESS_NATIVE_COMPATIBILITY must deny direct portable middleware compatibility.`,
      );
      assert(
        statements.some(
          (statement) =>
            /nativeMiddleware/u.test(statement) &&
            /(?:construction-time|at construction time|during adapter construction|생성 시점)/iu.test(statement),
        ),
        `${path}: EXPRESS_NATIVE_CONSTRUCTION must require construction-time nativeMiddleware.`,
      );
      assert(
        statements.some(
          (statement) =>
            /nativeMiddleware/u.test(statement) &&
            /(?:pre-router|before.*(?:Router|routing)|(?:Router|routing).*먼저|routing 전)/iu.test(statement),
        ),
        `${path}: EXPRESS_NATIVE_ORDER must place nativeMiddleware before routing.`,
      );
      if (base !== 'docs/reference/package-surface') {
        assert(
          statements.some(
            (statement) => /nativeMiddleware/u.test(statement) && /(?:array order|배열 순서)/iu.test(statement),
          ),
          `${path}: EXPRESS_NATIVE_ORDER must retain array order.`,
        );
      }
      if (base === 'packages/platform-express/README') {
        assert(
          statements.some(
            (statement) =>
              /getServer\(\)/u.test(statement) &&
              /Node HTTP\/HTTPS server/u.test(statement) &&
              /(?:narrow|좁은)/u.test(statement),
          ),
          `${path}: EXPRESS_SERVER_BOUNDARY must keep getServer at the narrow Node HTTP/HTTPS integration boundary.`,
        );
        assert(
          statements.some(
            (statement) => /(?:helper|native server)/iu.test(statement) && /infrastructure boundar/u.test(statement),
          ),
          `${path}: EXPRESS_SERVER_BOUNDARY must retain infrastructure ownership.`,
        );
      }
      for (const statement of clauses(markdown)
        .map((entry) => entry.replace(/`/gu, ''))
        .flatMap((entry) => entry.split(/,\s*(?:and|but|however)\s+|\s+(?:but|however)\s+|(?<=지만)\s*/iu))) {
        assert(
          !(
            native.test(statement) &&
            portable.test(statement) &&
            /(?:can|may|directly compatible|^\s*pass\b|할 수 있|호환됩니다|직접 전달하세요)/iu.test(statement) &&
            !negative.test(statement)
          ),
          `${path}: EXPRESS_NATIVE_COMPATIBILITY contradicts the portable middleware boundary.`,
        );
        assert(
          !(
            /nativeMiddleware/u.test(statement) &&
            /(?:after.*(?:Router|routing)|(?:Router|routing).*이후|reverse.*array order|역순)/iu.test(statement) &&
            !negative.test(statement)
          ),
          `${path}: EXPRESS_NATIVE_ORDER contradicts pre-router array ordering.`,
        );
        assert(
          !(
            /nativeMiddleware/u.test(statement) &&
            /(?:after bootstrap|post-bootstrap|bootstrap (?:이후|후))/iu.test(statement) &&
            !negative.test(statement)
          ),
          `${path}: EXPRESS_NATIVE_CONSTRUCTION contradicts construction-time registration.`,
        );
        if (/getServer\(\)/u.test(statement)) {
          assert(
            !/(?:(?:Express application|Express app)을 반환|returns? (?:an? )?Express app)/iu.test(statement),
            `${path}: EXPRESS_SERVER_BOUNDARY must return a Node server, not an Express application.`,
          );
        }
      }
    }
  }
}
