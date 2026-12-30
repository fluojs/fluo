import { describe, expect, it } from 'vitest';

import { Module } from '@fluojs/core';
import { defineFrameworkServiceIdentity, getModuleMetadata } from '@fluojs/core/internal';
import { Controller, Get, UnauthorizedException, createDispatcher, createHandlerMapping } from '@fluojs/http';
import type { Provider } from '@fluojs/di';
import type { FrameworkRequest, FrameworkResponse, GuardContext } from '@fluojs/http';
import { Container } from '@fluojs/di';
import { DefaultJwtVerifier } from '@fluojs/jwt';
import { FluoFactory } from '@fluojs/runtime';

import { RequireScopes, UseAuth, UseOptionalAuth } from './decorators.js';
import { AuthenticationExpiredError, AuthenticationFailedError, AuthenticationRequiredError } from './errors.js';
import { AuthGuard } from './guard.js';
import { PassportModule } from './module.js';
import { createPassportJsStrategyBridge } from './adapters/passport-js.js';
import { REFRESH_TOKEN_SERVICE, RefreshTokenStrategy, type RefreshTokenServicePort } from './refresh/refresh-token.js';
import type { AuthGuardContract, AuthStrategy, AuthStrategyResult } from './types.js';

function createPassportModuleProviders(
  options: Parameters<typeof PassportModule.forRoot>[0],
  strategies: Parameters<typeof PassportModule.forRoot>[1],
): Provider[] {
  const metadata = getModuleMetadata(PassportModule.forRoot(options, strategies)) as {
    providers?: Provider[];
  };

  if (!Array.isArray(metadata.providers)) {
    throw new Error('Expected PassportModule.forRoot(...) to expose runtime providers.');
  }

  return metadata.providers;
}

function createRequest(path: string, headers: FrameworkRequest['headers'] = {}): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers,
    method: 'GET',
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  };
}

function createResponse(): FrameworkResponse & { body?: unknown } {
  return {
    committed: false,
    headers: {},
    redirect(status: number, location: string) {
      this.setStatus(status);
      this.setHeader('Location', location);
      this.committed = true;
    },
    send(body: unknown) {
      this.body = body;
      this.committed = true;
    },
    setHeader(name: string, value: string | string[]) {
      this.headers[name] = value;
    },
    setStatus(code: number) {
      this.statusCode = code;
      this.statusSet = true;
    },
    statusCode: undefined,
    statusSet: false,
  };
}

describe('AuthGuard', () => {
  it('can run a non-jwt strategy through the generic passport core', async () => {
    class MockStrategy implements AuthStrategy {
      async authenticate() {
        return {
          claims: { source: 'mock' },
          scopes: ['mock:read'],
          subject: 'mock-user',
        };
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      @RequireScopes('mock:read')
      getProfile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    const root = new Container().register(
      ProtectedController,
      MockStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: MockStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-auth-401' }), response);

    expect(response.body).toEqual({ subject: 'mock-user' });
  });

  it('resolves strategies whose names shadow Object.prototype keys', async () => {
    class ToStringStrategy implements AuthStrategy {
      async authenticate() {
        return {
          claims: { source: 'prototype-safe' },
          subject: 'prototype-safe-user',
        };
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('toString')
      getProfile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    const root = new Container().register(
      ProtectedController,
      ToStringStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'toString' }, [
        { name: 'toString', token: ToStringStrategy },
      ]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile'), response);

    expect(response.body).toEqual({ subject: 'prototype-safe-user' });
  });

  it('maps authentication-required failures to a canonical 401 response', async () => {
    class MissingCredentialsStrategy implements AuthStrategy {
      async authenticate(_context: GuardContext): Promise<never> {
        throw new AuthenticationRequiredError();
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      MissingCredentialsStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [
        { name: 'mock', token: MissingCredentialsStrategy },
      ]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-auth-401' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-auth-401',
        status: 401,
      },
    });
  });

  it('rejects a missing cookie principal on protected routes even when the cookie strategy is optional', async () => {
    class MissingCookieStrategy implements AuthStrategy {
      async authenticate() {
        return { authenticated: false } as const;
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      MissingCookieStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: MissingCookieStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-auth-cookie-protected' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-auth-cookie-protected',
        status: 401,
      },
    });
  });

  it('allows a missing cookie principal on routes that explicitly opt into optional auth', async () => {
    class MissingCookieStrategy implements AuthStrategy {
      async authenticate() {
        return { authenticated: false } as const;
      }
    }

    @Controller('/session')
    class OptionalController {
      @Get('/')
      @UseOptionalAuth('mock')
      getSession(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject ?? null };
      }
    }

    const root = new Container().register(
      OptionalController,
      MissingCookieStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: MissingCookieStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: OptionalController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/session'), response);

    expect(response.body).toEqual({ subject: null });
  });

  it('rejects missing cookie auth when a protected method overrides class-level optional auth', async () => {
    class MissingCookieStrategy implements AuthStrategy {
      async authenticate() {
        return { authenticated: false } as const;
      }
    }

    @Controller('/session')
    @UseOptionalAuth('mock')
    class MixedAuthController {
      @Get('/me')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      MixedAuthController,
      MissingCookieStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: MissingCookieStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: MixedAuthController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/session/me', { 'x-request-id': 'req-auth-cookie-method-override' }),
      response,
    );

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-auth-cookie-method-override',
        status: 401,
      },
    });
  });

  it('still rejects optional auth routes when scopes are required but no principal is available', async () => {
    class MissingCookieStrategy implements AuthStrategy {
      async authenticate() {
        return { authenticated: false } as const;
      }
    }

    @Controller('/session')
    class OptionalScopedController {
      @Get('/')
      @UseOptionalAuth('mock')
      @RequireScopes('profile:read')
      getSession() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      OptionalScopedController,
      MissingCookieStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: MissingCookieStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: OptionalScopedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/session', { 'x-request-id': 'req-auth-cookie-optional-scoped' }),
      response,
    );

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-auth-cookie-optional-scoped',
        status: 401,
      },
    });
  });

  it('maps scope failures to a canonical 403 response', async () => {
    class ReadOnlyStrategy implements AuthStrategy {
      async authenticate() {
        return {
          claims: { scopes: ['profile:read'] },
          scopes: ['profile:read'],
          subject: 'mock-user',
        };
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      @RequireScopes('profile:write')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      ReadOnlyStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: ReadOnlyStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-auth-403' }), response);

    expect(response.statusCode).toBe(403);
    expect(response.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        details: undefined,
        message: 'Access denied.',
        meta: undefined,
        requestId: 'req-auth-403',
        status: 403,
      },
    });
  });

  it('adapts a Passport.js-style strategy success callback to principal population', async () => {
    class PassportLikeGoogleStrategy {
      success?: (user: unknown, info?: unknown) => void;

      authenticate() {
        this.success?.({
          email: 'google@example.com',
          id: 'google-user-1',
          scopes: ['profile:read'],
        });
      }
    }

    const googleBridge = createPassportJsStrategyBridge('google', PassportLikeGoogleStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google')
      getProfile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeGoogleStrategy,
      ...googleBridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google' }, [googleBridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile'), response);

    expect(response.body).toEqual({ subject: 'google-user-1' });
  });

  it('normalizes Passport.js scope claims using jwt-compatible scope semantics', async () => {
    class PassportLikeGoogleStrategy {
      success?: (user: unknown, info?: unknown) => void;

      authenticate() {
        this.success?.({
          email: 'google@example.com',
          id: 'google-user-1',
          scope: 'profile:read   profile:write',
        });
      }
    }

    const googleBridge = createPassportJsStrategyBridge('google', PassportLikeGoogleStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google')
      getProfile(_input: unknown, ctx: { principal?: { scopes?: string[]; subject: string } }) {
        return {
          scopes: ctx.principal?.scopes,
          subject: ctx.principal?.subject,
        };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeGoogleStrategy,
      ...googleBridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google' }, [googleBridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile'), response);

    expect(response.body).toEqual({
      scopes: ['profile:read', 'profile:write'],
      subject: 'google-user-1',
    });
  });

  it('maps invalid Passport.js mapped principals to the canonical 401 path', async () => {
    class PassportLikeInvalidPrincipalStrategy {
      success?: (user: unknown, info?: unknown) => void;

      authenticate() {
        this.success?.({ id: 'google-user-1' });
      }
    }

    const bridge = createPassportJsStrategyBridge('google-invalid-principal', PassportLikeInvalidPrincipalStrategy, {
      mapPrincipal: () => ({ claims: {}, subject: '' }),
    });

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-invalid-principal')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeInvalidPrincipalStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-invalid-principal' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-invalid-principal' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-invalid-principal',
        status: 401,
      },
    });
  });

  it('maps Passport.js fail callbacks to the canonical 401 path', async () => {
    class PassportLikeFailStrategy {
      fail?: (challenge?: unknown, status?: number) => void;

      authenticate() {
        this.fail?.({ message: 'Google profile is required.' }, 401);
      }
    }

    const bridge = createPassportJsStrategyBridge('google-fail', PassportLikeFailStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-fail')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeFailStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-fail' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-passport-fail' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-passport-fail',
        status: 401,
      },
    });
  });

  it('maps Passport.js pass callbacks to the canonical 401 path', async () => {
    class PassportLikePassStrategy {
      pass?: () => void;

      authenticate() {
        this.pass?.();
      }
    }

    const bridge = createPassportJsStrategyBridge('google-pass', PassportLikePassStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-pass')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikePassStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-pass' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-passport-pass' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-passport-pass',
        status: 401,
      },
    });
  });

  it('rethrows Passport.js error callbacks without converting infrastructure failures to auth failures', async () => {
    const originalError = new Error('oauth provider unavailable');

    class PassportLikeErrorStrategy {
      error?: (error: unknown) => void;

      authenticate() {
        this.error?.(originalError);
      }
    }

    const bridge = createPassportJsStrategyBridge('google-error', PassportLikeErrorStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-error')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeErrorStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-error' }, [bridge.strategy]),
    );
    const guardContext = {
      handler: {
        controllerToken: ProtectedController,
        methodName: 'getProfile',
      },
      requestContext: {
        container: root,
        principal: undefined,
        request: createRequest('/oauth/profile'),
        requestId: 'req-passport-error-direct',
        response: createResponse(),
      },
    } as unknown as GuardContext;

    const guard = await root.resolve(AuthGuard);

    await expect(guard.canActivate(guardContext)).rejects.toBe(originalError);
  });

  it('settles Passport.js promise rejections as authentication failures', async () => {
    class PassportLikeAsyncFailureStrategy {
      async authenticate(): Promise<void> {
        throw new AuthenticationRequiredError('Async passport failure.');
      }
    }

    const bridge = createPassportJsStrategyBridge('google-async-failure', PassportLikeAsyncFailureStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-async-failure')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeAsyncFailureStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-async-failure' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-async-failure' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-async-failure',
        status: 401,
      },
    });
  });

  it('rejects Passport.js promise completion that never settles a strategy action', async () => {
    class PassportLikeUnsettledStrategy {
      async authenticate(): Promise<void> {
        return undefined;
      }
    }

    const bridge = createPassportJsStrategyBridge('google-unsettled', PassportLikeUnsettledStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-unsettled')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeUnsettledStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-unsettled' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-unsettled' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-unsettled',
        status: 401,
      },
    });
  });

  it('rejects synchronous Passport.js strategies that never settle a strategy action', async () => {
    class PassportLikeSyncUnsettledStrategy {
      authenticate(): void {}
    }

    const bridge = createPassportJsStrategyBridge('google-sync-unsettled', PassportLikeSyncUnsettledStrategy, {
      actionTimeoutMs: 0,
    });

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-sync-unsettled')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeSyncUnsettledStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-sync-unsettled' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/profile', { 'x-request-id': 'req-sync-unsettled' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-sync-unsettled',
        status: 401,
      },
    });
  });

  it('isolates Passport.js bridge request state across concurrent authentications', async () => {
    let sequence = 0;
    const actions: Array<() => void> = [];
    let notifyStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });

    class PassportLikeConcurrentStrategy {
      success?: (user: unknown, info?: unknown) => void;

      authenticate() {
        const current = ++sequence;
        actions.push(() => {
          this.success?.({
            id: `google-user-${current}`,
          });
        });
        if (actions.length === 2) notifyStarted?.();
      }
    }

    const bridge = createPassportJsStrategyBridge('google-concurrent', PassportLikeConcurrentStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-concurrent')
      getProfile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeConcurrentStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-concurrent' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });

    const [firstResponse, secondResponse] = [createResponse(), createResponse()];

    const pending = Promise.all([
      dispatcher.dispatch(createRequest('/oauth/profile'), firstResponse),
      dispatcher.dispatch(createRequest('/oauth/profile'), secondResponse),
    ]);
    await started;
    actions[1]();
    actions[0]();
    await pending;

    const subjects = [firstResponse.body, secondResponse.body]
      .map((body) => (body as { subject?: string }).subject)
      .sort();

    expect(subjects).toEqual(['google-user-1', 'google-user-2']);
  });

  it('does not leak mutable strategy template state across concurrent Passport.js requests', async () => {
    const actions: Array<() => void> = [];
    let notifyStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    class PassportLikeMutableStateStrategy {
      success?: (user: unknown, info?: unknown) => void;
      readonly state = { subject: '' };

      authenticate(request: unknown) {
        const headers = (request as { headers?: Record<string, string | undefined> }).headers;
        const subject = headers?.['x-user'] ?? 'unknown';
        this.state.subject = subject;

        actions.push(() => {
          this.success?.({ id: this.state.subject });
        });
        if (actions.length === 2) notifyStarted?.();
      }
    }

    const bridge = createPassportJsStrategyBridge('google-mutable', PassportLikeMutableStateStrategy);

    @Controller('/oauth')
    class ProtectedController {
      @Get('/profile')
      @UseAuth('google-mutable')
      getProfile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    const root = new Container().register(
      ProtectedController,
      PassportLikeMutableStateStrategy,
      ...bridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google-mutable' }, [bridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });

    const alphaRequest = createRequest('/oauth/profile', { 'x-user': 'alpha' });
    alphaRequest.raw = { headers: alphaRequest.headers };

    const betaRequest = createRequest('/oauth/profile', { 'x-user': 'beta' });
    betaRequest.raw = { headers: betaRequest.headers };

    const [alphaResponse, betaResponse] = [createResponse(), createResponse()];

    const pending = Promise.all([
      dispatcher.dispatch(alphaRequest, alphaResponse),
      dispatcher.dispatch(betaRequest, betaResponse),
    ]);
    await started;
    actions[1]();
    actions[0]();
    await pending;

    const subjects = [alphaResponse.body, betaResponse.body]
      .map((body) => (body as { subject?: string }).subject)
      .sort();

    expect(subjects).toEqual(['alpha', 'beta']);
  });

  it('rejects handled:true result when response is not committed and principal is absent', async () => {
    class BrokenHandledStrategy implements AuthStrategy {
      async authenticate(): Promise<{ handled: true }> {
        return { handled: true };
      }
    }

    @Controller('/protected')
    class ProtectedController {
      @Get('/')
      @UseAuth('broken')
      getResource() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      BrokenHandledStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'broken' }, [
        { name: 'broken', token: BrokenHandledStrategy },
      ]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/protected', { 'x-request-id': 'req-handled-bypass' }), response);

    expect(response.statusCode).toBe(401);
  });

  it('treats handled:true with a committed response and principal as terminal', async () => {
    let handlerCalled = false;

    class CommittedHandledStrategy implements AuthStrategy {
      async authenticate(context: GuardContext): Promise<AuthStrategyResult> {
        context.requestContext.response.setStatus(202);
        context.requestContext.response.send({ outcome: 'strategy' });

        return {
          handled: true,
          principal: {
            claims: { source: 'handled' },
            scopes: ['profile:read'],
            subject: 'handled-user',
          },
        };
      }
    }

    @Controller('/protected')
    class ProtectedController {
      @Get('/')
      @UseAuth('handled')
      @RequireScopes('profile:read')
      getResource() {
        handlerCalled = true;
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      CommittedHandledStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'handled' }, [
        { name: 'handled', token: CommittedHandledStrategy },
      ]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/protected'), response);

    expect(handlerCalled).toBe(false);
    expect(response.statusCode).toBe(202);
    expect(response.body).toEqual({ outcome: 'strategy' });
  });

  it('rejects handled:true with a principal when the strategy does not commit a response', async () => {
    class BrokenHandledStrategy implements AuthStrategy {
      async authenticate(): Promise<AuthStrategyResult> {
        return {
          handled: true,
          principal: {
            claims: { source: 'handled' },
            subject: 'handled-user',
          },
        };
      }
    }

    @Controller('/protected')
    class ProtectedController {
      @Get('/')
      @UseAuth('broken')
      getResource() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      BrokenHandledStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'broken' }, [
        { name: 'broken', token: BrokenHandledStrategy },
      ]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(
      createRequest('/protected', { 'x-request-id': 'req-handled-principal-no-commit' }),
      response,
    );

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-handled-principal-no-commit',
        status: 401,
      },
    });
  });

  it('supports Passport.js redirect flow without executing the protected handler', async () => {
    let handlerCalled = false;

    class PassportLikeGoogleStrategy {
      redirect?: (url: string, status?: number) => void;

      authenticate() {
        this.redirect?.('https://accounts.google.com/o/oauth2/v2/auth', 302);
      }
    }

    const googleBridge = createPassportJsStrategyBridge('google', PassportLikeGoogleStrategy);

    @Controller('/oauth')
    class LoginController {
      @Get('/google')
      @UseAuth('google')
      login() {
        handlerCalled = true;
        return { ok: true };
      }
    }

    const root = new Container().register(
      LoginController,
      PassportLikeGoogleStrategy,
      ...googleBridge.providers,
      ...createPassportModuleProviders({ defaultStrategy: 'google' }, [googleBridge.strategy]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: LoginController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/oauth/google'), response);

    expect(handlerCalled).toBe(false);
    expect(response.statusCode).toBe(302);
    expect(response.headers.Location).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  });

  it('maps authentication-failed errors to a canonical 401 response', async () => {
    class FailingStrategy implements AuthStrategy {
      async authenticate(_context: GuardContext): Promise<never> {
        throw new AuthenticationFailedError();
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      FailingStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: FailingStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-failed' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-failed',
        status: 401,
      },
    });
  });

  it('maps authentication-expired errors to a canonical 401 response', async () => {
    class ExpiredStrategy implements AuthStrategy {
      async authenticate(_context: GuardContext): Promise<never> {
        throw new AuthenticationExpiredError();
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      ExpiredStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: ExpiredStrategy }]),
    );
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: ProtectedController }]),
      rootContainer: root,
    });
    const response = createResponse();

    await dispatcher.dispatch(createRequest('/profile', { 'x-request-id': 'req-expired' }), response);

    expect(response.statusCode).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        details: undefined,
        message: 'Authentication required.',
        meta: undefined,
        requestId: 'req-expired',
        status: 401,
      },
    });
  });

  it('preserves the original auth error as the cause of UnauthorizedException', async () => {
    const originalError = new AuthenticationRequiredError();

    class FailingStrategy implements AuthStrategy {
      async authenticate(_context: GuardContext): Promise<never> {
        throw originalError;
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      FailingStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: FailingStrategy }]),
    );
    const guardContext = {
      handler: {
        controllerToken: ProtectedController,
        methodName: 'getProfile',
      },
      requestContext: {
        container: root,
        principal: undefined,
        request: createRequest('/profile'),
        requestId: 'req-cause-direct',
        response: createResponse(),
      },
    } as unknown as GuardContext;

    const guard = await root.resolve(AuthGuard);

    try {
      await guard.canActivate(guardContext);
      expect.unreachable('Expected canActivate to throw');
    } catch (thrown) {
      expect(thrown).toBeInstanceOf(UnauthorizedException);
      expect((thrown as Error).cause).toBe(originalError);
    }
  });

  it('rethrows non-auth strategy errors without converting them to UnauthorizedException', async () => {
    const originalError = new Error('refresh store unavailable');

    class FailingStrategy implements AuthStrategy {
      async authenticate(_context: GuardContext): Promise<never> {
        throw originalError;
      }
    }

    @Controller('/profile')
    class ProtectedController {
      @Get('/')
      @UseAuth('mock')
      getProfile() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      FailingStrategy,
      ...createPassportModuleProviders({ defaultStrategy: 'mock' }, [{ name: 'mock', token: FailingStrategy }]),
    );
    const guardContext = {
      handler: {
        controllerToken: ProtectedController,
        methodName: 'getProfile',
      },
      requestContext: {
        container: root,
        principal: undefined,
        request: createRequest('/profile'),
        requestId: 'req-non-auth-direct',
        response: createResponse(),
      },
    } as unknown as GuardContext;

    const guard = await root.resolve(AuthGuard);

    await expect(guard.canActivate(guardContext)).rejects.toBe(originalError);
  });

  it('rethrows refresh token infrastructure failures through the real guard path', async () => {
    const originalError = new Error('refresh store unavailable');
    const refreshTokenService: RefreshTokenServicePort = {
      issueRefreshToken: async () => 'unused',
      rotateRefreshToken: async () => {
        throw originalError;
      },
      revokeAllForSubject: async () => undefined,
      revokeRefreshToken: async () => undefined,
    };

    @Controller('/auth')
    class ProtectedController {
      @Get('/refresh')
      @UseAuth('refresh-token')
      refresh() {
        return { ok: true };
      }
    }

    const root = new Container().register(
      ProtectedController,
      RefreshTokenStrategy,
      {
        provide: REFRESH_TOKEN_SERVICE,
        useValue: refreshTokenService,
      },
      {
        provide: DefaultJwtVerifier,
        useValue: {
          verifyAccessToken: async () => ({ claims: { sub: 'user-1' } }),
          verifyRefreshToken: async () => ({ claims: { sub: 'user-1' } }),
        },
      },
      ...createPassportModuleProviders({ defaultStrategy: 'refresh-token' }, [
        { name: 'refresh-token', token: RefreshTokenStrategy },
      ]),
    );
    const guardContext = {
      handler: {
        controllerToken: ProtectedController,
        methodName: 'refresh',
      },
      requestContext: {
        container: root,
        principal: undefined,
        request: {
          ...createRequest('/auth/refresh'),
          body: { refreshToken: 'valid-token' },
        },
        requestId: 'req-refresh-infra-direct',
        response: createResponse(),
      },
    } as unknown as GuardContext;

    const guard = await root.resolve(AuthGuard);

    await expect(guard.canActivate(guardContext)).rejects.toBe(originalError);
  });

  it('resolves a compatible AuthGuard copy through the Passport module and enforces the registered strategy', async () => {
    class AuthGuardCopyB {}

    class AuthGuardConsumer {
      constructor(readonly guard: AuthGuardCopyB) {}
    }

    class CompatibleStrategy implements AuthStrategy {
      async authenticate(): Promise<AuthStrategyResult> {
        return {
          claims: { source: 'compatible-copy' },
          subject: 'compatible-copy-user',
        };
      }
    }

    @Controller('/compatible-copy')
    class CompatibleCopyController {
      @Get('/')
      @UseAuth('compatible')
      profile(_input: unknown, ctx: { principal?: { subject: string } }) {
        return { subject: ctx.principal?.subject };
      }
    }

    defineFrameworkServiceIdentity(AuthGuardCopyB, {
      id: '@fluojs/passport/AuthGuard',
      version: 1,
    });

    const root = new Container().register(
      CompatibleCopyController,
      CompatibleStrategy,
      {
        provide: AuthGuardConsumer,
        useClass: AuthGuardConsumer,
        inject: [AuthGuardCopyB],
      },
      ...createPassportModuleProviders({ defaultStrategy: 'compatible' }, [
        { name: 'compatible', token: CompatibleStrategy },
      ]),
    );
    const owner = await root.resolve(AuthGuard);
    const consumer = await root.resolve(AuthGuardConsumer);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: CompatibleCopyController }]),
      rootContainer: root,
    });
    const response = createResponse();

    expect(consumer.guard).toBe(owner);

    await dispatcher.dispatch(createRequest('/compatible-copy'), response);

    expect(response.body).toEqual({ subject: 'compatible-copy-user' });
  });

  it('resolves a query-isolated AuthGuard copy through the real module graph and populates its principal', async () => {
    const guardCopyB = await import(`${new URL('./guard.ts', import.meta.url).href}?module-copy=consumer`);
    const COPY_B_GUARD = Symbol('copy-b-auth-guard');

    class CopyStrategy implements AuthStrategy {
      async authenticate(): Promise<AuthStrategyResult> {
        return {
          claims: { source: 'query-isolated-copy' },
          scopes: ['profile:read'],
          subject: 'query-isolated-user',
        };
      }
    }

    @Controller('/query-isolated')
    class QueryIsolatedController {
      @Get('/')
      @UseAuth('copy')
      @RequireScopes('profile:read')
      profile() {
        return { ok: true };
      }
    }

    @Module({
      imports: [PassportModule.forRoot({ defaultStrategy: 'copy' }, [{ name: 'copy', token: CopyStrategy }])],
      providers: [
        CopyStrategy,
        {
          provide: COPY_B_GUARD,
          inject: [guardCopyB.AuthGuard],
          useFactory: (...dependencies: unknown[]) => dependencies.at(0),
        },
      ],
    })
    class AppModule {}

    const app = await FluoFactory.createApplicationContext(AppModule);

    try {
      const owner = await app.container.resolve(AuthGuard);
      const injected = await app.container.resolve<AuthGuardContract>(COPY_B_GUARD);
      const resolvedCopy = await app.container.resolve<AuthGuardContract>(guardCopyB.AuthGuard);
      const requestContext = {
        container: app.container,
        principal: undefined,
        request: createRequest('/query-isolated'),
        requestId: 'req-query-isolated-copy',
        response: createResponse(),
      };

      expect(injected).toBe(owner);
      expect(resolvedCopy).toBe(owner);

      await expect(
        injected.canActivate({
          handler: {
            controllerToken: QueryIsolatedController,
            methodName: 'profile',
          },
          requestContext,
        } as unknown as GuardContext),
      ).resolves.toBe(true);
      expect(requestContext.principal).toEqual({
        claims: { source: 'query-isolated-copy' },
        scopes: ['profile:read'],
        subject: 'query-isolated-user',
      });
    } finally {
      await app.close();
    }
  });
});
