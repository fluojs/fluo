import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, expectTypeOf, it } from 'vitest';

import { enforceEmailLifecycleDocsContract } from '../../../tooling/governance/email-lifecycle-docs-contract.mjs';

import * as emailPublicApi from './index.js';
import type {
  EmailMessage,
  EmailModuleOptions,
  EmailNotificationDispatchRequest,
  EmailStatusAdapterInput,
  EmailTransport,
  EmailTransportFactory,
} from './index.js';
import * as emailQueuePublicApi from './queue-entry.js';
import * as emailNodePublicApi from './node.js';

describe('@fluojs/email public API surface', () => {
  it('keeps documented root-barrel exports stable', () => {
    expect(emailPublicApi).toHaveProperty('EmailModule');
    expect(emailPublicApi).toHaveProperty('EmailService');
    expect(emailPublicApi).toHaveProperty('EmailChannel');
    expect(emailPublicApi).toHaveProperty('EMAIL_CHANNEL');
    expect(emailPublicApi).toHaveProperty('createEmailPlatformStatusSnapshot');
    expect(emailPublicApi).toHaveProperty('EmailConfigurationError');
    expect(emailPublicApi).toHaveProperty('EmailLifecycleError');
    expect(emailPublicApi).toHaveProperty('EmailMessageValidationError');
  });

  it('keeps queue integration exports isolated behind the queue subpath', () => {
    expect(emailPublicApi).not.toHaveProperty('createEmailNotificationsQueueAdapter');
    expect(emailPublicApi).not.toHaveProperty('DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS');
    expect(emailQueuePublicApi).toHaveProperty('createEmailNotificationsQueueAdapter');
    expect(emailQueuePublicApi).toHaveProperty('DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS');
    expect(emailQueuePublicApi).toHaveProperty('EmailNotificationQueueJob');
    expect(emailQueuePublicApi).toHaveProperty('EmailNotificationsQueueWorker');
    expect(emailQueuePublicApi).not.toHaveProperty('EmailQueueWorkerOptions');
  });

  it('keeps Node transport construction on the owning class', () => {
    expect(emailNodePublicApi).toHaveProperty('NodemailerEmailTransport');
    expect(emailNodePublicApi.NodemailerEmailTransport).toHaveProperty('create');
    expect(emailNodePublicApi.NodemailerEmailTransport).toHaveProperty('createFactory');
    expect(emailNodePublicApi).not.toHaveProperty('createNodemailerEmailTransport');
    expect(emailNodePublicApi).not.toHaveProperty('createNodemailerEmailTransportFactory');
  });

  it('keeps concrete queue dependencies out of the root entrypoint implementation graph', () => {
    const rootEntrypointFiles = ['index.ts', 'module.ts', 'types.ts', 'service.ts', 'channel.ts', 'constants.ts'];

    for (const fileName of rootEntrypointFiles) {
      const source = readFileSync(resolve(import.meta.dirname, fileName), 'utf8');

      expect(source, fileName).not.toContain('@fluojs/queue');
      expect(source, fileName).not.toContain('./queue.js');
    }
  });

  it('keeps queue install requirements behind an optional peer dependency', () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };

    expect(packageJson.dependencies).not.toHaveProperty('@fluojs/queue');
    expect(packageJson.dependencies).not.toHaveProperty('nodemailer');
    expect(packageJson.peerDependencies).toMatchObject({
      '@fluojs/queue': 'workspace:^',
      nodemailer: '^10.0.9',
    });
    expect(packageJson.peerDependenciesMeta).toMatchObject({
      '@fluojs/queue': {
        optional: true,
      },
      nodemailer: {
        optional: true,
      },
    });
  });

  it('keeps the README module-first contract aligned with the documented root-barrel API', () => {
    expect(emailPublicApi).not.toHaveProperty('createEmailProviders');
    expect(() => enforceEmailLifecycleDocsContract()).not.toThrow();
  });

  it('keeps documented TypeScript-only contracts stable enough for downstream packages', () => {
    expectTypeOf<EmailMessage>().toHaveProperty('to');
    expectTypeOf<EmailMessage>().toHaveProperty('subject');
    expectTypeOf<EmailTransport>().toHaveProperty('send');
    expectTypeOf<EmailModuleOptions>().toHaveProperty('defaultFrom');
    expectTypeOf<EmailModuleOptions>().toHaveProperty('transport');
    expectTypeOf<EmailModuleOptions>().toHaveProperty('verifyOnModuleInit');
    expectTypeOf<EmailTransportFactory>().toHaveProperty('create');
    expectTypeOf<EmailTransportFactory>().toHaveProperty('kind');
    expectTypeOf<EmailNotificationDispatchRequest>().toHaveProperty('channel');
    expectTypeOf<EmailStatusAdapterInput>().toHaveProperty('channelName');
    expectTypeOf<EmailStatusAdapterInput>().toHaveProperty('lifecycleState');
    expectTypeOf<EmailStatusAdapterInput>().toHaveProperty('transportKind');
  });

  it('keeps internal normalized options token hidden from the root barrel', () => {
    expect(emailPublicApi).not.toHaveProperty('EMAIL_OPTIONS');
    expect(emailPublicApi).not.toHaveProperty('EMAIL');
    expect(emailPublicApi).not.toHaveProperty('NormalizedEmailModuleOptions');
    expect(emailPublicApi).not.toHaveProperty('EmailNotificationQueueJob');
    expect(emailPublicApi).not.toHaveProperty('EmailNotificationsQueueWorker');
    expect(emailPublicApi).not.toHaveProperty('NodemailerEmailTransport');
    expect(emailPublicApi).not.toHaveProperty('createNodemailerEmailTransport');
    expect(emailPublicApi).not.toHaveProperty('createNodemailerEmailTransportFactory');
  });
});
