import ts from 'typescript';
import { readGovernanceText } from './package-documentation.mjs';

const emailLifecycleRequirements = [
  [
    'packages/email/src/service.ts',
    [
      "this.lifecycleState === 'stopping'",
      "this.lifecycleState === 'stopped'",
      "this.lifecycleState === 'failed'",
      'this.options.verifyOnModuleInit',
      "this.lifecycleState === 'created' || this.lifecycleState === 'starting'",
    ],
  ],
];

function fail(path, code) {
  throw new Error(`${code}: ${path}`);
}

function paragraphs(markdown) {
  return markdown
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/^```[\s\S]*?^```\s*$/gmu, '')
    .split(/\n\s*\n|\n(?=- )/u)
    .map((text) =>
      text
        .replace(/`|\*\*|__/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    );
}

function requireProposition({ path, prose, code, patterns }) {
  if (!prose.some((paragraph) => patterns.every((pattern) => pattern.test(paragraph)))) {
    fail(path, code);
  }
}

function enforceEmailProse(readText) {
  for (const suffix of ['.md', '.ko.md']) {
    const ko = suffix === '.ko.md';
    for (const base of ['packages/email/README', 'docs/reference/package-surface', 'docs/CONTEXT']) {
      const path = `${base}${suffix}`;
      const markdown = readText(path);
      if (/\bcreateEmailProviders\b/u.test(markdown)) {
        fail(path, 'EMAIL_OBSOLETE');
      }
      const packageReadme = base === 'packages/email/README';
      const prose = paragraphs(markdown).filter(
        (paragraph) => packageReadme || /^(?:- @fluojs\/email:|Email discoverability)/u.test(paragraph),
      );
      if (packageReadme) {
        const moduleFirst = ko
          ? /module-first(?:입니다|이다)/iu
          : /(?:is|remains)\s+(?:intentionally\s+)?module-first/iu;
        const registration = ko
          ? /이메일 (?:delivery )?등록은 EmailModule\.forRoot\(\.\.\.\) 또는 EmailModule\.forRootAsync\(\.\.\.\)를 통해 수행해야 합니다/u
          : /(?:^|[.!?]\s+)(?:Register email delivery through|Configure email delivery using) EmailModule\.forRoot\(\.\.\.\) or EmailModule\.forRootAsync\(\.\.\.\)/iu;
        requireProposition({ path, prose, code: 'EMAIL_REGISTRATION', patterns: [moduleFirst, registration] });
        requireProposition({
          path,
          prose,
          code: 'EMAIL_TERMINAL',
          patterns: ko
            ? [/shutdown.*시작.*(?:뒤|후)/u, /EmailLifecycleError.*(?:실패|거부)(?:합|한)/u]
            : [
                /(?:once|when|after).*shutdown (?:starts|begins)/iu,
                /(?<!not )(?<!never )\b(?:fail|reject)s? with EmailLifecycleError/iu,
              ],
        });
        requireProposition({
          path,
          prose,
          code: 'EMAIL_STARTUP',
          patterns: ko
            ? [/verifyOnModuleInit:\s*true/u, /경우/u, /검증.*성공.*끝날 때까지/u, /handoff.*진행되지/u]
            : [
                /verifyOnModuleInit:\s*true/u,
                /when/iu,
                /delivery (?:waits|is gated|remains blocked)/iu,
                /verification.*success|successful.*verification/iu,
              ],
        });
      } else {
        requireProposition({
          path,
          prose,
          code: 'EMAIL_TERMINAL',
          patterns: [/stopping/u, /stopped/u, /failed/u, /EmailLifecycleError/u, ko ? /항상/u : /unconditional/iu],
        });
        requireProposition({
          path,
          prose,
          code: 'EMAIL_STARTUP',
          patterns: [
            /opt-in/iu,
            /verifyOnModuleInit/u,
            /created/u,
            /starting/u,
            ko ? /성공.*bootstrap.*검증|bootstrap.*검증.*성공/u : /successful bootstrap verification/iu,
            ko
              ? /옵션이 없으면.*전달.*진행될 수 있/u
              : /(?:without that option.*delivery|delivery without that option).*(?:may )?proceed/iu,
          ],
        });
      }
      const statements = prose.flatMap((paragraph) => paragraph.split(/(?<=[.!?;])\s+/u));
      const deniesRegistration = ko
        ? /module-first(?:가|이)?\s*(?:아니|아닙|아님)|EmailModule\.forRoot.*(?:안 됩|금지|하지 마|않아야)/iu
        : /\b(?:not|never|no longer)\s+module-first|(?:do not|never|must not|cannot|don't)\s+(?:register|configure|use).*EmailModule\.forRoot/iu;
      const deniesRejection = ko
        ? /EmailLifecycleError.*(?:실패|거부)하지 않/u
        : /(?:not|never|no longer)\s+(?:fail|reject).*EmailLifecycleError/iu;
      const deniesDelivery = ko
        ? /옵션이 없으면.*전달.*(?:진행되지 않|진행할 수 없)/u
        : /without that option.*delivery.*(?:cannot|must not|does not|never).*proceed/iu;
      if (statements.some((statement) => deniesRegistration.test(statement))) fail(path, 'EMAIL_REGISTRATION');
      if (statements.some((statement) => deniesRejection.test(statement))) fail(path, 'EMAIL_TERMINAL');
      if (statements.some((statement) => deniesDelivery.test(statement))) fail(path, 'EMAIL_STARTUP');
      if (
        statements.some(
          (statement) =>
            /(?:always|unconditionally|항상|무조건).*(?:created|starting).*(?:reject|거부)/iu.test(statement) ||
            /(?:delivery|전달).*(?:regardless of|없이도|무관하게).*verifyOnModuleInit.*(?:wait|차단)/iu.test(
              statement,
            ) ||
            /(?:shutdown|stopping).*(?:only if|경우에만).*verifyOnModuleInit/iu.test(statement),
        )
      ) {
        fail(path, 'EMAIL_LIFECYCLE_CONTRADICTION');
      }
    }
  }
}

function enforceSlackStatusRecipe(path, markdown) {
  if (/\bcreateSlackPlatformStatusSnapshot\s*\(\s*slackService\s*\)|\bslackStatus\s*\.\s*isReady\b/u.test(markdown)) {
    fail(path, 'SLACK_STATUS_RECIPE');
  }
  const code = markdown.replace(/<!--[\s\S]*?-->/gu, '');
  const sources = [...code.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```\s*$/gmu)].map((match) =>
    ts.createSourceFile(path, match[1], ts.ScriptTarget.Latest, true),
  );
  const declarations = [];
  const conditions = [];
  for (const source of sources) {
    if (source.parseDiagnostics.length > 0) {
      fail(path, 'SLACK_STATUS_RECIPE');
    }
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'createSlackPlatformStatusSnapshot' &&
        node.arguments.some((argument) => ts.isIdentifier(argument) && argument.text === 'slackService')
      ) {
        fail(path, 'SLACK_STATUS_RECIPE');
      }
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'isReady') {
        fail(path, 'SLACK_STATUS_RECIPE');
      }
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        ts.isCallExpression(node.initializer) &&
        ts.isPropertyAccessExpression(node.initializer.expression) &&
        ts.isIdentifier(node.initializer.expression.expression) &&
        node.initializer.expression.expression.text === 'slackService' &&
        node.initializer.expression.name.text === 'createPlatformStatusSnapshot' &&
        node.initializer.arguments.length === 0
      ) {
        declarations.push(node.name.text);
      }
      if (
        ts.isIfStatement(node) &&
        ts.isBinaryExpression(node.expression) &&
        node.expression.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
        ts.isStringLiteral(node.expression.right) &&
        node.expression.right.text === 'ready'
      ) {
        const access = node.expression.left;
        if (
          ts.isPropertyAccessExpression(access) &&
          access.name.text === 'status' &&
          ts.isPropertyAccessExpression(access.expression) &&
          access.expression.name.text === 'readiness' &&
          ts.isIdentifier(access.expression.expression)
        ) {
          conditions.push(access.expression.expression.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  if (declarations.length !== 1 || !conditions.includes(declarations[0])) {
    fail(path, 'SLACK_STATUS_RECIPE');
  }
}

export function enforceSlackDocsContract(readText = readGovernanceText) {
  for (const suffix of ['.md', '.ko.md']) {
    const path = `packages/slack/README${suffix}`;
    const markdown = readText(path);
    if (/\bcreateSlackProviders\b|\bSLACK\b/u.test(markdown)) {
      fail(path, 'SLACK_OBSOLETE');
    }
    const prose = paragraphs(markdown);
    const ko = suffix === '.ko.md';
    const requirements = [
      ['SLACK_REGISTRATION', [/SlackModule\.forRoot\(/u, /SlackModule\.forRootAsync\(/u]],
      ['SLACK_COMPOSITION', [/singleton/iu, /SlackTransport/u, ko ? /자체.*조합/u : /compose their own/iu]],
      ['SLACK_READY_ONLY', [/ready/u, ko ? /때만.*허용/u : /delivery require.*lifecycle/iu]],
      [
        'SLACK_VERIFICATION',
        [/verifyOnModuleInit/u, /optional.*verify\(\)/iu, ko ? /노출할 때에만/u : /enabled.*and.*exposes/iu],
      ],
      ['SLACK_OPTIONAL_VERIFY', [ko ? /verify.*구현하지.*유효.*건너/u : /do not implement.*verify.*valid.*skip/iu]],
      [
        'SLACK_SHUTDOWN_ORDER',
        [
          /shutdown/iu,
          /bootstrap/iu,
          /verify\(\)/u,
          /drain/iu,
          ko ? /기다린 뒤.*drain.*소유한.*닫/u : /waits? for.*initialization.*settle.*drains?.*then closes.*owned/iu,
        ],
      ],
      [
        'SLACK_CLEANUP',
        [/bootstrap/iu, /shutdown/iu, ko ? /직렬화/u : /serialized/iu, ko ? /최대 한 번/u : /at most once/iu],
      ],
    ];
    for (const [code, patterns] of requirements) {
      requireProposition({ path, prose, code, patterns });
    }
    if (
      prose.some(
        (paragraph) =>
          /(?:delivery|전달).*(?:created|starting).*(?:may proceed|허용|진행될 수)/iu.test(paragraph) ||
          /verifyOnModuleInit.*(?:all transports must|모든 transport.*필수)/iu.test(paragraph),
      )
    ) {
      fail(path, 'SLACK_LIFECYCLE_CONTRADICTION');
    }
    enforceSlackStatusRecipe(`docs/guides/chat-delivery${suffix}`, readText(`docs/guides/chat-delivery${suffix}`));
  }
}

export function enforceEmailLifecycleDocsContract(readText = readGovernanceText) {
  for (const [relativePath, requiredMarkers] of emailLifecycleRequirements) {
    const content = readText(relativePath);
    const missingMarkers = requiredMarkers.filter((marker) => !content.includes(marker));
    if (missingMarkers.length > 0) {
      throw new Error(
        `Email lifecycle documentation contract check failed: ${relativePath} is missing ${missingMarkers.join(', ')}.`,
      );
    }
  }
  enforceEmailProse(readText);
  enforceSlackDocsContract(readText);
}
