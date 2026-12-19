import { describe, expect, expectTypeOf, it } from 'vitest';

import { enforceSlackDocsContract } from '../../../tooling/governance/email-lifecycle-docs-contract.mjs';

import type {
  SlackFetchLike,
  SlackMessage,
  SlackModuleOptions,
  SlackNotificationDispatchRequest,
  SlackStatusAdapterInput,
  SlackTemplateRenderer,
  SlackTransport,
  SlackTransportFactory,
  SlackWebhookTransportOptions,
} from './index.js';
import * as slackPublicApi from './index.js';

describe('@fluojs/slack public API surface', () => {
  it('keeps documented root-barrel exports stable', () => {
    expect(slackPublicApi).toHaveProperty('SlackModule');
    expect(slackPublicApi).toHaveProperty('createSlackWebhookTransport');
    expect(slackPublicApi).toHaveProperty('SlackService');
    expect(slackPublicApi).toHaveProperty('SlackChannel');
    expect(slackPublicApi).toHaveProperty('SLACK_CHANNEL');
    expect(slackPublicApi).toHaveProperty('createSlackPlatformStatusSnapshot');
    expect(slackPublicApi).toHaveProperty('SlackConfigurationError');
    expect(slackPublicApi).toHaveProperty('SlackLifecycleError');
    expect(slackPublicApi).toHaveProperty('SlackMessageValidationError');
    expect(slackPublicApi).toHaveProperty('SlackTransportError');
  });

  it('keeps README registration and tutorial lifecycle examples on the shared governance contract', () => {
    expect(() => enforceSlackDocsContract()).not.toThrow();
  });

  it('keeps documented TypeScript-only contracts stable enough for downstream packages', () => {
    expectTypeOf<SlackMessage>().toHaveProperty('text');
    expectTypeOf<SlackMessage>().toHaveProperty('blocks');
    expectTypeOf<SlackTransport>().toHaveProperty('send');
    expectTypeOf<SlackModuleOptions>().toHaveProperty('defaultChannel');
    expectTypeOf<SlackModuleOptions>().toHaveProperty('transport');
    expectTypeOf<SlackTransportFactory>().toHaveProperty('create');
    expectTypeOf<SlackNotificationDispatchRequest>().toHaveProperty('channel');
    expectTypeOf<SlackWebhookTransportOptions>().toHaveProperty('webhookUrl');
    expectTypeOf<SlackFetchLike>().toBeFunction();
    expectTypeOf<SlackTemplateRenderer>().toHaveProperty('render');
    expectTypeOf<SlackStatusAdapterInput>().toHaveProperty('channelName');
    expectTypeOf<SlackStatusAdapterInput>().toHaveProperty('transportKind');
  });

  it('keeps internal normalized options token hidden from the root barrel', () => {
    expect(slackPublicApi).not.toHaveProperty('SLACK_OPTIONS');
    expect(slackPublicApi).not.toHaveProperty('SLACK');
    expect(slackPublicApi).not.toHaveProperty('createSlackProviders');
    expect(slackPublicApi).not.toHaveProperty('NormalizedSlackModuleOptions');
  });

  it('keeps named-client migration helpers outside the singleton root barrel', () => {
    expect(slackPublicApi.SlackModule).not.toHaveProperty('forFeature');
    expect(slackPublicApi).not.toHaveProperty('createSlackClientToken');
    expect(slackPublicApi).not.toHaveProperty('getSlackClientToken');
    expect(slackPublicApi).not.toHaveProperty('SLACK_CLIENTS');
    expect(slackPublicApi).not.toHaveProperty('SlackClientRegistry');
  });
});
