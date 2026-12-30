import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import domain from '../../.agents/skills/search-issue/references/domain.json' with { type: 'json' };

const intakeScript = resolve(process.cwd(), '.agents/skills/search-issue/scripts/intake.mjs');

const runIntake = (...arguments_: readonly string[]): string =>
  execFileSync(process.execPath, [intakeScript, ...arguments_], {
    encoding: 'utf8',
  }).trim();

const runJson = (...arguments_: readonly string[]): unknown => JSON.parse(runIntake(...arguments_));

describe('$search-issue target intake', () => {
  it('offers all, group, and package target modes', () => {
    expect(runJson('modes')).toEqual([
      {
        id: 'all',
        label: '전체 패키지',
        description: '모든 public @fluojs/* 패키지를 감사합니다.',
      },
      {
        id: 'group',
        label: '특정 패키지군',
        description: '하나 이상의 패키지군을 선택합니다.',
      },
      {
        id: 'package',
        label: '특정 패키지',
        description: '하나 이상의 개별 패키지를 선택합니다.',
      },
    ]);
  });

  it.each([
    ['all', [], ['core', 'config', 'di', 'i18n', 'runtime']],
    ['group', ['foundation'], ['core', 'config', 'di', 'i18n', 'runtime']],
    ['package', ['runtime', 'http'], ['runtime', 'http']],
  ])('resolves the %s target mode', (mode, selections, expected) => {
    const scope = runJson('resolve', mode, ...selections);

    expect(scope).toMatchObject({
      mode,
      packages: expect.arrayContaining(expected),
    });
  });

  it.each(['legacy', 'group', 'package'] as const)(
    'renders the complete %s catalog with only its intended selection numbers',
    (mode) => {
      const catalogGroups = Object.entries(domain.groups);
      const labels: Readonly<Record<string, string>> = domain.intake.group_labels;
      const descriptions: Readonly<Record<string, string>> = domain.intake.group_descriptions;
      const catalog = runIntake('packages', ...(mode === 'legacy' ? [] : [mode]));

      const [header, separator, ...lines] = catalog.split('\n');
      expect(header.split('|')).toHaveLength(5);
      expect(separator).toBe('| --- | --- | --- |');
      const rows = lines.map((line) => {
        const cells = line.split('|').map((cell) => cell.trim());
        expect(cells).toHaveLength(5);
        const [, slug, groupLabel, details] = cells;
        const [, groupPrefix, label] = groupLabel.match(/^(\d+\. |\[\d+\] )?(.+)$/) ?? [];
        const boundary = details.lastIndexOf('; ');
        const description = details.slice(0, boundary);
        const members = details
          .slice(boundary + 2)
          .split(', ')
          .map((member) => {
            const [, prefix, name] = member.match(/^(\d+\. |\(\d+\) )?@fluojs\/([\w.-]+) \(\2\)$/) ?? [];
            return { prefix, name };
          });
        return { slug, groupPrefix, label, description, members };
      });

      expect(rows).toEqual(
        catalogGroups.map(([slug, members], index) => {
          const number = index + 1;
          return {
            slug,
            groupPrefix: mode === 'group' ? `[${number}] ` : mode === 'legacy' ? `${number}. ` : undefined,
            label: labels[slug],
            description: descriptions[slug],
            members: members.map((name) => {
              const number = domain.packages.indexOf(name) + 1;
              return {
                name,
                prefix: mode === 'package' ? `(${number}) ` : mode === 'legacy' ? `${number}. ` : undefined,
              };
            }),
          };
        }),
      );

      if (mode === 'group') {
        const numbers = rows.map(({ groupPrefix }) => groupPrefix?.match(/\d+/)?.[0] ?? '');
        expect(runJson('resolve', mode, ...numbers)).toEqual({
          mode,
          groups: catalogGroups.map(([slug]) => slug),
          packages: catalogGroups.flatMap(([, members]) => members),
        });
      }
      if (mode === 'package') {
        const numbers = rows.flatMap(({ members }) => members.map(({ prefix }) => prefix?.match(/\d+/)?.[0] ?? ''));
        expect(runJson('resolve', mode, ...numbers)).toEqual({
          mode,
          packages: catalogGroups.flatMap(([, members]) => members),
        });
      }
    },
  );

  it.each([
    { args: ['all'], error: 'unknown_package_catalog_mode', token: 'all' },
    { args: ['group', 'package'], error: 'unexpected_argument', token: 'package' },
  ])('rejects invalid package catalog arguments: $args', ({ args, error, token }) => {
    const result = spawnSync(process.execPath, [intakeScript, 'packages', ...args], {
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({ error, token });
  });

  it('keeps the canonical package catalog aligned with the workspace', () => {
    expect(runJson('verify-workspace', process.cwd())).toMatchObject({
      packages: expect.arrayContaining(['platform-nextjs']),
    });
  });

  it('resolves platform-nextjs as a public package target', () => {
    expect(runJson('resolve', 'package', 'platform-nextjs')).toEqual({
      mode: 'package',
      packages: ['platform-nextjs'],
    });
  });

  it('includes platform-nextjs in the http-runtime group', () => {
    expect(runJson('resolve', 'group', 'http-runtime')).toMatchObject({
      mode: 'group',
      groups: ['http-runtime'],
      packages: expect.arrayContaining(['platform-nextjs']),
    });
  });
});

describe('$search-issue purpose intake', () => {
  it('renders all selectable purposes with their numbers, names, and ordered reviewer routes', () => {
    const labels: Readonly<Record<string, string>> = domain.intake.purpose_labels;
    const expected = Object.entries(domain.purposes).map(([slug, reviewers], index) => ({
      slug,
      number: String(index + 1),
      label: labels[slug],
      reviewers,
    }));

    const catalog = runIntake('purposes');

    const rows = catalog
      .split('\n')
      .slice(2)
      .map((line) => {
        const cells = line.split('|').map((cell) => cell.trim());
        expect(cells).toHaveLength(5);
        const [, slug, details, route] = cells;
        const [, number, label] = details.match(/^(\d+)\. (.+?) — \S/u) ?? [];
        return { slug, number, label, reviewers: route.split(', ') };
      });
    expect(rows).toEqual(expected);
  });
});
