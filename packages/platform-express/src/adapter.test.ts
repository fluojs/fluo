import { readFileSync } from 'node:fs';
import { readGovernanceText } from '../../../tooling/governance/package-documentation.mjs';
import { createServer as createHttpServer, request as httpRequest, type InformationEvent } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { Container } from '@fluojs/di';
import {
  All,
  type CallHandler,
  Controller,
  createDispatcher,
  createHandlerMapping,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  type GuardContext,
  Header,
  HttpCode,
  HttpException,
  type InterceptorContext,
  type MiddlewareContext,
  PayloadTooLargeException,
  Post,
  Query,
  Redirect,
  type RequestContext,
  type RequestObservationContext,
  type RequestObserver,
  Route,
  SseResponse,
  UseGuards,
  UseInterceptors,
  Version,
  VersioningType,
} from '@fluojs/http';
import { type Application, defineModule, FluoFactory, HealthModule } from '@fluojs/runtime';
import { HTTP_APPLICATION_ADAPTER } from '@fluojs/runtime/internal';
import * as runtimeWeb from '@fluojs/runtime/web';
import { HttpAdapterPortabilityHarness } from '@fluojs/testing/http-adapter-portability';
import type { ErrorRequestHandler, Response as ExpressResponse, RequestHandler, Router } from 'express';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { enforceExpressMiddlewareDocs } from '../../../tooling/governance/express-application-ownership-docs.mjs';
import { ExpressHttpApplicationAdapter, isExpressMultipartTooLargeError } from './adapter.js';
import {
  type ExpressTestApplicationOptions as BootstrapExpressApplicationOptions,
  createExpressTestApplication as bootstrapExpressApplication,
  startExpressTestApplication as runExpressApplication,
} from './test-support/application.js';

const createExpressAdapter = ExpressHttpApplicationAdapter.create;

function createDeferred<T>(): {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

async function waitForSettlement<T>(promise: Promise<T>, timeoutMs = 2_000): Promise<T> {
  const scheduleTimeout = globalThis.setTimeout;
  const cancelTimeout = globalThis.clearTimeout;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutHandle = scheduleTimeout(() => {
      reject(new Error(`Timed out waiting for test settlement after ${String(timeoutMs)}ms.`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutHandle !== undefined) {
      cancelTimeout(timeoutHandle);
    }
  }
}

function getBoundPort(server: unknown): number {
  if (!server || typeof (server as { address?: unknown }).address !== 'function') {
    throw new Error('Failed to resolve a bound test server.');
  }

  const address = (server as { address(): AddressInfo | string | null }).address();

  if (!address || typeof address === 'string') {
    throw new Error('Failed to resolve a bound test port.');
  }

  return address.port;
}

async function findAvailablePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createNetServer();

    server.once('error', reject);
    server.listen(0, () => {
      const address = server.address();

      if (!address || typeof address === 'string') {
        reject(new Error('Failed to resolve an available port.'));
        return;
      }

      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(address.port);
      });
    });
  });
}

async function requestHttps(url: string): Promise<{ body: string; statusCode: number }> {
  return await new Promise((resolve, reject) => {
    const request = httpsRequest(url, { rejectUnauthorized: false }, (response) => {
      const chunks: Buffer[] = [];

      response.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        resolve({
          body: Buffer.concat(chunks).toString('utf8'),
          statusCode: response.statusCode ?? 0,
        });
      });
      response.on('error', reject);
    });

    request.on('error', reject);
    request.end();
  });
}

async function requestHttp(options: {
  body?: string;
  headers?: Record<string, string>;
  method?: string;
  path: string;
  port: number;
}): Promise<{
  body: string;
  headers: Headers;
  informational: InformationEvent[];
  setCookieHeaders: string[];
  statusCode: number;
}> {
  return await new Promise((resolve, reject) => {
    const informational: InformationEvent[] = [];
    const request = httpRequest(
      {
        headers: options.headers,
        host: '127.0.0.1',
        method: options.method,
        path: options.path,
        port: options.port,
      },
      (response) => {
        const chunks: Buffer[] = [];

        response.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        response.on('end', () => {
          const rawSetCookieHeader = response.headers['set-cookie'];
          const setCookieHeaders = Array.isArray(rawSetCookieHeader)
            ? rawSetCookieHeader
            : rawSetCookieHeader === undefined
              ? []
              : [rawSetCookieHeader];

          resolve({
            body: Buffer.concat(chunks).toString('utf8'),
            headers: new Headers(response.headers as Record<string, string>),
            informational,
            setCookieHeaders,
            statusCode: response.statusCode ?? 0,
          });
        });
        response.on('error', reject);
      },
    );

    request.on('error', reject);
    request.on('information', (information) => {
      informational.push(information);
    });

    if (options.body) {
      request.write(options.body);
    }

    request.end();
  });
}

function isExpressResponse(value: unknown): value is ExpressResponse {
  return typeof value === 'object' && value !== null && 'emit' in value;
}

interface ExpressJsonSettingsHost {
  set(name: 'json replacer', value: (key: string, value: unknown) => unknown): void;
}

const TEST_TLS_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDBbj6DdMPNvDMr
yNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4PEgAic+840rq
tyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEBC7IWph1sKGcC
iRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk7/3R0hqkiF5x
k/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCyuW/sQMYSglan
T2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5sGM/bE4y3pgj2
kQXpbdUnAgMBAAECggEAT8yIc7kPMmgrACw5YLGOxuhbqb3/51r+s1PIC9/B14IQ
VCejxsrejp6EGe6tBZZmOu47kiVIk5d9h7mIsIZTJDnTQjLOtGTfXTYb3nldFdqJ
exoa3JnCr18FFhIGbAinSUQm81sSllVQseYYy9xnOMqFAv27lFTZwKr3yUEtvJ9h
oYqq5/yRNwwR1AT6lfWgSJa5S9cvs9YHK4k2XCnhKTqWkQ3Bh9awKy83142r1FWy
rXk3IUwNaNAgRHSEw/9MGbcM6it+l55XjwzEBP/lI+DdDzhRhKgp3QsM/v26eHRl
CwP0NA4d4i1m2kcT8dvtSTxrnwbylSxhVRDYXrsOMQKBgQDn+f9I9LlQJdGPWRda
0YiyZtQZTGYfG/ZJvHPvhLA37rAfV7MGDqKgn22FJPJHT9vE+wVkUT531VErKKlO
dOv6GIz/C3AolVTOTDKxTZnFkicxy4J7pZYHPRo8mIVGFlsKsPQVPz63UZMUkbR6
0HkgcihnxKKlYFb+az7hNvPZbwKBgQDVdlglrw9jGreXtGplZLapsTmAc+GuL17R
fqY4/aXNul0k6MNlSrm2/cUm/KI8AsHvRn2tvdFJnM1drmzEpTvcFx5a9N2F5HOU
N1smlv31RT5B0XqoHTB7df2+zVeAGGcpDY8n27KI9/zigVdVQR/aR+fR7CFfNhCv
sI8PQUkzyQKBgQDWKHckjEF0m6VuuGoWPvD6+nF+9Ygl2jOyeRdzHUVuLZ5NITK2
OdargOOkEqrVaQVUQgYFSffou3eW54/+TXT5S6cHYjDmVo6XccMu6pw2yKoEj4Pj
0MfD4QYSwR/wx3y/TwPXha7JoLavO6Cp7UKV0K46tk8Na/aEJNBFLO1MYwKBgElV
jfTsTnn6rMYmikLpNcPYieuyY/8GcSnBu/NqWLLz6poKiU5cPK88QaYiNs4tGFlO
u1CcHLGQeBFOIjnwlj8HhjszUoN0N6zc06jPSNIhhsDv6Zal6IkRwSnyu7PbLl2x
NdQ4qv5ZS/y4+LrmU74W4/J/j/t4xITHQG66PB7ZAoGANNL4daB3T46IElDHnCbl
j4hWQezWEMRCf4Ruqy24peC4Y8CXMaGA0oN6auePuTdLmGYa9nDn0J77rMqLIG7+
v8OLobYRGfklwPOBs5puVFTEgihMq7Ejh2r9HhoRiCAZS5hIirS08BgrAskgVw9P
dM+3fSZauOH3r+7JXAvrtMo=
-----END PRIVATE KEY-----`;

const TEST_TLS_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIICpDCCAYwCCQCAEWnETUdMHDANBgkqhkiG9w0BAQsFADAUMRIwEAYDVQQDDAkx
MjcuMC4wLjEwHhcNMjYwMzE4MDEzNTQ2WhcNMjYwMzE5MDEzNTQ2WjAUMRIwEAYD
VQQDDAkxMjcuMC4wLjEwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDB
bj6DdMPNvDMryNUM0dreceSBINfH+VDV750R3X57mdoqebUgjKOXjbjR7JRkloJ4
PEgAic+840rqtyTN/MvmaAQg5OtNwsY7wp3Owaomr0sqw+wHM7NkPYMB0apxcWEB
C7IWph1sKGcCiRxNDBBMEUmhxscatvhfkB/aqlQxLYjDylFcIX0A3NzIW0Rfaydk
7/3R0hqkiF5xk/98U2cEPZn1E890q4IsfQ6mGMNi/fh1jMWiR5RFL9MlIhLEJPCy
uW/sQMYSglanT2sKcABWjIShAc4gn87ncbmSv/6IDgfXtVRD6mehvFz9iHVSbV5s
GM/bE4y3pgj2kQXpbdUnAgMBAAEwDQYJKoZIhvcNAQELBQADggEBAJhOoDgzUsiV
XE0p5DznahRbv85K05BS6iXfMRnjgHziJyED0h6dD3vpFTnQLW9I7SQeMA21sZPx
MNm+gL8/Jq2G2CGwx0naD9bsTFYboWhBk+SuQVj8f7g8xM7ya2nB8AJg07/n3VD5
NJFlJnyXlpchaxikKeaLWWGJCzPosbqUDdS5Y9S3VkqxM3na4Z+04qLaLQSEEpSi
WZWkDdOMceoMbJC0CpyVtWCW7mKKFOwL/yEtmJ0Uw0aaHwFOEj9+FQUPYjThCcbz
fHFvqyh6pXZV7XKcPxCTNuIw2rpw2WqY5/H+lTmUFmSXieFZAAMRueGH8Y5trCHU
JNCDpGwh8us=
-----END CERTIFICATE-----`;

const expressPortabilityHarness = HttpAdapterPortabilityHarness.create<
  BootstrapExpressApplicationOptions,
  BootstrapExpressApplicationOptions,
  Application
>({
  bootstrap: bootstrapExpressApplication,
  createConditionalRequestBootstrapOptions: (options) => options,
  createErrorRepresentationBootstrapOptions: (options) => options,
  name: 'express',
  run: runExpressApplication,
});

describe('@fluojs/platform-express', () => {
  it('snapshots connection metadata on a real loopback request', async () => {
    @Controller('/connection')
    class ConnectionController {
      @Get('/')
      read(_input: undefined, context: RequestContext) {
        return context.request.connection;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ConnectionController] });

    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await fetch(
        `http://127.0.0.1:${String(getBoundPort((adapter as { getServer(): unknown }).getServer()))}/connection`,
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        protocol: 'http',
        remoteAddress: '127.0.0.1',
      });
    } finally {
      await app.close();
    }
  });

  it('emits multiple Early Hints before an independent final response on a real listener', async () => {
    @Controller('/early-hints')
    class EarlyHintsController {
      @Get('/')
      async render(_input: undefined, context: RequestContext) {
        const earlyHints = context.response.earlyHints;

        if (!earlyHints) {
          throw new Error('Expected the Express response to support Early Hints.');
        }

        await earlyHints.write({
          link: '</styles.css>; rel=preload; as=style',
          'x-early-trace': 'first',
        });
        await earlyHints.write({
          link: '</app.js>; rel=modulepreload',
        });
        context.response.setHeader('link', '</final.css>; rel=stylesheet');

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EarlyHintsController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await requestHttp({
        path: '/early-hints',
        port: getBoundPort(adapter.getServer()),
      });

      expect(
        response.informational.map(({ headers, statusCode }) => ({
          link: headers.link,
          statusCode,
          trace: headers['x-early-trace'],
        })),
      ).toEqual([
        {
          link: '</styles.css>; rel=preload; as=style',
          statusCode: 103,
          trace: 'first',
        },
        {
          link: '</app.js>; rel=modulepreload',
          statusCode: 103,
          trace: undefined,
        },
      ]);
      expect(response.statusCode).toBe(200);
      expect(response.headers.get('link')).toBe('</final.css>; rel=stylesheet');
      expect(JSON.parse(response.body)).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('rejects Early Hints written after final response commit on a real listener', async () => {
    const lateWrite = createDeferred<void>();
    const responseCommitted = createDeferred<void>();
    void lateWrite.promise.catch(() => {});

    @Controller('/early-hints-after-commit')
    class EarlyHintsAfterCommitController {
      @Get('/')
      async render(_input: undefined, context: RequestContext) {
        const earlyHints = context.response.earlyHints;

        if (!earlyHints) {
          throw new Error('Expected the Express response to support Early Hints.');
        }

        const rawResponse = context.response.raw;

        if (!isExpressResponse(rawResponse)) {
          throw new Error('Expected the Express response to expose its raw response.');
        }

        rawResponse.once('finish', () => {
          responseCommitted.resolve();
          void earlyHints
            .write({
              link: '</late.css>; rel=preload; as=style',
            })
            .then(lateWrite.resolve, lateWrite.reject);
        });

        await context.response.send({ ok: true });
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EarlyHintsAfterCommitController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await requestHttp({
        path: '/early-hints-after-commit',
        port: getBoundPort(adapter.getServer()),
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ ok: true });
      await expect(waitForSettlement(responseCommitted.promise)).resolves.toBeUndefined();
      await expect(waitForSettlement(lateWrite.promise)).rejects.toMatchObject({
        code: 'EARLY_HINTS_WRITE_FAILED',
      });
    } finally {
      await app.close();
    }
  });

  it('rejects Early Hints written after client disconnect on a real listener', async () => {
    const handlerReady = createDeferred<void>();
    const disconnectedWrite = createDeferred<void>();
    const releaseHandler = createDeferred<void>();
    void disconnectedWrite.promise.catch(() => {});

    @Controller('/early-hints-after-disconnect')
    class EarlyHintsAfterDisconnectController {
      @Get('/')
      async render(_input: undefined, context: RequestContext) {
        const earlyHints = context.response.earlyHints;

        if (!earlyHints) {
          throw new Error('Expected the Express response to support Early Hints.');
        }

        const rawResponse = context.response.raw;

        if (!isExpressResponse(rawResponse)) {
          throw new Error('Expected the Express response to expose its raw response.');
        }

        rawResponse.once('close', () => {
          void earlyHints
            .write({
              link: '</disconnected.css>; rel=preload; as=style',
            })
            .then(disconnectedWrite.resolve, disconnectedWrite.reject);
        });
        handlerReady.resolve();
        await releaseHandler.promise;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [EarlyHintsAfterDisconnectController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });
    let request: ReturnType<typeof httpRequest> | undefined;

    try {
      await app.listen();
      request = httpRequest({
        host: '127.0.0.1',
        path: '/early-hints-after-disconnect',
        port: getBoundPort(adapter.getServer()),
      });
      request.on('error', (error) => {
        if (!request?.destroyed) {
          disconnectedWrite.reject(error);
        }
      });
      request.end();

      const handlerReadySettlement = waitForSettlement(handlerReady.promise);
      void handlerReadySettlement.catch(() => {
        releaseHandler.resolve();
      });
      await expect(handlerReadySettlement).resolves.toBeUndefined();
      request.destroy();

      const disconnectedWriteSettlement = waitForSettlement(disconnectedWrite.promise);
      void disconnectedWriteSettlement.catch(() => {
        releaseHandler.resolve();
      });
      await expect(disconnectedWriteSettlement).rejects.toMatchObject({
        code: 'REQUEST_ABORTED',
      });
    } finally {
      releaseHandler.resolve();
      request?.destroy();
      await app.close();
    }
  });

  it('documents Express host compatibility without promising native middleware translation', () => {
    expect(() => enforceExpressMiddlewareDocs()).not.toThrow();
  });

  it('separates Factory, adapter and host options in both README and linked package examples', () => {
    const applicationOptions = new Set([
      'cors',
      'globalPrefix',
      'globalPrefixExclude',
      'middleware',
      'securityHeaders',
      'logger',
      'forceExitTimeoutMs',
      'shutdownRegistration',
      'shutdownSignals',
    ]);
    const transportOptions = new Set([
      'port',
      'host',
      'https',
      'rawBody',
      'maxBodySize',
      'multipart',
      'nativeMiddleware',
      'shutdownTimeoutMs',
      'retryDelayMs',
      'retryLimit',
      'shutdownSignals',
    ]);
    const inspectOptions = (readme: string) => {
      let adapterCalls = 0;
      let factoryCalls = 0;
      const violations: string[] = [];
      for (const block of readme.matchAll(/```(?:ts|typescript)\n([\s\S]*?)\n```/g)) {
        const source = ts.createSourceFile('readme.ts', block[1]!, ts.ScriptTarget.Latest, true);
        const visit = (node: ts.Node): void => {
          if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const receiver = node.expression.expression.getText(source);
            if (
              node.expression.name.text === 'create' &&
              (receiver === 'ExpressHttpApplicationAdapter' || receiver === 'FluoFactory')
            ) {
              const isAdapter = receiver === 'ExpressHttpApplicationAdapter';
              if (isAdapter) {
                adapterCalls += 1;
                if (node.arguments.length > 1) violations.push('adapter-arguments');
              } else {
                factoryCalls += 1;
              }
              const options = node.arguments[isAdapter ? 0 : 1];
              if (options && ts.isObjectLiteralExpression(options)) {
                for (const property of options.properties) {
                  if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
                    const name =
                      ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
                        ? property.name.text
                        : property.name.getText(source);
                    if ((isAdapter ? applicationOptions : transportOptions).has(name))
                      violations.push(`${receiver}:${name}`);
                  }
                }
              }
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
      }
      return { adapterCalls, factoryCalls, violations };
    };
    for (const locale of ['README.md', 'README.ko.md']) {
      const readme = readFileSync(new URL(`../${locale}`, import.meta.url), 'utf8');
      const valid = inspectOptions(readme);
      expect(inspectOptions(readGovernanceText(`packages/platform-express/${locale}`)).violations).toEqual([]);
      expect(valid.adapterCalls).toBeGreaterThan(0);
      expect(valid.factoryCalls).toBeGreaterThan(0);
      expect(valid.violations).toEqual([]);
      const misplacedLogger = readme.replace(
        'ExpressHttpApplicationAdapter.create({',
        'ExpressHttpApplicationAdapter.create({ logger: undefined,',
      );
      expect(misplacedLogger).not.toBe(readme);
      expect(inspectOptions(misplacedLogger).violations).toContain('ExpressHttpApplicationAdapter:logger');
      const misplacedMultipart = readme.replace(
        'FluoFactory.create(AppModule, {',
        'FluoFactory.create(AppModule, { multipart: {},',
      );
      expect(misplacedMultipart).not.toBe(readme);
      expect(inspectOptions(misplacedMultipart).violations).toContain('FluoFactory:multipart');
    }
  });

  describe('adapter portability', () => {
    it('executes QUERY and extension methods', async () => {
      await expressPortabilityHarness.assertSupportsCustomHttpRouteMethods();
    });

    it('preserves ordered independent response cookies', async () => {
      await expressPortabilityHarness.assertSupportsPortableResponseCookies();
    });

    it('preserves conditional response semantics through the real listener', async () => {
      await expressPortabilityHarness.assertSupportsConditionalRequests();
    });

    it('preserves single byte range semantics through the real listener', async () => {
      await expressPortabilityHarness.assertSupportsSingleByteRanges();
    });

    it('supports HTTP-owned JSON and HTML error representations', async () => {
      await expressPortabilityHarness.assertSupportsHttpErrorRepresentations();
    });

    it('does not commit an error representation after client disconnect', async () => {
      await expressPortabilityHarness.assertDoesNotCommitAbortedHttpErrorRepresentations();
    });

    it('preserves malformed cookie values', async () => {
      await expressPortabilityHarness.assertPreservesMalformedCookieValues();
    });

    it('preserves raw body for JSON and text requests when enabled', async () => {
      await expressPortabilityHarness.assertPreservesRawBodyForJsonAndText();
    });

    it('preserves exact raw body bytes for byte-sensitive payloads', async () => {
      await expressPortabilityHarness.assertPreservesExactRawBodyBytesForByteSensitivePayloads();
    });

    it('does not preserve rawBody for multipart requests', async () => {
      await expressPortabilityHarness.assertExcludesRawBodyForMultipart();
    });

    it('defaults multipart.maxTotalSize to maxBodySize', async () => {
      await expressPortabilityHarness.assertDefaultsMultipartTotalLimitToMaxBodySize();
    });

    it('supports SSE streaming', async () => {
      await expressPortabilityHarness.assertSupportsSseStreaming();
    });

    it('settles stream drain waits when the stream closes first', async () => {
      await expressPortabilityHarness.assertSettlesStreamDrainWaitOnClose();
    });

    it('reports the configured host in startup logs', async () => {
      await expressPortabilityHarness.assertReportsConfiguredHostInStartupLogs();
    });

    it('supports https startup and reports the https listen URL', async () => {
      await expressPortabilityHarness.assertReportsHttpsStartupUrl({
        cert: TEST_TLS_CERTIFICATE,
        key: TEST_TLS_PRIVATE_KEY,
      });
    });

    it('removes registered shutdown signal listeners after close', async () => {
      await expressPortabilityHarness.assertRemovesShutdownSignalListenersAfterClose();
    });
  });

  it('rejects invalid explicit numeric adapter options during setup', () => {
    expect(() => createExpressAdapter({ maxBodySize: -1 })).toThrow(/maxBodySize/i);
    expect(() => createExpressAdapter({ retryDelayMs: -1 })).toThrow(/retryDelayMs/i);
    expect(() => createExpressAdapter({ retryLimit: 1.5 })).toThrow(/retryLimit/i);
    expect(() => createExpressAdapter({ shutdownTimeoutMs: Number.NaN })).toThrow(/shutdownTimeoutMs/i);
  });

  it('rejects invalid numeric options through the public adapter constructor', () => {
    expect(() => new ExpressHttpApplicationAdapter(-1, undefined, 150, 20, undefined)).toThrow(/PORT/i);
    expect(() => new ExpressHttpApplicationAdapter(3000, undefined, -1, 20, undefined)).toThrow(/retryDelayMs/i);
    expect(() => new ExpressHttpApplicationAdapter(3000, undefined, 150, 1.5, undefined)).toThrow(/retryLimit/i);
    expect(() => new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, -1)).toThrow(
      /maxBodySize/i,
    );
    expect(
      () => new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, Number.NaN),
    ).toThrow(/shutdownTimeoutMs/i);
  });

  it.each([-1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'Express creation boundaries reject port %s before other invalid options',
    (port) => {
      const expected = new Error(`Invalid PORT value: ${String(port)}.`);

      expect(() => ExpressHttpApplicationAdapter.create({ port, retryDelayMs: -1, maxBodySize: -1 })).toThrowError(
        expected,
      );
      expect(() => new ExpressHttpApplicationAdapter(port, undefined, -1, 20, undefined)).toThrowError(expected);
    },
  );

  it.each([
    { retryDelayMs: -1, retryLimit: -1, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'retryDelayMs' },
    { retryDelayMs: 0, retryLimit: -1, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'retryLimit' },
    { retryDelayMs: 0, retryLimit: 0, maxBodySize: -1, shutdownTimeoutMs: -1, first: 'maxBodySize' },
    { retryDelayMs: 0, retryLimit: 0, maxBodySize: 0, shutdownTimeoutMs: -1, first: 'shutdownTimeoutMs' },
  ])('Express creation boundaries preserve the first failure: $first', ({ first, ...options }) => {
    const expected = new Error(`Invalid ${first} value: -1. Expected a non-negative integer.`);

    expect(() => ExpressHttpApplicationAdapter.create(options)).toThrowError(expected);
    expect(
      () =>
        new ExpressHttpApplicationAdapter(
          3000,
          undefined,
          options.retryDelayMs,
          options.retryLimit,
          undefined,
          undefined,
          options.maxBodySize,
          false,
          options.shutdownTimeoutMs,
        ),
    ).toThrowError(expected);
  });

  it.each([0, 65535])(
    'Express create retains port %s with zero limits and an unsafe integer retry limit',
    async (port) => {
      const adapter = ExpressHttpApplicationAdapter.create({
        port,
        maxBodySize: 0,
        retryDelayMs: 0,
        retryLimit: 2 ** 53,
        shutdownTimeoutMs: 0,
      });

      try {
        expect(adapter.getListenTarget().url).toBe(`http://localhost:${String(port)}`);
      } finally {
        await adapter.close();
      }
    },
  );

  it('runs native Express middleware before the fluo request pipeline when it calls next', async () => {
    const lifecycle: string[] = [];
    const nativeMiddleware: RequestHandler = (_request, response, next) => {
      lifecycle.push('native');
      response.setHeader('x-native-middleware', 'active');
      next();
    };
    const fluoMiddleware = {
      async handle(_context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push('fluo');
        await next();
      },
    };

    @Controller('/native-middleware')
    class NativeMiddlewareController {
      @Get('/ordering')
      ordering() {
        lifecycle.push('handler');
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [NativeMiddlewareController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      nativeMiddleware: [nativeMiddleware],
      port: 0,
    });
    const app = await FluoFactory.create(AppModule, {
      adapter,
      middleware: [fluoMiddleware],
    });

    try {
      await app.listen();
      const port = getBoundPort((adapter as ExpressHttpApplicationAdapter).getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-middleware/ordering',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers.get('x-native-middleware')).toBe('active');
      expect(JSON.parse(response.body)).toEqual({ ok: true });
      expect(lifecycle).toEqual(['native', 'fluo', 'handler']);
    } finally {
      await app.close();
    }
  });

  it.each(['/native-body', '//native-body'])(
    'native body baseline: %s -> materializes wire bytes instead of native request.body',
    async (path) => {
      const nativeBody = { value: 'native-only' };
      const nativeMiddleware: RequestHandler = (request, _response, next) => {
        request.body = nativeBody;
        request.headers['content-type'] = 'application/json';
        next();
      };

      @Controller('/native-body')
      class NativeBodyController {
        @Post('')
        read(_input: undefined, context: RequestContext) {
          return {
            body: context.request.body,
            raw: context.request.rawBody ? Buffer.from(context.request.rawBody).toString('utf8') : null,
          };
        }
      }

      class AppModule {}
      defineModule(AppModule, { controllers: [NativeBodyController] });
      const adapter = createExpressAdapter({
        host: '127.0.0.1',
        port: 0,
        rawBody: true,
        nativeMiddleware: [nativeMiddleware],
      });
      const app = await FluoFactory.create(AppModule, { adapter });
      try {
        await app.listen();

        const response = await requestHttp({
          path,
          port: getBoundPort(adapter.getServer()),
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{"value":"wire-only"}',
        });

        expect(response.statusCode).toBe(201);
        expect(JSON.parse(response.body)).toEqual({
          body: { value: 'wire-only' },
          raw: '{"value":"wire-only"}',
        });
        expect(nativeBody).toEqual({ value: 'native-only' });
      } finally {
        await app.close();
      }
    },
  );

  it('preserves native Vary values when HTTP adds error representation negotiation', async () => {
    const nativeMiddleware: RequestHandler = (_request, response, next) => {
      response.setHeader('Vary', 'Origin');
      next();
    };

    class AppModule {}
    defineModule(AppModule, {});

    const app = await FluoFactory.create(AppModule, {
      adapter: createExpressAdapter({
        host: '127.0.0.1',
        nativeMiddleware: [nativeMiddleware],
        port: 0,
      }),
      errorRepresentation: {
        html: {
          render({ json }) {
            return `<main>${String(json.error.status)}:${json.error.code}</main>`;
          },
        },
      },
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const response = await requestHttp({
        headers: { accept: 'text/html' },
        method: 'GET',
        path: '/native-vary-missing',
        port,
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers.get('vary')).toBe('Origin, Accept');
      expect(response.body).toBe('<main>404:NOT_FOUND</main>');
    } finally {
      await app.close();
    }
  });

  it('stops catch-all dispatch when native Express middleware ends the response before next', async () => {
    const dispatch = vi.fn();
    const nativeMiddleware: RequestHandler = (_request, response, next) => {
      response.status(202).json({ owner: 'express' });
      next();
    };
    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      nativeMiddleware: [nativeMiddleware],
      port: 0,
    }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen({ dispatch });
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-response',
        port,
      });

      expect(response.statusCode).toBe(202);
      expect(JSON.parse(response.body)).toEqual({ owner: 'express' });
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('stops native route dispatch when native Express middleware ends the response before next', async () => {
    const nativeMiddleware: RequestHandler = (_request, response, next) => {
      response.status(202).json({ owner: 'express' });
      next();
    };

    @Controller('/native-response')
    class NativeResponseController {
      @Get('/route')
      route() {
        return { owner: 'fluo' };
      }
    }

    const root = new Container().register(NativeResponseController);
    const dispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: NativeResponseController }]),
      rootContainer: root,
    });
    const nativeDispatch = vi.spyOn(dispatcher, 'dispatchNativeRoute');
    const fullDispatch = vi.spyOn(dispatcher, 'dispatch');
    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      nativeMiddleware: [nativeMiddleware],
      port: 0,
    }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(dispatcher);
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-response/route',
        port,
      });

      expect(response.statusCode).toBe(202);
      expect(JSON.parse(response.body)).toEqual({ owner: 'express' });
      expect(nativeDispatch).not.toHaveBeenCalled();
      expect(fullDispatch).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('keeps native Express middleware errors in the Express error chain', async () => {
    const dispatch = vi.fn();
    const nativeFailure: RequestHandler = (_request, _response, next) => {
      next(new Error('native middleware failure'));
    };
    const nativeErrorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
      response.status(503).json({
        message: error instanceof Error ? error.message : 'unknown native middleware failure',
        owner: 'express',
      });
    };
    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      nativeMiddleware: [nativeFailure, nativeErrorHandler],
      port: 0,
    }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen({ dispatch });
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-error',
        port,
      });

      expect(response.statusCode).toBe(503);
      expect(JSON.parse(response.body)).toEqual({
        message: 'native middleware failure',
        owner: 'express',
      });
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('preserves response parity for simple JSON and non-fast-path responses', async () => {
    @Controller('/responses')
    class ResponsesController {
      @Get('/object')
      getObject() {
        return { ok: true };
      }

      @Get('/array')
      getArray() {
        return [{ ok: true }];
      }

      @Get('/string')
      getString() {
        return 'plain';
      }

      @Get('/bytes')
      getBytes() {
        return Uint8Array.from([65, 66]);
      }

      @Get('/buffer')
      getBuffer() {
        return Uint8Array.from([67, 68]).buffer;
      }

      @Header('X-Contract', 'preserved')
      @HttpCode(202)
      @Get('/headers')
      getHeaders() {
        return { ok: true };
      }

      @Get('/cookies')
      getCookies(_input: undefined, context: RequestContext) {
        context.response.setHeader('Set-Cookie', ['session=alpha; Path=/; HttpOnly', 'theme=dark; Path=/']);
        context.response.setHeader('set-cookie', 'locale=en-US; Path=/');

        return { ok: true };
      }

      @Redirect('/responses/object', 302)
      @Get('/redirect')
      getRedirect() {
        return { ignored: true };
      }

      @Get('/error')
      getError() {
        throw new Error('express response parity error');
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ResponsesController] });

    const app = await FluoFactory.create(AppModule, {
      adapter: createExpressAdapter({ host: '127.0.0.1', port: 0 }),
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const objectResponse = await requestHttp({ path: '/responses/object', port });
      const arrayResponse = await requestHttp({ path: '/responses/array', port });
      const stringResponse = await requestHttp({ path: '/responses/string', port });
      const bytesResponse = await requestHttp({ path: '/responses/bytes', port });
      const bufferResponse = await requestHttp({ path: '/responses/buffer', port });
      const headerResponse = await requestHttp({ path: '/responses/headers', port });
      const cookieResponse = await requestHttp({ path: '/responses/cookies', port });
      const redirectResponse = await requestHttp({ path: '/responses/redirect', port });
      const errorResponse = await requestHttp({ path: '/responses/error', port });

      expect(objectResponse.statusCode).toBe(200);
      expect(objectResponse.headers.get('content-type')).toContain('application/json');
      expect(JSON.parse(objectResponse.body)).toEqual({ ok: true });
      expect(arrayResponse.statusCode).toBe(200);
      expect(arrayResponse.headers.get('content-type')).toContain('application/json');
      expect(JSON.parse(arrayResponse.body)).toEqual([{ ok: true }]);
      expect(stringResponse.headers.get('content-type')).toContain('text/plain');
      expect(stringResponse.body).toBe('plain');
      expect(bytesResponse.headers.get('content-type')).toContain('application/octet-stream');
      expect(bytesResponse.body).toBe('AB');
      expect(bufferResponse.headers.get('content-type')).toContain('application/octet-stream');
      expect(bufferResponse.body).toBe('CD');
      expect(headerResponse.statusCode).toBe(202);
      expect(headerResponse.headers.get('x-contract')).toBe('preserved');
      expect(JSON.parse(headerResponse.body)).toEqual({ ok: true });
      expect(cookieResponse.statusCode).toBe(200);
      expect(JSON.parse(cookieResponse.body)).toEqual({ ok: true });
      expect(cookieResponse.setCookieHeaders).toEqual([
        'session=alpha; Path=/; HttpOnly',
        'theme=dark; Path=/',
        'locale=en-US; Path=/',
      ]);
      expect(redirectResponse.statusCode).toBe(302);
      expect(redirectResponse.headers.get('location')).toBe('/responses/object');
      expect(errorResponse.statusCode).toBe(500);
      expect(JSON.parse(errorResponse.body)).toMatchObject({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
        },
      });
    } finally {
      await app.close();
    }
  });

  it.each([
    { middleware: false, path: '/lazy-response/headers' },
    { middleware: true, path: '/lazy-response/headers' },
    { middleware: false, path: '//lazy-response//headers' },
    { middleware: true, path: '//lazy-response//headers' },
  ])(
    'response snapshot: $path with middleware=$middleware -> retains eager normalization and native snapshots',
    async ({ middleware, path }) => {
      let snapshotReads = 0;
      const nativeMiddleware: RequestHandler = (_request, response, next) => {
        response.setHeader('x-snapshot', 'initial');
        response.setHeader('x-native-count', 42);
        response.setHeader('x-native-array', ['alpha', 'beta']);
        response.setHeader('x-remove', 'initial');
        response.setHeader('__proto__', 'native-header');
        response.setHeader('Set-Cookie', ['native=one; Path=/', 'native=two; Path=/']);
        const getHeaders = response.getHeaders.bind(response);
        response.getHeaders = () =>
          new Proxy(getHeaders(), {
            get(target, name, receiver) {
              if (typeof name === 'string') {
                snapshotReads += 1;
              }
              return Reflect.get(target, name, receiver);
            },
          });
        next();
      };

      @Controller('/lazy-response')
      class LazyResponseController {
        @Get('/headers')
        headers(_input: undefined, context: RequestContext) {
          const readsBefore = snapshotReads;
          const raw = context.response.raw as ExpressResponse;
          raw.setHeader('x-snapshot', 'later');
          raw.setHeader('x-native-count', 99);
          raw.setHeader('x-native-array', ['later']);
          context.response.setHeader('X-Fluo', 'written-before-read');
          const snapshot = context.response.headers;
          const readsAfterFirst = snapshotReads;
          const sameSnapshot = snapshot === context.response.headers;
          snapshot['X-Local'] = 'local';
          delete snapshot['x-remove'];
          context.response.setHeader('Set-Cookie', 'fluo=three; Path=/');

          return {
            array: snapshot['x-native-array'],
            cookies: snapshot['Set-Cookie'],
            count: snapshot['x-native-count'],
            fluo: snapshot['X-Fluo'],
            local: context.response.headers['X-Local'],
            ownProto: Object.hasOwn(snapshot, '__proto__') && snapshot.__proto__,
            readsAfterFirst,
            readsAfterRepeated: snapshotReads,
            readsBefore,
            removed: !Object.hasOwn(context.response.headers, 'x-remove'),
            sameSnapshot,
            snapshot: snapshot['x-snapshot'],
          };
        }
      }

      class AppModule {}
      defineModule(AppModule, { controllers: [LazyResponseController] });
      const adapter = createExpressAdapter({ host: '127.0.0.1', nativeMiddleware: [nativeMiddleware], port: 0 });
      const app = await FluoFactory.create(AppModule, {
        adapter,
        middleware: middleware
          ? [
              {
                async handle(context: MiddlewareContext, next: () => Promise<void>) {
                  context.response.setHeader('X-Middleware', 'full-path');
                  await next();
                },
              },
            ]
          : [],
      });

      try {
        await app.listen();

        const response = await requestHttp({ path, port: getBoundPort(adapter.getServer()) });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.readsBefore).toBeGreaterThan(0);
        expect(body.readsAfterFirst).toBe(body.readsBefore);
        expect(body.readsAfterRepeated).toBe(body.readsAfterFirst);
        expect(body).toMatchObject({
          array: ['alpha', 'beta'],
          cookies: ['native=one; Path=/', 'native=two; Path=/', 'fluo=three; Path=/'],
          count: '42',
          fluo: 'written-before-read',
          local: 'local',
          ownProto: 'native-header',
          removed: true,
          sameSnapshot: true,
          snapshot: 'initial',
        });
        expect(response.headers.get('x-snapshot')).toBe('later');
        expect(response.headers.get('x-native-count')).toBe('99');
        expect(response.headers.get('x-fluo')).toBe('written-before-read');
        expect(response.headers.get('x-local')).toBeNull();
        expect(response.setCookieHeaders).toEqual(['native=one; Path=/', 'native=two; Path=/', 'fluo=three; Path=/']);
        expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
        expect(response.headers.get('x-middleware')).toBe(middleware ? 'full-path' : null);
      } finally {
        await app.close();
      }
    },
  );

  it('response facade: replaced headers and repeated stream reads -> retains mutable identity and drain cleanup', async () => {
    const observations: Record<string, unknown> = {};

    @Controller('/response-facade')
    class ResponseFacadeController {
      @Get('/')
      async read(_input: undefined, context: RequestContext) {
        const originalHeaders = context.response.headers;
        const replacementHeaders: FrameworkResponse['headers'] = { ...originalHeaders, 'X-Replaced': 'record-only' };
        context.response.headers = replacementHeaders;
        context.response.setHeader('X-Updated', 'native');
        observations.headers = context.response.headers === replacementHeaders;
        observations.updated = replacementHeaders['X-Updated'];
        observations.original = originalHeaders['X-Updated'];
        const stream = context.response.stream;
        const raw = context.response.raw as ExpressResponse;
        if (!stream?.waitForDrain) {
          throw new Error('Express response did not expose stream drain support.');
        }
        observations.stream = stream === context.response.stream;
        const listenerCounts = ['drain', 'close', 'error'].map((event) => raw.listenerCount(event));
        const drainWait = stream.waitForDrain();
        raw.emit('drain');
        await waitForSettlement(drainWait);
        observations.listenerCounts = ['drain', 'close', 'error'].map((event) => raw.listenerCount(event));
        observations.originalListenerCounts = listenerCounts;
        context.response.stream = undefined;
        observations.disabled = context.response.stream === undefined;
        context.response.stream = stream;
        observations.restored = context.response.stream === stream;
        context.response.setHeader('Content-Type', 'text/plain');
        context.response.committed = true;
        stream.write('stream-body');
        stream.close();
        observations.closed = stream.closed;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [ResponseFacadeController] });
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();

      const response = await requestHttp({ path: '/response-facade', port: getBoundPort(adapter.getServer()) });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('stream-body');
      expect(response.headers.get('x-updated')).toBe('native');
      expect(response.headers.get('x-replaced')).toBeNull();
      expect(observations).toMatchObject({
        closed: true,
        disabled: true,
        headers: true,
        original: undefined,
        restored: true,
        stream: true,
        updated: 'native',
      });
      expect(observations.listenerCounts).toEqual(observations.originalListenerCounts);
    } finally {
      await app.close();
    }
  });

  it('preserves benchmark-style simple query and JSON body routes on the native request path', async () => {
    @Controller('/')
    class BenchmarkController {
      @Get('/query-one')
      readQuery(_input: undefined, context: RequestContext) {
        return {
          encoded: context.request.query.encoded,
          tag: context.request.query.tag,
        };
      }

      @Post('/body-one')
      readBody(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [BenchmarkController] });

    const app = await FluoFactory.create(AppModule, {
      adapter: createExpressAdapter({ host: '127.0.0.1', port: 0 }),
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const queryResponse = await requestHttp({
        method: 'GET',
        path: '/query-one?tag=one&tag=two&encoded=hello+world',
        port,
      });

      expect(queryResponse.statusCode).toBe(200);
      expect(JSON.parse(queryResponse.body)).toEqual({
        encoded: 'hello world',
        tag: ['one', 'two'],
      });

      const bodyResponse = await requestHttp({
        body: JSON.stringify({ ok: true, source: 'express' }),
        headers: {
          'content-type': 'application/json',
        },
        method: 'POST',
        path: '/body-one',
        port,
      });

      expect(bodyResponse.statusCode).toBe(201);
      expect(JSON.parse(bodyResponse.body)).toEqual({
        body: { ok: true, source: 'express' },
      });
    } finally {
      await app.close();
    }
  });

  it.each([
    {
      name: 'falls back to the URL for an undefined value',
      path: '/query-fallback/undefined?flag',
      key: 'flag',
      hostValue: undefined,
      expected: { flag: '' },
    },
    {
      name: 'falls back to the URL for a nested object',
      path: '/query-fallback/object?nested=1',
      key: 'nested',
      hostValue: { unsafe: 'true' },
      expected: { nested: '1' },
    },
    {
      name: 'reuses a simple string instead of parsing the URL',
      path: '/query-fallback/string?nested=1',
      key: 'nested',
      hostValue: 'host',
      expected: { nested: 'host' },
    },
  ])('Express host query: $name', async ({ expected, hostValue, key, path }) => {
    const readHostValue = vi.fn(() => hostValue);
    const nativeMiddleware: RequestHandler = (request, _response, next) => {
      const hostQuery = {
        get [key]() {
          return readHostValue();
        },
      };
      Object.defineProperty(request, 'query', { get: () => hostQuery });
      next();
    };

    @Controller('/query-fallback')
    class QueryFallbackController {
      @Get('/:kind')
      readQuery(_input: undefined, context: RequestContext) {
        return context.request.query;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [QueryFallbackController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      nativeMiddleware: [nativeMiddleware],
      port: 0,
    });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const response = await requestHttp({
        method: 'GET',
        path,
        port: getBoundPort(adapter.getServer()),
      });

      expect(response.statusCode).toBe(200);
      expect(readHostValue).toHaveBeenCalled();
      expect(JSON.parse(response.body)).toEqual(expected);
    } finally {
      await app.close();
    }
  });

  it('keeps the simple JSON fast path off Express json replacer serialization', async () => {
    @Controller('/serializer')
    class SerializerController {
      @Get('/object')
      getObject() {
        return { keep: 'generic-json-stringify' };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [SerializerController] });

    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 });
    const expressApp = Reflect.get(adapter, 'app') as ExpressJsonSettingsHost;
    let replacerCalls = 0;

    expressApp.set('json replacer', () => {
      replacerCalls += 1;
      return 'express-native-serializer';
    });

    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const port = getBoundPort((adapter as ExpressHttpApplicationAdapter).getServer());
      const response = await requestHttp({ path: '/serializer/object', port });

      expect(response.statusCode).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.body).toBe(JSON.stringify({ keep: 'generic-json-stringify' }));
      expect(replacerCalls).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('uses the runtime default port instead of process.env.PORT', async () => {
    const previousPort = process.env.PORT;
    process.env.PORT = '4321';

    try {
      const adapter = createExpressAdapter() as ExpressHttpApplicationAdapter;

      expect(adapter.getListenTarget().url).toBe('http://localhost:3000');
      await adapter.close();
    } finally {
      if (previousPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = previousPort;
      }
    }
  });

  it('does not fail when process.env.PORT is invalid', async () => {
    const previousPort = process.env.PORT;
    process.env.PORT = 'not-a-number';

    try {
      const adapter = createExpressAdapter() as ExpressHttpApplicationAdapter;

      expect(adapter.getListenTarget().url).toBe('http://localhost:3000');
      await adapter.close();
    } finally {
      if (previousPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = previousPort;
      }
    }
  });

  it('subscribes to a transport error before rejecting a stream drain wait', async () => {
    const drainSettled = createDeferred<void>();

    @Controller('/events')
    class EventsController {
      @Get('/')
      async stream(_input: undefined, context: RequestContext) {
        const stream = new SseResponse(context);
        const responseStream = context.response.stream;

        if (!responseStream?.onError || !responseStream.waitForDrain) {
          throw new Error('Express response stream did not expose waitForDrain().');
        }

        const rawResponse = context.response.raw;

        if (!isExpressResponse(rawResponse)) {
          throw new Error('Express response stream did not expose the raw response object.');
        }

        const failure = new Error('synthetic stream failure');
        const observedError = createDeferred<unknown>();
        const removeErrorListener = responseStream.onError((error) => {
          observedError.resolve(error);
        });
        const drainWait = responseStream.waitForDrain();
        rawResponse.emit('error', failure);

        try {
          await drainWait;
          throw new Error('Express response stream drain unexpectedly resolved after transport error.');
        } catch (error) {
          if (error !== failure) {
            throw error;
          }
        } finally {
          removeErrorListener?.();
        }

        if ((await observedError.promise) !== failure) {
          throw new Error('Express response stream lost the transport error.');
        }

        drainSettled.resolve();
        stream.close();

        return stream;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [EventsController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const response = await fetch(`http://127.0.0.1:${String(port)}/events`, {
        headers: { accept: 'text/event-stream' },
      });

      expect(response.status).toBe(200);
      await response.text();
      await expect(
        Promise.race([
          drainSettled.promise,
          new Promise<void>((_resolve, reject) => {
            setTimeout(() => {
              reject(new Error('Express response stream waitForDrain() did not settle after error.'));
            }, 2_000);
          }),
        ]),
      ).resolves.toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('exposes a server-backed realtime capability on the Express adapter', async () => {
    const adapter = createExpressAdapter() as ExpressHttpApplicationAdapter;

    try {
      expect(adapter.getRealtimeCapability()).toEqual({
        kind: 'server-backed',
        server: adapter.getServer(),
      });
    } finally {
      await adapter.close();
    }
  });

  it('preserves Buffer file payloads without preserving rawBody for multipart requests', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
          hasBufferFile: context.request.files?.every((file) => Buffer.isBuffer(file.buffer)) ?? false,
          hasRawBody: context.request.rawBody !== undefined,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      port: 0,
      rawBody: true,
    });
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const port = getBoundPort((adapter as ExpressHttpApplicationAdapter).getServer());

      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['hello'], { type: 'text/plain' }), 'payload.txt');

      const response = await fetch(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({
        body: { name: 'Ada' },
        fileCount: 1,
        hasBufferFile: true,
        hasRawBody: false,
      });
    } finally {
      await app.close();
    }
  });

  it('preserves a compatible duplicate-copy HTTP 413 multipart error', async () => {
    const duplicateCopyError = Object.create(
      Error.prototype,
      Object.getOwnPropertyDescriptors(
        new HttpException(413, 'Foreign multipart limit.', {
          code: 'FOREIGN_MULTIPART_LIMIT',
          details: [{ code: 'FOREIGN_MULTIPART_LIMIT', field: 'attachment', message: 'Foreign multipart limit.' }],
          meta: { limit: 7 },
        }),
      ),
    );
    const parseMultipart = vi.spyOn(runtimeWeb, 'parseMultipart').mockRejectedValue(duplicateCopyError);

    @Controller('/foreign-multipart-limit')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return context.request.body;
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [UploadController] });

    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const form = new FormData();
      form.set('attachment', new Blob(['contents'], { type: 'text/plain' }), 'attachment.txt');
      const response = await fetch(`${adapter.getListenTarget().url}/foreign-multipart-limit`, {
        body: form,
        method: 'POST',
      });

      expect(duplicateCopyError).not.toBeInstanceOf(HttpException);
      expect(duplicateCopyError).not.toBeInstanceOf(PayloadTooLargeException);
      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toEqual({
        error: {
          code: 'FOREIGN_MULTIPART_LIMIT',
          details: [{ code: 'FOREIGN_MULTIPART_LIMIT', field: 'attachment', message: 'Foreign multipart limit.' }],
          message: 'Foreign multipart limit.',
          meta: { limit: 7 },
          status: 413,
        },
      });
    } finally {
      parseMultipart.mockRestore();
      await app.close();
    }
  });

  it('defaults multipart.maxTotalSize to maxBodySize when no explicit multipart total is provided', async () => {
    @Controller('/uploads')
    class UploadController {
      @Post('/')
      upload(_input: undefined, context: RequestContext) {
        return {
          body: context.request.body,
          fileCount: context.request.files?.length ?? 0,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UploadController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      maxBodySize: 8,
      multipart: {
        maxFileSize: 1024,
      },
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const form = new FormData();
      form.set('name', 'Ada');
      form.set('payload', new Blob(['12345678'], { type: 'text/plain' }), 'payload.txt');

      const response = await fetch(`http://127.0.0.1:${String(port)}/uploads`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('accepts raw bodies at maxBodySize and rejects the first byte over the Express limit', async () => {
    @Controller('/body-limit')
    class BodyLimitController {
      @Post('/')
      echo(_input: undefined, context: RequestContext) {
        return context.request.body;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [BodyLimitController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      maxBodySize: 8,
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const boundaryResponse = await fetch(`http://127.0.0.1:${String(port)}/body-limit`, {
        body: '12345678',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });
      const overflowResponse = await fetch(`http://127.0.0.1:${String(port)}/body-limit`, {
        body: '123456789',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });

      expect(boundaryResponse.status).toBe(201);
      await expect(boundaryResponse.text()).resolves.toBe('12345678');
      expect(overflowResponse.status).toBe(413);
      await expect(overflowResponse.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the size limit.',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('treats maxBodySize zero as a valid zero-byte body limit', async () => {
    @Controller('/zero-body-limit')
    class ZeroBodyLimitController {
      @Post('/')
      echo(_input: undefined, context: RequestContext) {
        return { body: context.request.body ?? null };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ZeroBodyLimitController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      maxBodySize: 0,
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const emptyResponse = await fetch(`http://127.0.0.1:${String(port)}/zero-body-limit`, {
        body: '',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });
      const overflowResponse = await fetch(`http://127.0.0.1:${String(port)}/zero-body-limit`, {
        body: '1',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });

      expect(emptyResponse.status).toBe(201);
      await expect(emptyResponse.json()).resolves.toEqual({ body: null });
      expect(overflowResponse.status).toBe(413);
      await expect(overflowResponse.json()).resolves.toMatchObject({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('routes opted-in multipart parts without pre-buffering through Express dispatch', async () => {
    @Controller('/streaming-upload')
    class StreamingUploadController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        const parts = context.request.body as AsyncIterable<{
          kind: string;
          name: string;
          value?: string;
        }>;
        const first = await parts[Symbol.asyncIterator]().next();

        return first.done
          ? { streamed: false }
          : {
              name: first.value.name,
              streamed: first.value.kind === 'field',
              value: first.value.value,
            };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingUploadController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      multipart: { strategy: 'stream' },
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await fetch(`${adapter.getListenTarget().url}/streaming-upload`, {
        body: form,
        method: 'POST',
      });

      await expect(response.json()).resolves.toEqual({
        name: 'title',
        streamed: true,
        value: 'Ada',
      });
    } finally {
      await app.close();
    }
  });

  it('cancels an ignored native-route multipart parser exactly once', async () => {
    const sourceIterator = {
      async next(): Promise<IteratorResult<Uint8Array>> {
        throw new Error('The ignored multipart route must not pull its source.');
      },
      return: vi.fn(async (): Promise<IteratorResult<Uint8Array>> => ({ done: true, value: undefined })),
    };
    const parser = runtimeWeb.parseMultipartStream({
      headers: { 'content-type': 'multipart/form-data; boundary=fluo-native-cleanup' },
      method: 'POST',
      [Symbol.asyncIterator]() {
        return sourceIterator;
      },
      url: 'http://localhost/native-streaming-cleanup',
    });
    const parseMultipartStream = vi.spyOn(runtimeWeb, 'parseMultipartStream').mockReturnValue(parser);

    @Controller('/native-streaming-cleanup')
    class NativeStreamingCleanupController {
      @Post('/')
      upload() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [NativeStreamingCleanupController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      multipart: { strategy: 'stream' },
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    try {
      await app.listen();
      const form = new FormData();
      form.set('title', 'Ada');
      const response = await fetch(`${adapter.getListenTarget().url}/native-streaming-cleanup`, {
        body: form,
        method: 'POST',
      });

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(sourceIterator.return).toHaveBeenCalledOnce();
    } finally {
      parseMultipartStream.mockRestore();
      await app.close();
    }
  });

  it('cancels the active multipart file stream when the Express client disconnects', async () => {
    const fileStreamCancelled = createDeferred<void>();
    const parserReady = createDeferred<void>();
    const originalParseMultipartStream = runtimeWeb.parseMultipartStream;
    let frameworkSignal: AbortSignal | undefined;
    let parserSignal: AbortSignal | undefined;
    const parseMultipartStream = vi.spyOn(runtimeWeb, 'parseMultipartStream').mockImplementation((request, options) => {
      if (!(request instanceof Request)) {
        parserSignal = request.signal;
      }

      return originalParseMultipartStream(request, options);
    });

    @Controller('/streaming-abort')
    class StreamingAbortController {
      @Post('/')
      async upload(_input: undefined, context: RequestContext) {
        frameworkSignal = context.request.signal;
        const parts = context.request.body as AsyncIterable<{
          kind: string;
          stream?: ReadableStream<Uint8Array>;
        }>;
        const first = await parts[Symbol.asyncIterator]().next();

        if (first.done || first.value.kind !== 'file' || !first.value.stream) {
          throw new Error('Expected an active multipart file part.');
        }

        const reader = first.value.stream.getReader();
        context.request.signal?.addEventListener(
          'abort',
          () => {
            void reader.read().then(
              () =>
                fileStreamCancelled.reject(new Error('Expected the active file stream to reject after disconnect.')),
              () => fileStreamCancelled.resolve(),
            );
          },
          { once: true },
        );
        parserReady.resolve();
        await fileStreamCancelled.promise;

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [StreamingAbortController] });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      multipart: { strategy: 'stream' },
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });
    let request: ReturnType<typeof httpRequest> | undefined;

    try {
      await app.listen();
      const target = new URL(adapter.getListenTarget().url);
      request = httpRequest({
        headers: {
          'content-type': 'multipart/form-data; boundary=fluo-express-disconnect',
          'transfer-encoding': 'chunked',
        },
        host: target.hostname,
        method: 'POST',
        path: '/streaming-abort',
        port: Number(target.port),
      });
      request.on('error', () => {});
      request.write(
        '--fluo-express-disconnect\r\ncontent-disposition: form-data; name="file"; filename="file.txt"\r\n\r\n',
      );
      await parserReady.promise;
      request.destroy();

      await expect(fileStreamCancelled.promise).resolves.toBeUndefined();
      expect(parserSignal).toBe(frameworkSignal);
      expect(parserSignal?.aborted).toBe(true);
    } finally {
      request?.destroy();
      try {
        await app.close();
      } finally {
        parseMultipartStream.mockRestore();
      }
    }
  });

  it('accepts a cors string and merges framework defaults', async () => {
    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, { controllers: [PingController] });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: 'https://my-frontend.com',
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await fetch(`http://127.0.0.1:${String(port)}/ping`, {
        headers: { origin: 'https://my-frontend.com' },
      });

      expect(response.headers.get('access-control-allow-origin')).toBe('https://my-frontend.com');
      expect(response.headers.get('access-control-allow-headers')).toContain('Authorization');
      expect(response.headers.get('access-control-expose-headers')).toContain('X-Request-Id');
    } finally {
      await app.close();
    }
  });

  it('reports the configured host in startup logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const stdoutIsTTYDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
    let app: Application | undefined;

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    try {
      app = await runExpressApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        port: 0,
      });
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await fetch(`http://127.0.0.1:${String(port)}/health`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(
        log.mock.calls.some(([message]) => String(message).includes(`Listening on http://127.0.0.1:${String(port)}`)),
      ).toBe(true);
      expect(log.mock.calls.some(([message]) => String(message).includes('\u001b['))).toBe(true);
    } finally {
      try {
        await app?.close();
      } finally {
        if (stdoutIsTTYDescriptor) {
          Object.defineProperty(process.stdout, 'isTTY', stdoutIsTTYDescriptor);
        } else {
          Reflect.deleteProperty(process.stdout, 'isTTY');
        }

        log.mockRestore();
      }
    }
  });

  it('removes registered shutdown signal listeners after close', async () => {
    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const signal = 'SIGTERM' as const;
    const listenersBefore = new Set(process.listeners(signal));
    const app = await runExpressApplication(AppModule, {
      cors: false,
      port: 0,
      shutdownSignals: [signal],
    });

    const registeredListeners = process.listeners(signal).filter((listener) => !listenersBefore.has(listener));

    try {
      expect(registeredListeners.length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }

    for (const listener of registeredListeners) {
      expect(process.listeners(signal)).not.toContain(listener);
    }
  });

  it('does not leak global-prefix path rewrites to request observers', async () => {
    const observedPaths: string[] = [];

    class PathObserver {
      onRequestFinish(context: { requestContext: { request: FrameworkRequest } }) {
        observedPaths.push(context.requestContext.request.path);
      }
    }

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      globalPrefix: '/api',
      observers: [new PathObserver()],
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await fetch(`http://127.0.0.1:${String(port)}/api/app/info`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true, route: 'app-info' });
      expect(observedPaths).toEqual(['/api/app/info']);
    } finally {
      await app.close();
    }
  });

  it('applies a global prefix to runtime-owned paths by default', async () => {
    const healthModule = HealthModule.forRoot();

    @Controller('/app')
    class AppController {
      @Get('/info')
      getInfo() {
        return { ok: true, route: 'app-info' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AppController],
      imports: [healthModule],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      globalPrefix: '/api',
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const [prefixedApp, prefixedHealth, health] = await Promise.all([
        fetch(`http://127.0.0.1:${String(port)}/api/app/info`),
        fetch(`http://127.0.0.1:${String(port)}/api/health`),
        fetch(`http://127.0.0.1:${String(port)}/health`),
      ]);

      expect(prefixedApp.status).toBe(200);
      await expect(prefixedApp.json()).resolves.toEqual({ ok: true, route: 'app-info' });
      expect(prefixedHealth.status).toBe(200);
      await expect(prefixedHealth.json()).resolves.toEqual({ status: 'ok' });
      expect(health.status).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('registers native Express router routes while preserving fluo matching, versioning, lifecycle, and fallback semantics', async () => {
    const lifecycle: string[] = [];

    const appMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push(`middleware:before:${context.request.method}`);
        await next();
        lifecycle.push(`middleware:after:${context.request.method}`);
      },
    };

    const guard = {
      canActivate(context: GuardContext) {
        lifecycle.push(`guard:${context.handler.route.path}:${context.requestContext.request.params.id ?? '-'}`);
        return true;
      },
    };

    const interceptor = {
      async intercept(context: InterceptorContext, next: CallHandler) {
        lifecycle.push(`interceptor:before:${context.handler.route.path}`);
        const result = await next.handle();
        lifecycle.push(`interceptor:after:${context.handler.route.path}`);
        return result;
      },
    };

    const observer: RequestObserver = {
      onHandlerMatched(context: RequestObservationContext) {
        lifecycle.push(`observer:matched:${context.handler?.route.method}:${context.handler?.route.path}`);
      },
      onRequestError(_context: RequestObservationContext, error: unknown) {
        lifecycle.push(`observer:error:${error instanceof Error ? error.message : String(error)}`);
      },
      onRequestFinish(context: RequestObservationContext) {
        lifecycle.push(`observer:finish:${context.requestContext.request.method}`);
      },
      onRequestStart(context: RequestObservationContext) {
        lifecycle.push(`observer:start:${context.requestContext.request.method}`);
      },
      onRequestSuccess(_context: RequestObservationContext, value: unknown) {
        lifecycle.push(
          `observer:success:${typeof value === 'object' && value && 'route' in value ? String((value as { route: string }).route) : typeof value}`,
        );
      },
    };

    @Controller('/users')
    class UsersController {
      @Get('/:id')
      @UseGuards(guard)
      @UseInterceptors(interceptor)
      getUser(_input: undefined, context: RequestContext) {
        const queryTag = context.request.query.tag;

        return {
          id: context.request.params.id,
          queryTag,
          route: 'user',
        };
      }
    }

    @Controller('/versions')
    class VersionedController {
      @Get('/')
      @Version('1')
      v1() {
        return { route: 'version', version: '1' };
      }

      @Get('/')
      latest() {
        return { route: 'version', version: 'latest' };
      }
    }

    @Controller('/errors')
    class ErrorsController {
      @Get('/')
      explode() {
        throw new Error('native route boom');
      }
    }

    @Controller('/fallback')
    class FallbackController {
      @All('/')
      handle(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'all' };
      }
    }

    @Controller('/custom-fallback')
    class CustomFallbackController {
      @Query('/query')
      query(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'query' };
      }

      @Route('PURGE', '/purge')
      purge(_input: undefined, context: RequestContext) {
        return { method: context.request.method, route: 'purge' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [
        UsersController,
        VersionedController,
        ErrorsController,
        FallbackController,
        CustomFallbackController,
      ],
    });

    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, {
      adapter,
      middleware: [appMiddleware],
      observers: [observer],
      versioning: {
        header: 'x-api-version',
        type: VersioningType.HEADER,
      },
    });

    try {
      await app.listen();
      const port = getBoundPort(adapter.getServer());
      const router = Reflect.get(adapter, 'router');
      const nativeRoutes = (
        Reflect.get(router, '__fluoNativeRoutes') as Array<{ methods: string[]; path: string }>
      ).flatMap((route) => route.methods.map((method) => `${method}:${route.path}`));

      expect(nativeRoutes).toContain('GET:/users/:id');
      expect(nativeRoutes).not.toContain('GET:/versions');
      expect(nativeRoutes).toContain('GET:/errors');
      expect(nativeRoutes).not.toContain('PATCH:/fallback');
      expect(nativeRoutes).not.toContain('QUERY:/custom-fallback/query');
      expect(nativeRoutes).not.toContain('PURGE:/custom-fallback/purge');

      lifecycle.length = 0;
      const userResponse = await requestHttp({
        method: 'GET',
        path: '/users///123/?tag=a&tag=b',
        port,
      });

      expect(userResponse.statusCode).toBe(200);
      expect(JSON.parse(userResponse.body)).toEqual({
        id: '123',
        queryTag: ['a', 'b'],
        route: 'user',
      });
      expect(lifecycle).toContain('observer:matched:GET:/users/:id');
      expect(lifecycle).toContain('guard:/users/:id:123');
      expect(lifecycle).toContain('interceptor:before:/users/:id');
      expect(lifecycle).toContain('interceptor:after:/users/:id');
      expect(lifecycle).toContain('observer:success:user');
      expect(lifecycle.indexOf('observer:start:GET')).toBeLessThan(lifecycle.indexOf('middleware:before:GET'));
      expect(lifecycle.indexOf('middleware:before:GET')).toBeLessThan(
        lifecycle.indexOf('observer:matched:GET:/users/:id'),
      );
      expect(lifecycle.indexOf('observer:matched:GET:/users/:id')).toBeLessThan(
        lifecycle.indexOf('guard:/users/:id:123'),
      );
      expect(lifecycle.indexOf('guard:/users/:id:123')).toBeLessThan(
        lifecycle.indexOf('interceptor:before:/users/:id'),
      );
      expect(lifecycle.indexOf('interceptor:before:/users/:id')).toBeLessThan(
        lifecycle.indexOf('interceptor:after:/users/:id'),
      );
      expect(lifecycle.indexOf('interceptor:after:/users/:id')).toBeLessThan(lifecycle.indexOf('middleware:after:GET'));
      expect(lifecycle.indexOf('middleware:after:GET')).toBeLessThan(lifecycle.indexOf('observer:success:user'));
      expect(lifecycle.indexOf('observer:success:user')).toBeLessThan(lifecycle.indexOf('observer:finish:GET'));

      const versionedResponse = await requestHttp({
        headers: { 'x-api-version': '1' },
        method: 'GET',
        path: '/versions/',
        port,
      });
      expect(versionedResponse.statusCode).toBe(200);
      expect(JSON.parse(versionedResponse.body)).toEqual({ route: 'version', version: '1' });

      const unversionedResponse = await requestHttp({
        method: 'GET',
        path: '/versions',
        port,
      });
      expect(unversionedResponse.statusCode).toBe(200);
      expect(JSON.parse(unversionedResponse.body)).toEqual({ route: 'version', version: 'latest' });

      const allResponse = await requestHttp({
        method: 'PATCH',
        path: '/fallback',
        port,
      });
      expect(allResponse.statusCode).toBe(200);
      expect(JSON.parse(allResponse.body)).toEqual({ method: 'PATCH', route: 'all' });

      const [queryResponse, purgeResponse] = await Promise.all([
        requestHttp({ method: 'QUERY', path: '/custom-fallback/query', port }),
        requestHttp({ method: 'PURGE', path: '/custom-fallback/purge', port }),
      ]);
      expect(queryResponse.statusCode).toBe(200);
      expect(purgeResponse.statusCode).toBe(200);
      expect(JSON.parse(queryResponse.body)).toEqual({ method: 'QUERY', route: 'query' });
      expect(JSON.parse(purgeResponse.body)).toEqual({ method: 'PURGE', route: 'purge' });

      const optionsFallbackResponse = await requestHttp({
        method: 'OPTIONS',
        path: '/fallback',
        port,
      });
      expect(optionsFallbackResponse.statusCode).toBe(200);
      expect(optionsFallbackResponse.headers.get('allow')).toBeNull();
      expect(JSON.parse(optionsFallbackResponse.body)).toEqual({ method: 'OPTIONS', route: 'all' });

      const unsupportedOptionsResponse = await requestHttp({
        method: 'OPTIONS',
        path: '/users/123',
        port,
      });
      expect(unsupportedOptionsResponse.statusCode).toBe(404);
      expect(unsupportedOptionsResponse.headers.get('allow')).toBeNull();
      expect(JSON.parse(unsupportedOptionsResponse.body)).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'No handler registered for OPTIONS /users/123.',
          status: 404,
        },
      });

      lifecycle.length = 0;
      const errorResponse = await requestHttp({
        method: 'GET',
        path: '/errors',
        port,
      });
      expect(errorResponse.statusCode).toBe(500);
      expect(JSON.parse(errorResponse.body)).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error.',
          status: 500,
        },
      });
      expect(lifecycle).toContain('observer:error:native route boom');
      expect(lifecycle.indexOf('observer:start:GET')).toBeLessThan(lifecycle.indexOf('middleware:before:GET'));
      expect(lifecycle.indexOf('middleware:before:GET')).toBeLessThan(
        lifecycle.indexOf('observer:matched:GET:/errors'),
      );
      expect(lifecycle.indexOf('observer:matched:GET:/errors')).toBeLessThan(
        lifecycle.indexOf('observer:error:native route boom'),
      );
      expect(lifecycle.indexOf('observer:error:native route boom')).toBeLessThan(
        lifecycle.indexOf('observer:finish:GET'),
      );
      expect(lifecycle).not.toContain('observer:success:object');

      const missingResponse = await requestHttp({
        method: 'GET',
        path: '/missing',
        port,
      });
      expect(missingResponse.statusCode).toBe(404);
      expect(JSON.parse(missingResponse.body)).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'No handler registered for GET /missing.',
          status: 404,
        },
      });
    } finally {
      await app.close();
    }
  });

  it('falls back to dispatcher-only routing for overlapping same-shape param routes and ALL handlers', async () => {
    @Controller('/matches')
    class MatchesController {
      @Get('/:id')
      firstMatch(_input: undefined, context: RequestContext) {
        return {
          paramName: 'id',
          route: 'first',
          value: context.request.params.id,
        };
      }

      @Get('/:slug')
      secondMatch(_input: undefined, context: RequestContext) {
        return {
          paramName: 'slug',
          route: 'second',
          value: context.request.params.slug,
        };
      }
    }

    @Controller('/catch-all')
    class CatchAllController {
      @All('/:slug')
      catchAll(_input: undefined, context: RequestContext) {
        return {
          method: context.request.method,
          route: 'all',
          slug: context.request.params.slug,
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [MatchesController, CatchAllController],
    });

    const adapter = createExpressAdapter({
      host: '127.0.0.1',
      port: 0,
    }) as ExpressHttpApplicationAdapter;
    const app = await FluoFactory.create(AppModule, { adapter });

    await app.listen();

    try {
      const listenTarget = adapter.getListenTarget();
      const router = Reflect.get(adapter, 'router');
      const nativeRoutes = (
        Reflect.get(router, '__fluoNativeRoutes') as Array<{ methods: string[]; path: string }>
      ).flatMap((route) => route.methods.map((method) => `${method}:${route.path}`));

      expect(nativeRoutes).not.toContain('GET:/matches/:id');
      expect(nativeRoutes).not.toContain('GET:/matches/:slug');
      expect(nativeRoutes).not.toContain('PATCH:/catch-all/:slug');

      const [shapeConflictResponse, fallbackResponse, optionsFallbackResponse] = await Promise.all([
        fetch(new URL('/matches/42', listenTarget.url), {
          method: 'GET',
        }),
        fetch(new URL('/catch-all/fallback-check', listenTarget.url), {
          method: 'PATCH',
        }),
        fetch(new URL('/catch-all/fallback-check', listenTarget.url), {
          method: 'OPTIONS',
        }),
      ]);

      expect(shapeConflictResponse.status).toBe(200);
      expect(await shapeConflictResponse.json()).toEqual({
        paramName: 'id',
        route: 'first',
        value: '42',
      });

      expect(fallbackResponse.status).toBe(200);
      expect(await fallbackResponse.json()).toEqual({
        method: 'PATCH',
        route: 'all',
        slug: 'fallback-check',
      });

      expect(optionsFallbackResponse.status).toBe(200);
      expect(optionsFallbackResponse.headers.get('allow')).toBeNull();
      expect(await optionsFallbackResponse.json()).toEqual({
        method: 'OPTIONS',
        route: 'all',
        slug: 'fallback-check',
      });
    } finally {
      await app.close();
    }
  });

  it('hands safe native Express routes to the dispatcher without rematching', async () => {
    @Controller('/native')
    class NativeController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NativeController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Express native handoff should bypass handlerMapping.match');
        }),
      },
      rootContainer: root,
    });
    const nativeDispatch = vi.spyOn(dispatcher, 'dispatchNativeRoute');
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(dispatcher);
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native/123',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ id: '123' });
      expect(nativeDispatch).toHaveBeenCalledTimes(1);
      expect(nativeDispatch).toHaveBeenCalledWith(
        expect.objectContaining({ params: { id: '123' } }),
        expect.objectContaining({ path: '/native/123' }),
        expect.any(Object),
      );
    } finally {
      await adapter.close();
    }
  });

  it('keeps duplicate listen() idempotent without replacing the live dispatcher', async () => {
    const firstDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
        await response.send({ dispatcher: 'second' });
      },
    };
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(firstDispatcher);
      const port = getBoundPort(adapter.getServer());
      await adapter.listen(secondDispatcher);

      const response = await requestHttp({
        method: 'GET',
        path: '/duplicate-listen',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ dispatcher: 'first' });
    } finally {
      await adapter.close();
    }
  });

  it('refreshes native route descriptors when the adapter is reused after close', async () => {
    @Controller('/reuse')
    class FirstController {
      @Get('/:id')
      getFirst(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'first' };
      }

      @Get('/removed/:id')
      getRemoved(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'removed' };
      }
    }

    @Controller('/reuse')
    class SecondController {
      @Get('/:id')
      getSecond(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'second' };
      }
    }

    const firstRoot = new Container().register(FirstController);
    const firstMapping = createHandlerMapping([{ controllerToken: FirstController }]);
    const firstDispatcher = createDispatcher({
      handlerMapping: firstMapping,
      rootContainer: firstRoot,
    });
    const secondRoot = new Container().register(SecondController);
    const secondMapping = createHandlerMapping([{ controllerToken: SecondController }]);
    const secondDispatcher = createDispatcher({
      handlerMapping: secondMapping,
      rootContainer: secondRoot,
    });
    const firstDispatch = vi.spyOn(firstDispatcher, 'dispatch');
    const firstNativeDispatch = vi.spyOn(firstDispatcher, 'dispatchNativeRoute');
    const secondDispatch = vi.spyOn(secondDispatcher, 'dispatch');
    const secondNativeDispatch = vi.spyOn(secondDispatcher, 'dispatchNativeRoute');
    const secondDescribeRoutes = vi.spyOn(secondDispatcher, 'describeRoutes');
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(firstDispatcher);
      const firstPort = getBoundPort(adapter.getServer());
      const router = Reflect.get(adapter, 'router') as Router;
      const [sharedLayer, removedLayer] = router.stack;
      expect(router.stack).toHaveLength(2);

      const firstResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/one',
        port: firstPort,
      });

      expect(firstResponse.statusCode).toBe(200);
      expect(JSON.parse(firstResponse.body)).toEqual({ id: 'one', route: 'first' });

      const firstRemovedResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/removed/one',
        port: firstPort,
      });
      expect(firstRemovedResponse.statusCode).toBe(200);
      expect(JSON.parse(firstRemovedResponse.body)).toEqual({ id: 'one', route: 'removed' });

      await adapter.close();
      expect(Reflect.get(adapter, 'nativeRouteDescriptors')).toStrictEqual(new Map());
      expect(Reflect.get(router, '__fluoNativeRoutes')).toStrictEqual([
        { methods: ['GET'], path: '/reuse/:id' },
        { methods: ['GET'], path: '/reuse/removed/:id' },
      ]);
      firstDispatch.mockClear();
      firstNativeDispatch.mockClear();

      await adapter.listen(secondDispatcher);
      const secondPort = getBoundPort(adapter.getServer());
      expect(Reflect.get(adapter, 'router')).toBe(router);
      expect(router.stack).toHaveLength(2);
      expect(router.stack[0]).toBe(sharedLayer);
      expect(router.stack[1]).toBe(removedLayer);
      const secondResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/two',
        port: secondPort,
      });

      expect(secondResponse.statusCode).toBe(200);
      expect(JSON.parse(secondResponse.body)).toEqual({ id: 'two', route: 'second' });
      expect(secondNativeDispatch).toHaveBeenCalledTimes(1);
      expect(secondNativeDispatch.mock.calls[0]?.[0].descriptor).toBe(secondDescribeRoutes.mock.results[0]?.value?.[0]);
      expect(secondDispatch).not.toHaveBeenCalled();

      const removedResponse = await requestHttp({
        method: 'GET',
        path: '/reuse/removed/two',
        port: secondPort,
      });
      expect(removedResponse.statusCode).toBe(404);
      expect(secondDispatch).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ method: 'GET', path: '/reuse/removed/two' }),
        expect.any(Object),
      );
      expect(secondNativeDispatch).toHaveBeenCalledTimes(1);
      expect(firstDispatch).not.toHaveBeenCalled();
      expect(firstNativeDispatch).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('falls back to the current dispatcher when reuse changes the native route graph', async () => {
    @Controller('/first')
    class FirstController {
      @Get('/:id')
      getFirst(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'first' };
      }
    }

    @Controller('/second')
    class SecondController {
      @Get('/:id')
      getSecond(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'second' };
      }
    }

    const firstRoot = new Container().register(FirstController);
    const firstDispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: FirstController }]),
      rootContainer: firstRoot,
    });
    const secondRoot = new Container().register(SecondController);
    const secondDispatcher = createDispatcher({
      handlerMapping: createHandlerMapping([{ controllerToken: SecondController }]),
      rootContainer: secondRoot,
    });
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    await adapter.listen(firstDispatcher);
    await adapter.close();
    await adapter.listen(secondDispatcher);
    const port = getBoundPort(adapter.getServer());

    try {
      const staleResponse = await requestHttp({
        method: 'GET',
        path: '/first/one',
        port,
      });
      const currentResponse = await requestHttp({
        method: 'GET',
        path: '/second/two',
        port,
      });

      expect(staleResponse.statusCode).toBe(404);
      expect(currentResponse.statusCode).toBe(200);
      expect(JSON.parse(currentResponse.body)).toEqual({ id: 'two', route: 'second' });
    } finally {
      await adapter.close();
    }
  });

  it('keeps normalization-sensitive native route requests on the full dispatcher path', async () => {
    @Controller('/normalization')
    class NormalizationController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id };
      }
    }

    const root = new Container().register(NormalizationController);
    const baseMapping = createHandlerMapping([{ controllerToken: NormalizationController }]);
    const match = vi.spyOn(baseMapping, 'match');
    const dispatcher = createDispatcher({
      handlerMapping: baseMapping,
      rootContainer: root,
    });
    const nativeDispatch = vi.spyOn(dispatcher, 'dispatchNativeRoute');
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(dispatcher);
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/normalization///123/',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ id: '123' });
      expect(nativeDispatch).not.toHaveBeenCalled();
      expect(match).toHaveBeenCalled();
    } finally {
      await adapter.close();
    }
  });

  it('falls back to full dispatch when native Express routes are not fast-path executable', async () => {
    @Controller('/native-fallback')
    class NativeFallbackController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'fallback' };
      }
    }

    const root = new Container().register(NativeFallbackController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeFallbackController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Express native fallback should reuse framework handoff before rematching.');
        }),
      },
      rootContainer: root,
    });
    const nativeDispatch = vi.fn(async () => false);
    dispatcher.dispatchNativeRoute = nativeDispatch;
    const fullDispatch = vi.spyOn(dispatcher, 'dispatch');
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(dispatcher);
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-fallback/abc',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ id: 'abc', route: 'fallback' });
      expect(nativeDispatch).toHaveBeenCalledTimes(1);
      expect(fullDispatch).toHaveBeenCalledTimes(1);
    } finally {
      await adapter.close();
    }
  });

  it('rematches a native Express handoff when middleware rewrites the framework path', async () => {
    const lifecycle: string[] = [];
    const rewriteMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push(`middleware:${context.request.path}`);

        if (context.request.path === '/rewrite-source/42') {
          context.request.path = '/rewrite-target/42';
          context.request.url = '/rewrite-target/42';
        }

        await next();
      },
    };

    @Controller('/rewrite-source')
    class RewriteSourceController {
      @Get('/:id')
      source(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'source' };
      }
    }

    @Controller('/rewrite-target')
    class RewriteTargetController {
      @Get('/:id')
      target(_input: undefined, context: RequestContext) {
        lifecycle.push(`target:${context.request.params.id}`);
        return { id: context.request.params.id, path: context.request.path, route: 'target' };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RewriteSourceController, RewriteTargetController],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter: createExpressAdapter({ host: '127.0.0.1', port: 0 }),
      middleware: [rewriteMiddleware],
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );
      const response = await requestHttp({
        method: 'GET',
        path: '/rewrite-source/42',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        id: '42',
        path: '/rewrite-target/42',
        route: 'target',
      });
      expect(lifecycle).toEqual(['middleware:/rewrite-source/42', 'target:42']);
    } finally {
      await app.close();
    }
  });

  it('rematches a native Express handoff when middleware rewrites the framework method and path', async () => {
    const lifecycle: string[] = [];
    const rewriteMiddleware = {
      async handle(context: MiddlewareContext, next: () => Promise<void>) {
        lifecycle.push(`middleware:${context.request.method}:${context.request.path}`);

        if (context.request.method === 'GET' && context.request.path === '/rewrite-method-source/42') {
          context.request.method = 'POST';
          context.request.path = '/rewrite-method-target/42';
          context.request.url = '/rewrite-method-target/42';
        }

        await next();
      },
    };

    @Controller('/rewrite-method-source')
    class RewriteMethodSourceController {
      @Get('/:id')
      source(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'source' };
      }
    }

    @Controller('/rewrite-method-target')
    class RewriteMethodTargetController {
      @Post('/:id')
      target(_input: undefined, context: RequestContext) {
        lifecycle.push(`target:${context.request.method}:${context.request.params.id}`);

        return {
          id: context.request.params.id,
          method: context.request.method,
          path: context.request.path,
          route: 'target',
        };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [RewriteMethodSourceController, RewriteMethodTargetController],
    });

    const app = await FluoFactory.create(AppModule, {
      adapter: createExpressAdapter({ host: '127.0.0.1', port: 0 }),
      middleware: [rewriteMiddleware],
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await requestHttp({
        method: 'GET',
        path: '/rewrite-method-source/42',
        port,
      });

      expect(response.statusCode).toBe(201);
      expect(JSON.parse(response.body)).toEqual({
        id: '42',
        method: 'POST',
        path: '/rewrite-method-target/42',
        route: 'target',
      });
      expect(lifecycle).toEqual(['middleware:GET:/rewrite-method-source/42', 'target:POST:42']);
    } finally {
      await app.close();
    }
  });

  it('preserves raw handoff fallback when dispatchers do not expose native route dispatch', async () => {
    @Controller('/native-legacy')
    class NativeLegacyController {
      @Get('/:id')
      getById(_input: undefined, context: RequestContext) {
        return { id: context.request.params.id, route: 'legacy' };
      }
    }

    const root = new Container().register(NativeLegacyController);
    const baseMapping = createHandlerMapping([{ controllerToken: NativeLegacyController }]);
    const dispatcher = createDispatcher({
      handlerMapping: {
        descriptors: baseMapping.descriptors,
        match: vi.fn(() => {
          throw new Error('Express legacy native fallback should reuse raw handoff before rematching.');
        }),
      },
      rootContainer: root,
    });
    dispatcher.dispatchNativeRoute = undefined;
    const fullDispatch = vi.spyOn(dispatcher, 'dispatch');
    const adapter = createExpressAdapter({ host: '127.0.0.1', port: 0 }) as ExpressHttpApplicationAdapter;

    try {
      await adapter.listen(dispatcher);
      const port = getBoundPort(adapter.getServer());
      const response = await requestHttp({
        method: 'GET',
        path: '/native-legacy/xyz',
        port,
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ id: 'xyz', route: 'legacy' });
      expect(fullDispatch).toHaveBeenCalledTimes(1);
    } finally {
      await adapter.close();
    }
  });

  it('supports https startup and reports the https listen URL', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let app: Application | undefined;

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    try {
      app = await runExpressApplication(AppModule, {
        cors: false,
        host: '127.0.0.1',
        https: {
          cert: TEST_TLS_CERTIFICATE,
          key: TEST_TLS_PRIVATE_KEY,
        },
        port: 0,
      });
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await requestHttps(`https://127.0.0.1:${String(port)}/health`);

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ ok: true });
      expect(
        log.mock.calls.some(([message]) => String(message).includes(`Listening on https://127.0.0.1:${String(port)}`)),
      ).toBe(true);
    } finally {
      try {
        await app?.close();
      } finally {
        log.mockRestore();
      }
    }
  });

  it('keeps dispatcher until express close settles even when close() times out', async () => {
    const adapter = new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const dispatcher = {
      async dispatch() {},
    };
    const deferred = createDeferred<void>();
    let closeCallCount = 0;
    const server = {
      close(callback: (error?: Error | null) => void) {
        closeCallCount += 1;
        void deferred.promise.then(() => {
          callback(undefined);
        });
        return this;
      },
      listening: true,
    } as unknown as ReturnType<typeof createHttpServer>;

    Reflect.set(adapter, 'server', server);
    Reflect.set(adapter, 'dispatcher', dispatcher);

    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);

    expect(closeCallCount).toBe(1);
    expect(Reflect.get(adapter, 'dispatcher')).toBe(dispatcher);
    const closeInFlight: Promise<void> = Reflect.get(adapter, 'closeInFlight');

    deferred.resolve();
    await waitForSettlement(closeInFlight);

    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
  });

  it('reuses the same express close lifecycle for concurrent close() calls', async () => {
    const adapter = new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const deferred = createDeferred<void>();
    let closeCallCount = 0;
    const server = {
      close(callback: (error?: Error | null) => void) {
        closeCallCount += 1;
        void deferred.promise.then(() => {
          callback(undefined);
        });
        return this;
      },
      listening: true,
    } as unknown as ReturnType<typeof createHttpServer>;

    Reflect.set(adapter, 'server', server);
    Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

    const firstClose = adapter.close();
    Reflect.set(server, 'listening', false);
    const secondClose = adapter.close();

    expect(Reflect.get(adapter, 'dispatcher')).toBeDefined();

    deferred.resolve();

    await Promise.all([firstClose, secondClose]);

    expect(closeCallCount).toBe(1);
    expect(Reflect.get(adapter, 'dispatcher')).toBeUndefined();
  });

  it('fails close() when the express server does not stop within the shutdown timeout', async () => {
    const adapter = new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const server = {
      close(_callback: (error?: Error | null) => void) {
        return this;
      },
      listening: true,
    } as unknown as ReturnType<typeof createHttpServer>;

    Reflect.set(adapter, 'server', server);
    Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

    await expect(adapter.close()).rejects.toThrow(/shutdown timeout/i);
  });

  it('force-closes active connections after the shutdown timeout', async () => {
    vi.useFakeTimers();

    try {
      const adapter = new ExpressHttpApplicationAdapter(
        3000,
        undefined,
        150,
        20,
        undefined,
        undefined,
        1024,
        false,
        20,
      );
      let closeCallback: ((error?: Error | null) => void) | undefined;
      const closeAllConnections = vi.fn(() => {
        closeCallback?.(undefined);
      });
      const server = {
        close(callback: (error?: Error | null) => void) {
          closeCallback = callback;
          return this;
        },
        closeAllConnections,
        closeIdleConnections: vi.fn(),
        listening: true,
      } as unknown as ReturnType<typeof createHttpServer>;

      Reflect.set(adapter, 'server', server);
      Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

      const closePromise = adapter.close();

      await vi.advanceTimersByTimeAsync(20);
      await closePromise;

      expect(closeAllConnections).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drains idle keep-alive connections during normal shutdown without force-closing active sockets', async () => {
    const adapter = new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 20);
    const closeIdleConnections = vi.fn();
    const closeAllConnections = vi.fn();
    const server = {
      close(callback: (error?: Error | null) => void) {
        callback(undefined);
        return this;
      },
      closeAllConnections,
      closeIdleConnections,
      listening: true,
    } as unknown as ReturnType<typeof createHttpServer>;

    Reflect.set(adapter, 'server', server);
    Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

    await adapter.close();

    expect(closeIdleConnections).toHaveBeenCalledTimes(1);
    expect(closeAllConnections).not.toHaveBeenCalled();
  });

  it('treats shutdownTimeoutMs zero as an immediate force-close timeout', async () => {
    vi.useFakeTimers();

    try {
      const adapter = new ExpressHttpApplicationAdapter(3000, undefined, 150, 20, undefined, undefined, 1024, false, 0);
      let closeCallback: ((error?: Error | null) => void) | undefined;
      const closeAllConnections = vi.fn();
      const server = {
        close(callback: (error?: Error | null) => void) {
          closeCallback = callback;
          return this;
        },
        closeAllConnections,
        closeIdleConnections: vi.fn(),
        listening: true,
      } as unknown as ReturnType<typeof createHttpServer>;

      Reflect.set(adapter, 'server', server);
      Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

      const closePromise = adapter.close();
      const closeExpectation = expect(closePromise).rejects.toThrow(/shutdown timeout/i);

      await vi.advanceTimersByTimeAsync(0);

      await closeExpectation;
      expect(closeAllConnections).toHaveBeenCalledTimes(1);

      closeCallback?.(undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the express shutdown timer once close settles', async () => {
    vi.useFakeTimers();

    try {
      const adapter = new ExpressHttpApplicationAdapter(
        3000,
        undefined,
        150,
        20,
        undefined,
        undefined,
        1024,
        false,
        20,
      );
      const deferred = createDeferred<void>();
      const server = {
        close(callback: (error?: Error | null) => void) {
          void deferred.promise.then(() => {
            callback(undefined);
          });
          return this;
        },
        listening: true,
      } as unknown as ReturnType<typeof createHttpServer>;

      Reflect.set(adapter, 'server', server);
      Reflect.set(adapter, 'dispatcher', { async dispatch() {} });

      const closePromise = adapter.close();

      expect(vi.getTimerCount()).toBeGreaterThan(0);

      deferred.resolve();
      await Promise.resolve();
      await closePromise;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries startup after EADDRINUSE until the port becomes available', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const blocker = createHttpServer((_request, response) => {
      response.statusCode = 200;
      response.end('blocked');
    });
    const port = await findAvailablePort();

    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ host: '127.0.0.1', port }, () => {
        resolve();
      });
    });

    const closeBlocker = async (): Promise<void> => {
      if (!blocker.listening) {
        return;
      }

      await new Promise<void>((resolve) => {
        blocker.close(() => {
          resolve();
        });
      });
    };

    const adapter = new ExpressHttpApplicationAdapter(
      port,
      '127.0.0.1',
      20,
      20,
      undefined,
      undefined,
      1024,
      false,
      1_000,
    );
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
        await response.send({ ok: true });
      },
    };
    const addressInUse = createDeferred<void>();
    let observedAddressInUse = false;

    adapter.getServer().once('error', (error) => {
      if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') {
        observedAddressInUse = true;
        addressInUse.resolve();
        return;
      }

      addressInUse.reject(error);
    });

    try {
      const listenPromise = adapter.listen(dispatcher);

      await addressInUse.promise;
      await closeBlocker();
      await vi.advanceTimersByTimeAsync(20);

      await listenPromise;
      expect(observedAddressInUse).toBe(true);

      const response = await fetch(`http://127.0.0.1:${String(port)}/retry-check`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
    } finally {
      await adapter.close();
      await closeBlocker();
      vi.useRealTimers();
    }
  });

  it('reuses one retrying listen lifecycle for concurrent callers', async () => {
    const blocker = createHttpServer();
    const port = await findAvailablePort();

    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ host: '127.0.0.1', port }, () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });

    const closeBlocker = async (): Promise<void> => {
      if (!blocker.listening) {
        return;
      }

      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    };
    const firstDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await response.send({ dispatcher: 'first' });
      },
    };
    const secondDispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        await response.send({ dispatcher: 'second' });
      },
    };
    const adapter = new ExpressHttpApplicationAdapter(
      port,
      '127.0.0.1',
      20,
      20,
      undefined,
      undefined,
      1024,
      false,
      500,
    );

    try {
      const firstListen = adapter.listen(firstDispatcher);
      const secondListen = adapter.listen(secondDispatcher);

      await closeBlocker();
      await Promise.all([firstListen, secondListen]);

      const response = await fetch(`http://127.0.0.1:${String(port)}/single-flight`);

      await expect(response.json()).resolves.toEqual({ dispatcher: 'first' });
    } finally {
      await adapter.close();
      await closeBlocker();
    }
  });

  it('rejects relisten after cancellation settles while close is still joining startup', async () => {
    const blocker = createHttpServer();
    const port = await findAvailablePort();

    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ host: '127.0.0.1', port }, () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });

    const closeBlocker = async (): Promise<void> => {
      if (!blocker.listening) {
        return;
      }

      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    };
    const adapter = new ExpressHttpApplicationAdapter(
      port,
      '127.0.0.1',
      20,
      20,
      undefined,
      undefined,
      1024,
      false,
      500,
    );
    const dispatcher = { async dispatch() {} };
    const firstListenResult = adapter.listen(dispatcher).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );
    const activeListen = Reflect.get(adapter, 'listenInFlight') as Promise<void>;
    const relistenResult = activeListen.then(
      () => 'settled-without-cancellation' as const,
      () =>
        adapter.listen(dispatcher).then(
          () => 'listened' as const,
          (error: unknown) => error,
        ),
    );

    try {
      await expect(adapter.close()).resolves.toBeUndefined();
      await closeBlocker();

      const firstResult = await firstListenResult;
      const secondResult = await relistenResult;

      expect(firstResult).toBeInstanceOf(Error);
      expect(secondResult).toBeInstanceOf(Error);
      expect(String(secondResult instanceof Error ? secondResult.message : secondResult)).toContain(
        'close() to complete',
      );
    } finally {
      await adapter.close();
      await closeBlocker();
    }
  });

  it('cancels retrying startup during close before a later Express bind can occur', async () => {
    const addressInUse = createDeferred<void>();
    const addressInUseSettlement = waitForSettlement(addressInUse.promise);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const retryDelayMs = 25;
    const blocker = createHttpServer((_request, response) => {
      response.statusCode = 200;
      response.end('blocked');
    });
    const port = await findAvailablePort();

    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ host: '127.0.0.1', port }, () => {
        blocker.removeListener('error', reject);
        resolve();
      });
    });

    const closeBlocker = async (): Promise<void> => {
      if (!blocker.listening) {
        return;
      }

      await new Promise<void>((resolve, reject) => {
        blocker.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    };

    const adapter = new ExpressHttpApplicationAdapter(
      port,
      '127.0.0.1',
      retryDelayMs,
      20,
      undefined,
      undefined,
      1024,
      false,
      500,
    );
    const dispatcher = {
      async dispatch() {},
    };
    const laterBind = vi.fn();
    let observedAddressInUse = false;
    const originalSetTimeout = globalThis.setTimeout;
    const retryDelayTimer = vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delayMs, ...args) => {
      const timeout = originalSetTimeout(callback, delayMs, ...args);

      if (delayMs === retryDelayMs && observedAddressInUse) {
        addressInUse.resolve();
      }

      return timeout;
    });

    adapter.getServer().once('error', (error) => {
      if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') {
        observedAddressInUse = true;
        return;
      }

      addressInUse.reject(error);
    });
    adapter.getServer().on('listening', laterBind);
    const firstListenResult = adapter.listen(dispatcher).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );
    const secondListenResult = adapter.listen(dispatcher).then(
      () => 'listened' as const,
      (error: unknown) => error,
    );

    try {
      await addressInUseSettlement;
      expect(observedAddressInUse).toBe(true);
      expect(vi.getTimerCount()).toBe(1);

      await expect(adapter.close()).resolves.toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
      await closeBlocker();

      const results = await Promise.all([firstListenResult, secondListenResult]);

      for (const result of results) {
        expect(result).toBeInstanceOf(Error);
        expect(String(result instanceof Error ? result.message : result)).toContain('startup was cancelled');
      }

      await vi.advanceTimersByTimeAsync(60);

      expect(laterBind).not.toHaveBeenCalled();
    } finally {
      await adapter.close();
      await closeBlocker();
      retryDelayTimer.mockRestore();
      vi.useRealTimers();
    }
  });

  it('fails startup with EADDRINUSE when retryLimit is exhausted', async () => {
    const blocker = createHttpServer((_request, response) => {
      response.statusCode = 200;
      response.end('blocked');
    });
    const port = await findAvailablePort();

    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ host: '127.0.0.1', port }, () => {
        resolve();
      });
    });

    const closeBlocker = async (): Promise<void> => {
      if (!blocker.listening) {
        return;
      }

      await new Promise<void>((resolve) => {
        blocker.close(() => {
          resolve();
        });
      });
    };

    const adapter = new ExpressHttpApplicationAdapter(
      port,
      '127.0.0.1',
      0,
      0,
      undefined,
      undefined,
      1024,
      false,
      1_000,
    );
    const dispatcher = {
      async dispatch(_request: FrameworkRequest, response: FrameworkResponse) {
        response.setStatus(200);
        await response.send({ ok: true });
      },
    };

    try {
      await expect(adapter.listen(dispatcher)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await adapter.close();
      await closeBlocker();
    }
  });

  it('marks shutdown timeout via exitCode without forcing process termination', async () => {
    vi.useFakeTimers();

    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    @Controller('/health')
    class HealthController {
      @Get('/')
      getHealth() {
        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [HealthController],
    });

    const originalExitCode = process.exitCode;
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(((_code?: number | string | null) => undefined as never) as typeof process.exit);
    let app: Application | undefined;
    let originalClose: (() => Promise<void>) | undefined;

    try {
      app = await runExpressApplication(AppModule, {
        cors: false,
        forceExitTimeoutMs: 25,
        port: 0,
        shutdownSignals: ['SIGTERM'],
      });

      originalClose = app.close.bind(app);
      app.close = () => new Promise<void>(() => {});

      process.emit('SIGTERM', 'SIGTERM');
      await vi.advanceTimersByTimeAsync(26);

      expect(exitSpy).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
      expect(
        errorLog.mock.calls.some(([message]) =>
          String(message).includes('Shutdown timeout exceeded after 25ms; leaving process termination to the host.'),
        ),
      ).toBe(true);
    } finally {
      try {
        if (app && originalClose) {
          app.close = originalClose;
          await app.close();
        }
      } finally {
        exitSpy.mockRestore();
        errorLog.mockRestore();
        process.exitCode = originalExitCode;
        vi.useRealTimers();
      }
    }
  });

  it('keeps malformed cookie values instead of failing the request', async () => {
    @Controller('/cookies')
    class CookieController {
      @Get('/')
      readCookies(_input: undefined, context: RequestContext) {
        return context.request.cookies;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [CookieController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      port: 0,
    });

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      const response = await fetch(`http://127.0.0.1:${String(port)}/cookies`, {
        headers: {
          cookie: 'good=hello%20world; bad=%E0%A4%A',
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        bad: '%E0%A4%A',
        good: 'hello world',
      });
    } finally {
      await app.close();
    }
  });

  it('classifies only explicit multipart limit errors as payload-too-large', () => {
    expect(isExpressMultipartTooLargeError(Object.assign(new Error('File too large'), { statusCode: 413 }))).toBe(true);
    expect(
      isExpressMultipartTooLargeError(
        Object.assign(new Error('Multipart boundary is invalid'), {
          code: 'MULTIPART_PARSE_FAILED',
          statusCode: 400,
        }),
      ),
    ).toBe(false);
  });

  it('propagates abort signal when the client disconnects', async () => {
    const aborted = createDeferred<void>();
    const abortListenerInstalled = createDeferred<void>();
    const releaseHandler = createDeferred<void>();

    @Controller('/abort')
    class AbortController {
      @Get('/')
      async wait(_input: undefined, context: RequestContext) {
        await new Promise<void>((resolve) => {
          context.request.signal?.addEventListener(
            'abort',
            () => {
              aborted.resolve();
              resolve();
            },
            { once: true },
          );
          abortListenerInstalled.resolve();
          void releaseHandler.promise.then(resolve);
        });

        return { ok: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [AbortController],
    });

    const app = await bootstrapExpressApplication(AppModule, {
      cors: false,
      port: 0,
    });

    let request: ReturnType<typeof httpRequest> | undefined;

    try {
      await app.listen();
      const port = getBoundPort(
        ((await app.get(HTTP_APPLICATION_ADAPTER)) as ExpressHttpApplicationAdapter).getServer(),
      );

      request = httpRequest({
        host: '127.0.0.1',
        method: 'GET',
        path: '/abort',
        port,
      });
      request.on('error', (error) => {
        if (!request?.destroyed) {
          aborted.reject(error);
        }
      });
      request.end();

      const handlerReadySettlement = waitForSettlement(abortListenerInstalled.promise);
      void handlerReadySettlement.catch(() => {
        releaseHandler.resolve();
      });
      await expect(handlerReadySettlement).resolves.toBeUndefined();
      request.destroy();

      const abortSettlement = waitForSettlement(aborted.promise);
      void abortSettlement.catch(() => {
        releaseHandler.resolve();
      });
      await expect(abortSettlement).resolves.toBeUndefined();
    } finally {
      releaseHandler.resolve();
      request?.destroy();
      await app.close();
    }
  });
});
