import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect, isDeepStrictEqual } from 'node:util';

import {
  runConcurrentWorkers,
  runWithWorker,
  startWorker,
} from './cloudflare-workers-response-cookie-conformance-harness.mjs';
import { expectedResponseCookies } from './response-cookie-conformance.mjs';

async function assertWorkerResponseCookieConformance(worker) {
  await runWithWorker(startWorker(), async ({ url }) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    await assertCookieResponse(response, worker);
  });
}

async function assertCookieResponse(response, worker) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  // The native Worker returns a JSON string via new Response(), which defaults to text/plain.
  const format = type === 'application/json' || type === 'text/plain' ? type : 'unsupported';
  const context = `workerd ${worker}: HTTP ${response.status} content-type=${format}`;
  if (response.status !== 200 || format === 'unsupported') {
    try {
      await response.body?.cancel();
    } catch {
      throw new Error(`${context}: body cancellation failed`);
    }
    throw new Error(context);
  }
  let actual;
  try {
    actual = await response.json();
  } catch (error) {
    const reason = error instanceof SyntaxError ? 'invalid JSON' : 'body read failed';
    throw new Error(`${context}: ${reason}`);
  }
  if (!isDeepStrictEqual(response.headers.getSetCookie(), expectedResponseCookies)) {
    throw new Error(`${context}: Set-Cookie fields differ in order or value`);
  }
  if (!isDeepStrictEqual(actual, expectedResponseCookies)) {
    throw new Error(`${context}: cookie body differs in order or value`);
  }
}

test('workerd preserves ordered independent Set-Cookie fields for repeated setCookie and clearCookie calls', async () => {
  await assertWorkerResponseCookieConformance('single');
});

test('workerd isolates concurrent response-cookie conformance workers', async () => {
  await runConcurrentWorkers([
    () => assertWorkerResponseCookieConformance('first'),
    () => assertWorkerResponseCookieConformance('second'),
  ]);
});

for (const [status, type, body, reason] of [
  [503, 'text/plain', 'sensitive', /HTTP 503.*text\/plain/u],
  [200, 'application/json', '{"sensitive":', /HTTP 200.*invalid JSON/u],
  [200, 'text/html', 'sensitive', /HTTP 200.*content-type/u],
  [200, 'application/json', '["sensitive"]', /HTTP 200.*cookie body/u],
]) {
  test(`Worker response: ${status} ${type} reports ${reason} without echoing untrusted data`, async () => {
    const headers = new Headers({ 'content-type': `${type}; private=sensitive` });
    for (const cookie of expectedResponseCookies) headers.append('Set-Cookie', cookie);
    const response = new Response(body, { status, headers });

    await assert.rejects(assertCookieResponse(response, 'second'), (error) => {
      assert.match(error.message, /second/u);
      assert.match(error.message, reason);
      assert.doesNotMatch(inspect(error), /sensitive|session=|refresh=/u);
      assert.ok(error.message.length < 160);
      return true;
    });
  });
}

test('Worker response: out-of-order fields fail without exposing cookie values', async () => {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of expectedResponseCookies.toReversed()) headers.append('Set-Cookie', cookie);
  const response = new Response(JSON.stringify(expectedResponseCookies), { headers });

  await assert.rejects(assertCookieResponse(response, 'first'), (error) => {
    assert.match(error.message, /first.*Set-Cookie/u);
    assert.doesNotMatch(inspect(error), /session=|refresh=/u);
    return true;
  });
});

test('Worker response: failed body cancellation retains HTTP failure without raw errors', async () => {
  const body = new ReadableStream({ cancel() { throw new Error('sensitive'); } });
  const response = new Response(body, { status: 503 });

  await assert.rejects(assertCookieResponse(response, 'first'), (error) => {
    assert.match(error.message, /first.*HTTP 503.*cancel/u);
    assert.doesNotMatch(inspect(error), /sensitive/u);
    return true;
  });
});
