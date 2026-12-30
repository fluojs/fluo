import { createHmac, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { JwtService } from './service.js';
import { DefaultJwtSigner } from './signing/signer.js';
import { JwtConfigurationError, JwtInvalidTokenError } from './errors.js';
import type { JwtVerifierOptions } from './types.js';
import { DefaultJwtVerifier } from './signing/verifier.js';

function createRs256Token(privateKey: string | KeyObject, kid: string, issuer = 'jwt-service-tests'): string {
  const headerSegment = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }), 'utf8').toString('base64url');
  const payloadSegment = Buffer.from(
    JSON.stringify({ aud: 'fluo-users', exp: Math.floor(Date.now() / 1000) + 60, iss: issuer, sub: 'jwks-user' }),
    'utf8',
  ).toString('base64url');
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signer = createSign('sha256');
  signer.update(signingInput);
  const signatureSegment = signer.sign(privateKey, 'base64url');

  return `${headerSegment}.${payloadSegment}.${signatureSegment}`;
}

function createHs256Token(secret: string, payload: Record<string, unknown>): string {
  const headerSegment = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const payloadSegment = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signatureSegment = createHmac('sha256', secret).update(signingInput).digest('base64url');

  return `${headerSegment}.${payloadSegment}.${signatureSegment}`;
}

function createJwtService(options: JwtVerifierOptions): JwtService {
  return new JwtService(options, new DefaultJwtSigner(options), new DefaultJwtVerifier(options));
}

async function expectVerifyOverrideParity(
  options: JwtVerifierOptions,
  token: string,
  overrides: Parameters<JwtService['verify']>[1],
): Promise<void> {
  const service = createJwtService(options);
  const mergedOptions: JwtVerifierOptions = {
    ...options,
    algorithms: overrides?.algorithms ?? options.algorithms,
    audience: overrides?.audience ?? options.audience,
    clockSkewSeconds: overrides?.clockSkewSeconds ?? options.clockSkewSeconds,
    issuer: overrides?.issuer ?? options.issuer,
    maxAge: overrides?.maxAge ?? options.maxAge,
    requireExp: overrides?.requireExp ?? options.requireExp,
  };

  try {
    const mergedVerifier = new DefaultJwtVerifier(mergedOptions);
    const [servicePrincipal, verifierPrincipal] = await Promise.all([
      service.verify(token, overrides),
      mergedVerifier.verifyAccessToken(token),
    ]);

    expect(servicePrincipal).toEqual(verifierPrincipal);
  } catch (error) {
    await expect(service.verify(token, overrides)).rejects.toThrow((error as Error).message);

    try {
      const mergedVerifier = new DefaultJwtVerifier(mergedOptions);
      await expect(mergedVerifier.verifyAccessToken(token)).rejects.toThrow((error as Error).message);
    } catch (verifierError) {
      expect((verifierError as Error).message).toBe((error as Error).message);
    }
  }
}

describe('JwtService', () => {
  it('signs and verifies a normalized principal through the application service', async () => {
    const service = createJwtService({
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    });
    const token = await service.sign({ role: 'admin', sub: 'service-user' });

    await expect(service.verify(token)).resolves.toMatchObject({
      claims: {
        role: 'admin',
        sub: 'service-user',
      },
      subject: 'service-user',
    });
  });

  it('returns a normalized JwtPrincipal instead of the claims-only compatibility result', async () => {
    const options: JwtVerifierOptions = {
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const service = createJwtService(options);
    const token = await service.sign({ role: 'admin', sub: 'service-user' });

    const servicePrincipal = await service.verify(token);
    const verifierPrincipal = await new DefaultJwtVerifier(options).verifyAccessToken(token);

    expect(servicePrincipal).toEqual(verifierPrincipal);
    expect(servicePrincipal.claims).toMatchObject({
      role: 'admin',
      sub: 'service-user',
    });
    expect(servicePrincipal.subject).toBe('service-user');
  });

  it('preserves per-call verifier policy through the canonical verifyAccessToken method', async () => {
    const options: JwtVerifierOptions = {
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const service = createJwtService(options);
    const token = await service.sign(
      { sub: 'override-user' },
      { audience: 'fluo-users', expiresIn: '60s', issuer: 'other-issuer' },
    );

    await expect(service.verify(token)).rejects.toThrow();

    const overrides = { audience: 'fluo-users', issuer: 'other-issuer' } as const;
    const servicePrincipal = await service.verify(token, overrides);
    const verifierPrincipal = await new DefaultJwtVerifier(options).verifyAccessToken(token, overrides);

    expect(servicePrincipal).toEqual(verifierPrincipal);
    expect(servicePrincipal.subject).toBe('override-user');
  });

  it('applies sign and verify options overrides', async () => {
    const service = createJwtService({
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    });
    const token = await service.sign(
      {
        role: 'reader',
      },
      {
        audience: 'fluo-users',
        expiresIn: '60s',
        issuer: 'jwt-service-tests',
        subject: 'service-overrides-user',
      },
    );

    await expect(
      service.verify(token, {
        audience: 'fluo-users',
        issuer: 'jwt-service-tests',
      }),
    ).resolves.toMatchObject({
      claims: {
        aud: 'fluo-users',
        role: 'reader',
        sub: 'service-overrides-user',
      },
      subject: 'service-overrides-user',
    });
  });

  it('prefers per-call expiresIn over a pre-existing payload exp claim', async () => {
    const service = createJwtService({
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    });
    const now = Math.floor(Date.now() / 1000);
    const token = await service.sign(
      {
        exp: now + 3600,
        role: 'reader',
        sub: 'service-overrides-user',
      },
      {
        expiresIn: 60,
      },
    );

    const decoded = service.decode(token);

    expect(decoded).toMatchObject({
      exp: expect.any(Number),
      role: 'reader',
      sub: 'service-overrides-user',
    });

    expect((decoded as { exp: number }).exp).toBeLessThanOrEqual(now + 60);
    expect((decoded as { exp: number }).exp).toBeGreaterThanOrEqual(now + 59);
  });

  it('preserves fractional NumericDate precision for numeric per-call expiresIn', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    try {
      const service = createJwtService({
        algorithms: ['HS256'],
        issuer: 'jwt-service-tests',
        secret: 'service-secret',
      });
      const now = Math.floor(Date.now() / 1000);
      const token = await service.sign({ sub: 'fractional-user' }, { expiresIn: 0.75 });

      expect(service.decode(token)).toMatchObject({
        exp: now + 0.75,
        sub: 'fractional-user',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('parses short string expiresIn durations into whole-second exp claims', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    try {
      const service = createJwtService({
        algorithms: ['HS256'],
        issuer: 'jwt-service-tests',
        secret: 'service-secret',
      });
      const now = Math.floor(Date.now() / 1000);

      await expect(
        service.sign({ sub: 'duration-seconds' }, { expiresIn: '60s' }).then((token) => service.decode(token)),
      ).resolves.toMatchObject({
        exp: now + 60,
        sub: 'duration-seconds',
      });
      await expect(
        service.sign({ sub: 'duration-minutes' }, { expiresIn: '15m' }).then((token) => service.decode(token)),
      ).resolves.toMatchObject({
        exp: now + 900,
        sub: 'duration-minutes',
      });
      await expect(
        service.sign({ sub: 'duration-hours' }, { expiresIn: '1h' }).then((token) => service.decode(token)),
      ).resolves.toMatchObject({
        exp: now + 3600,
        sub: 'duration-hours',
      });
      await expect(
        service.sign({ sub: 'duration-days' }, { expiresIn: '7d' }).then((token) => service.decode(token)),
      ).resolves.toMatchObject({
        exp: now + 604_800,
        sub: 'duration-days',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('decodes payload without signature verification', async () => {
    const service = createJwtService({
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    });
    const token = await service.sign({ sub: 'decoded-user' });

    expect(service.decode(token)).toMatchObject({ sub: 'decoded-user' });
    expect(service.decode('invalid-token')).toBeNull();
  });

  it('decodes invalid-signature claims as unverified input while verify rejects the token', async () => {
    const service = createJwtService({
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    });
    const token = createHs256Token('attacker-secret', {
      exp: Math.floor(Date.now() / 1000) + 60,
      iss: 'jwt-service-tests',
      sub: 'attacker-controlled-user',
    });

    expect(service.decode(token)).toMatchObject({ sub: 'attacker-controlled-user' });
    await expect(service.verify(token)).rejects.toBeInstanceOf(JwtInvalidTokenError);
  });

  it('reuses the shared jwks cache when verify options override claim policy', async () => {
    const originalFetch = globalThis.fetch;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' });
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'key-1' }] }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    try {
      const service = createJwtService({
        algorithms: ['RS256'],
        jwksCacheTtl: 30_000,
        jwksUri: 'https://example.test/.well-known/jwks.json',
      });
      const token = createRs256Token(privateKey, 'key-1');

      await expect(
        service.verify(token, { audience: 'fluo-users', issuer: 'jwt-service-tests' }),
      ).resolves.toMatchObject({
        subject: 'jwks-user',
      });
      await expect(
        service.verify(token, { audience: 'fluo-users', issuer: 'jwt-service-tests' }),
      ).resolves.toMatchObject({
        subject: 'jwks-user',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  });

  it('matches merged verifier semantics for supported verify overrides', async () => {
    const baseOptions: JwtVerifierOptions = {
      algorithms: ['HS256'],
      clockSkewSeconds: 5,
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const service = createJwtService(baseOptions);
    const token = await service.sign(
      {
        aud: 'fluo-users',
        iat: Math.floor(Date.now() / 1000) - 10,
        role: 'reader',
      },
      {
        expiresIn: 60,
        issuer: 'jwt-service-tests',
        subject: 'service-overrides-user',
      },
    );

    await expectVerifyOverrideParity(baseOptions, token, {
      audience: 'fluo-users',
      issuer: 'jwt-service-tests',
    });
    await expectVerifyOverrideParity(baseOptions, token, {
      audience: 'fluo-users',
      clockSkewSeconds: 0,
      issuer: 'jwt-service-tests',
      maxAge: 30,
    });
    await expectVerifyOverrideParity(baseOptions, token, {
      audience: 'fluo-users',
      issuer: 'wrong-issuer',
    });
  });

  it('supports requireExp override parity without changing key-resolution behavior', async () => {
    const options: JwtVerifierOptions = {
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const token = createHs256Token(options.secret!, {
      iss: 'jwt-service-tests',
      iat: Math.floor(Date.now() / 1000),
      sub: 'no-exp-user',
    });

    await expect(createJwtService(options).verify(token)).rejects.toBeInstanceOf(JwtInvalidTokenError);
    await expectVerifyOverrideParity(options, token, {
      issuer: 'jwt-service-tests',
      requireExp: false,
    });
  });

  it('fails fast for an empty algorithms override with verifier reconstruction parity', async () => {
    const options: JwtVerifierOptions = {
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const token = createHs256Token(options.secret!, {
      exp: Math.floor(Date.now() / 1000) + 60,
      iss: 'jwt-service-tests',
      sub: 'empty-algorithms-user',
    });

    await expect(createJwtService(options).verify(token, { algorithms: [] })).rejects.toBeInstanceOf(
      JwtConfigurationError,
    );
    await expectVerifyOverrideParity(options, token, { algorithms: [] });
  });

  it('fails fast for unsupported algorithms override values with verifier reconstruction parity', async () => {
    const options: JwtVerifierOptions = {
      algorithms: ['HS256'],
      issuer: 'jwt-service-tests',
      secret: 'service-secret',
    };
    const token = createHs256Token(options.secret!, {
      exp: Math.floor(Date.now() / 1000) + 60,
      iss: 'jwt-service-tests',
      sub: 'unsupported-algorithms-user',
    });

    await expect(createJwtService(options).verify(token, { algorithms: ['HS999' as never] })).rejects.toBeInstanceOf(
      JwtConfigurationError,
    );
    await expectVerifyOverrideParity(options, token, { algorithms: ['HS999' as never] });
  });
});
