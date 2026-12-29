import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { verifyGuideLinks } from './verify-guide-links.mjs';

const microservices = 'packages/microservices/README.md';
const chooser = '../../docs/reference/package-chooser.md#build-a-microservice-starter';

function read(path: string) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function checkEdit(path: string, edit: (markdown: string) => string) {
  return () => verifyGuideLinks((file) => (file === path ? edit(read(file)) : read(file)));
}

describe('framework guide links', () => {
  it('accepts the eight owners, including existing direct links and both chooser anchors', () => {
    expect(() => verifyGuideLinks(read)).not.toThrow();
  });

  it.each([
    chooser.replace('../../docs', 'https://example.invalid/docs'),
    chooser.replace('/reference/', '/Reference/'),
    chooser.replace('.md#', '.ko.md#'),
    chooser.replace(/#.*/u, ''),
    chooser.replace(/#.*/u, '#another-heading'),
    '../../docs/reference/package-chooser.md#unknown',
  ])('rejects an additional bad active destination even when all required links remain: %s', (destination) => {
    expect(checkEdit(microservices, (markdown) => `${markdown}\n[extra guide](${destination})\n`)).toThrow(
      `${microservices}: unexpected destination ${destination}`,
    );
  });

  it.each(['../previous/package-chooser.md#old', 'https://example.invalid/archive/package-chooser.md#old'])(
    'rejects a compatibility URL even when the canonical destination remains',
    (destination) => {
      expect(checkEdit(microservices, (markdown) => `${markdown}\n[compatibility](${destination})\n`)).toThrow(
        `${microservices}: unexpected destination ${destination}`,
      );
    },
  );

  it.each([
    '',
    '<!--\n[decoy](URL)\n-->',
    '````md\n```\n[decoy](URL)\n```\n````',
    '~~~md\n[decoy](URL)\n~~~',
    '    [decoy](URL)',
    '``example `[decoy](URL)` ``',
    '![decoy](URL)',
  ])('does not count a missing chooser or an inactive decoy: %s', (decoy) => {
    expect(
      checkEdit(
        microservices,
        (markdown) => `${markdown.replace(`(${chooser})`, '')}\n\n${decoy.replace('URL', chooser)}\n`,
      ),
    ).toThrow(`expected 1 active links to ${chooser}, found 0`);
  });

  it('requires each active JWT guide link when the same guide is used twice', () => {
    const jwt = '../../packages/jwt/README.ko.md';
    expect(
      checkEdit('docs/getting-started/migrate-from-nestjs.ko.md', (markdown) => markdown.replace(`(${jwt})`, '')),
    ).toThrow(`expected 2 active links to ${jwt}, found 1`);
  });

  it.each(['[guide][GUIDE   chooser]', '[GUIDE chooser][]', '[GUIDE chooser]', '[guide][guide chooser](suffix)'])(
    'counts the canonical reference at its prose use, not at its definition: %s',
    (reference) => {
      expect(
        checkEdit(
          microservices,
          (markdown) =>
            `${markdown.replace(`(${chooser})`, '')}\n\n> ${reference}\n\n[guide chooser]: <${chooser}> "Chooser"\n`,
        ),
      ).not.toThrow();
    },
  );

  it('checks an active reference destination even when the required chooser remains', () => {
    const wrongLocale = chooser.replace('.md#', '.ko.md#');
    expect(
      checkEdit(microservices, (markdown) => `${markdown}\n\n[extra chooser][chooser]\n\n[chooser]: ${wrongLocale}\n`),
    ).toThrow(`${microservices}: unexpected destination ${wrongLocale}`);
  });

  it('counts two uses of one definition as two links', () => {
    expect(
      checkEdit(
        microservices,
        (markdown) =>
          `${markdown.replace(`(${chooser})`, '')}\n\n[first][chooser] and [second][chooser]\n\n[chooser]: ${chooser}\n`,
      ),
    ).toThrow(`expected 1 active links to ${chooser}, found 2`);
  });

  it('ignores unused definitions and definitions or uses inside quoted fenced code', () => {
    const compatibility = '../archive/package-chooser.md';
    expect(
      checkEdit(microservices, (markdown) =>
        [
          markdown,
          '[inactive definition]',
          '',
          '> > ```md',
          `> > [inactive definition]: ${compatibility}`,
          '> > [unused]',
          `> > [decoy](${compatibility})`,
          '> > ```',
          '',
          '![unused] and ![image][unused]',
          '',
          `[unused]: ${compatibility}`,
        ].join('\n'),
      ),
    ).not.toThrow();
  });

  it('checks quoted prose after an unclosed nested quote fence ends with its container', () => {
    const compatibility = '../archive/package-chooser.md';
    expect(
      checkEdit(microservices, (markdown) =>
        [markdown, '> > ~~~md', '> > [decoy](../old/package-chooser.md)', `> [active guide](${compatibility})`].join(
          '\r\n',
        ),
      ),
    ).toThrow(`${microservices}: unexpected destination ${compatibility}`);
  });
});
