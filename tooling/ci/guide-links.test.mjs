import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { verifyGuideLinks } from '../docs/verify-guide-links.mjs';

test('active guide links: a chooser inside a quoted code fence cannot replace an active link', () => {
  const owner = 'packages/microservices/README.md';
  const chooser = '../../docs/reference/package-chooser.md#build-a-microservice-starter';
  const read = (path) => {
    const content = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    if (path !== owner) return content;
    return `${content.replace(`(${chooser})`, '')}\n\n> ~~~md\n> [Chooser](${chooser})\n> ~~~\n`;
  };

  assert.throws(() => verifyGuideLinks(read), /expected 1 active links to .*#build-a-microservice-starter, found 0/u);
});

test('active guide links: a reference link cannot reintroduce a compatibility URL', () => {
  const owner = 'packages/graphql/README.md';
  const compatibility = '../archive/migrate-from-nestjs.md';
  const read = (path) => {
    const content = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
    if (path !== owner) return content;
    return `${content}\n\n[Chapter][guide]\n\n[guide]: ${compatibility}\n`;
  };

  assert.throws(() => verifyGuideLinks(read), /unexpected destination .*migrate-from-nestjs/u);
});
