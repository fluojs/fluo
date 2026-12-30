import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Module } from '@fluojs/core';
import { EventPattern, MessagePattern, MicroservicesModule, type MicroserviceTransport } from '@fluojs/microservices';
import { FluoFactory } from '@fluojs/runtime';
import { evidence, observe, within } from './scenario-resources.mjs';

export { evidence, observe, resources, within } from './scenario-resources.mjs';

export async function application(
  transport: MicroserviceTransport,
  onEvent: (payload: unknown) => Promise<void>,
) {
  class Handler {
    @MessagePattern(/.*/)
    request(payload: { value: number; fail?: boolean }) {
      if (payload.fail) {
        throw new Error('native request failure');
      }
      return { value: payload.value * 2 };
    }

    @EventPattern(/.*/)
    event(payload: unknown) {
      return onEvent(payload);
    }
  }
  @Module({ imports: [MicroservicesModule.forRoot({ transport })], providers: [Handler] })
  class App {}
  return await FluoFactory.createMicroservice(App);
}

export async function requestOutcomes(app: Awaited<ReturnType<typeof application>>, pattern = 'sum') {
  assert.deepEqual(await within(app.send(pattern, { value: 21 }), 'correlated response'), { value: 42 });
  await assert.rejects(within(app.send(pattern, { value: 21, fail: true }), 'remote request error'), /native request failure/);
  observe('real request/reply', { pattern, success: { value: 42 }, error: 'native request failure' });
}

export async function main(cases: Record<string, () => Promise<void>>) {
  const [name, receipt] = process.argv.slice(2);
  assert.ok(name && receipt && cases[name], 'Expected a registered scenario and receipt path');
  const serialize = (error: unknown): unknown => error instanceof AggregateError
    ? { message: error.message, errors: error.errors.map(serialize) }
    : error instanceof Error ? { message: error.message, stack: error.stack } : String(error);
  const write = (failure: unknown) => writeFileSync(receipt, JSON.stringify({
    scenario: name, status: failure ? 'failed' : 'passed', evidence,
    ...(failure ? { error: serialize(failure) } : {}),
  }, null, 2));
  // Record fatal native EventEmitter errors without handling or suppressing them.
  const fatal = (error: Error) => write(error);
  process.once('uncaughtExceptionMonitor', fatal);
  let failure: unknown;
  try {
    await cases[name]();
  } catch (error) {
    failure = error;
  } finally {
    process.removeListener('uncaughtExceptionMonitor', fatal);
    write(failure);
  }
  if (failure) {
    throw failure;
  }
}
