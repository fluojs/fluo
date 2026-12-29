import { posix } from 'node:path';

const ownerLinks = [
  ['docs/CONTEXT', './contracts/health-and-readiness', 2],
  ['docs/getting-started/migrate-from-nestjs', '../../packages/jwt/README', 2],
  ['docs/getting-started/migrate-from-nestjs', '../../packages/email/README', 1],
  [
    'packages/graphql/README',
    '../../docs/getting-started/migrate-from-nestjs',
    1,
    '#graphql-migration-boundaries',
    '#graphql-마이그레이션-경계',
  ],
  [
    'packages/microservices/README',
    '../../docs/reference/package-chooser',
    1,
    '#build-a-microservice-starter',
    '#마이크로서비스-스타터-만들기',
  ],
];

const quoteMarker = String.raw` {0,3}>[ \t]?`;
const labelCharacter = String.raw`(?:\\.|[^\\[\]\r\n])`;
const blockStart = `^(?<quote>(?:${quoteMarker})*)`;
const fenceOpening = / {0,3}(?<fence>`{3,}|~{3,})[^\r\n]*/u.source;
const referenceDefinition = String.raw` {0,3}\[(?<definition>${labelCharacter}+)\]:[ \t]*(?:\r?\n\k<quote>[ \t]*)?(?:<(?<definedAngled>[^<>\s]*)>|(?<definedDestination>[^<>\s]+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\)))?[ \t]*\r?$`;

function* markdownLinkTokens(markdown) {
  // Consume non-prose before recognizing either definitions or link uses.
  const token = new RegExp(
    [
      String.raw`${blockStart}(?:${fenceOpening}|(?: {4}|\t)[^\r\n]*|${referenceDefinition})`,
      /<!--[\s\S]*?(?:-->|(?![\s\S]))|<(?<code>pre|code)\b[^>]*>[\s\S]*?(?:<\/\k<code>\s*>|(?![\s\S]))|\\[\\[!`<]|(?<!`)(?<ticks>`+)(?!`)(?:[^\n]|\n(?![ \t]*\r?\n))*?(?<!`)\k<ticks>(?!`)/u
        .source,
      String.raw`(?<image>!?)\[(?<label>${labelCharacter}*)\](?:\([ \t]*(?:<(?<angled>[^<>\s]+)>|(?<destination>[^<>\s)]+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)|(?=\[(?<reference>${labelCharacter}*)\])|)`,
    ].join('|'),
    'dgmu',
  );
  for (let match = token.exec(markdown); match; match = token.exec(markdown)) {
    const {
      quote,
      fence,
      definition,
      definedAngled,
      definedDestination,
      image,
      label,
      reference,
      angled,
      destination,
    } = match.groups;
    if (fence) {
      const depth = quote.split('>').length - 1;
      const prefix = `(?:${quoteMarker}){${depth}}`;
      // An unclosed quoted fence ends with its container, not with the document.
      const close = new RegExp(
        String.raw`(?<=\n)(?:${prefix} {0,3}${fence[0]}{${fence.length},}[ \t]*\r?$${depth ? `|(?!${prefix})` : ''})`,
        'gmu',
      );
      close.lastIndex = token.lastIndex;
      token.lastIndex = close.test(markdown) ? close.lastIndex : markdown.length;
      yield { kind: 'literal', start: match.index, end: token.lastIndex, text: '\n' };
    } else if (definition !== undefined) {
      yield { kind: 'definition', label: definition, value: definedAngled ?? definedDestination };
    } else if (angled || destination) {
      if (image === '') {
        yield { kind: 'inline', value: angled ?? destination, useStart: match.index };
      }
    } else if (reference || label) {
      // Leave the second label in the stream until a definition proves it belongs to this use.
      const end = reference === undefined ? token.lastIndex : match.indices.groups.reference[1] + 1;
      yield { kind: 'reference', label: reference || label, image: image === '!', useStart: match.index, end };
    } else {
      // Inline code contributes visible heading text, never HTML anchors or Markdown syntax.
      const text = match.groups.ticks ? match[0].replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '') : '';
      yield { kind: 'literal', start: match.index, end: token.lastIndex, text };
    }
  }
}

export function markdownAnchors(markdown) {
  let prose = '';
  let offset = 0;
  for (const token of markdownLinkTokens(markdown)) {
    if (token.kind !== 'literal') continue;
    prose += markdown.slice(offset, token.start) + token.text;
    offset = token.end;
  }
  prose += markdown.slice(offset);
  const anchors = new Set();
  const headings = /^(?: {0,3}>[ \t]?)* {0,3}(?:#{1,6}[ \t]+(.+)|(\S.*)\r?\n {0,3}(?:=+|-+)[ \t]*)$/gmu;
  for (const [, atx, setext] of prose.matchAll(headings)) {
    const heading = atx?.replace(/[ \t]+#+[ \t]*$/u, '') ?? setext;
    const base = heading
      .trim()
      .replace(/<[^>]+>/gu, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
      .replaceAll(' ', '-');
    let id = base;
    for (let suffix = 1; anchors.has(id); suffix++) {
      id = `${base}-${suffix}`;
    }
    anchors.add(id);
  }
  // Hand-authored aliases do not participate in GitHub's duplicate heading numbering.
  for (const [, , alias] of prose.matchAll(/<a\b[^>]*?\s(?:id|name)\s*=\s*(["'])([^"']+)\1/giu)) {
    anchors.add(alias);
  }
  return anchors;
}

function referenceKey(label) {
  return label
    .trim()
    .replace(/[ \t\r\n]+/gu, ' ')
    .toLowerCase();
}

export function* activeLinks(markdown) {
  const definitions = new Map();
  const links = [];
  for (const token of markdownLinkTokens(markdown)) {
    if (token.kind === 'literal') continue;
    if (token.kind === 'definition') {
      const key = referenceKey(token.label);
      if (key && !definitions.has(key)) {
        definitions.set(key, token.value);
      }
    } else {
      links.push(token);
    }
  }
  let referenceEnd = 0;
  for (const link of links) {
    if (link.useStart < referenceEnd) {
      continue;
    }
    if (link.kind === 'inline') {
      yield link.value;
      continue;
    }
    const value = definitions.get(referenceKey(link.label));
    if (value !== undefined) {
      referenceEnd = link.end;
      if (!link.image) {
        yield value;
      }
    }
  }
}

export function verifyGuideLinks(readText) {
  verifyCheckpoints(readText);
  const cache = new Map();
  for (const [owner, target, expected, en = '', ko = ''] of ownerLinks) {
    for (const locale of ['', '.ko']) {
      const path = `${owner}${locale}.md`;
      if (!cache.has(path)) cache.set(path, [...activeLinks(readText(path))]);
      const links = cache.get(path);
      const required = `${target}${locale}.md${locale ? ko : en}`;
      const name = target.split('/').at(-1);
      const related = links.filter(
        (link) => link.startsWith(`${target}.`) || (name !== 'README' && link.toLowerCase().includes(`/${name}.`)),
      );
      for (const link of related) {
        if (link !== required) throw new Error(`${path}: unexpected destination ${link}`);
      }
      if (related.length !== expected) {
        throw new Error(`${path}: expected ${expected} active links to ${required}, found ${related.length}`);
      }
    }
  }
}

function verifyCheckpoints(readText) {
  const root = 'integration-apps/fluo-blog';
  const { scripts } = JSON.parse(readText(`${root}/package.json`));
  const steps = Object.entries(scripts)
    .filter(([name]) => /^build:\d{2}$/u.test(name))
    .sort()
    .map(([name, script]) => {
      const id = name.slice(-2);
      const mode = /^vite build --mode (\d{2}-[a-z0-9-]+)$/u.exec(script)?.[1];
      if (!mode?.startsWith(`${id}-`)) throw new Error(`Checkpoint identity mismatch: ${name}`);
      readText(`${root}/${mode}/src/main.ts`);
      return mode;
    });
  if (!steps.length) throw new Error('Missing checkpoint scripts');

  let reference;
  for (const path of ['integration-apps/fluo-blog/README.ko.md', 'integration-apps/fluo-blog/README.md']) {
    const markdown = readText(path);
    const blocks = [...markdown.matchAll(/^```(\w*)\n([\s\S]*?)^```[ \t]*$/gmu)];
    const outline = blocks.find(([, type]) => type === 'text')?.[2] ?? '';
    const order = [...outline.matchAll(/^(\d{2}-[a-z0-9-]+)\//gmu)].map(([, id]) => id);
    if (JSON.stringify(order) !== JSON.stringify(steps)) throw new Error(`${path}: incorrect checkpoint order`);
    const examples = blocks.filter(([, type]) => type !== 'text').map(([block]) => block);
    if (!examples.length || (reference && JSON.stringify(examples) !== JSON.stringify(reference))) {
      throw new Error(`${path}: inconsistent executable examples`);
    }
    reference = examples;
    for (const link of activeLinks(markdown)) {
      if (/^(?:https?:|#)/u.test(link)) continue;
      const href = decodeURIComponent(link.split(/[?#]/u)[0]);
      const target = posix.normalize(posix.join(root, href));
      if (href.startsWith('/') || target.startsWith('../')) throw new Error(`${path}: invalid local link ${link}`);
      readText(target);
    }
  }
}
