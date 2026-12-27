import { Readable } from 'node:stream';
import { spec } from 'node:test/reporters';
import { nodeEvents } from './verification-reporter.mjs';

export default async function* report(events) {
  yield* Readable.from(nodeEvents(events)).compose(new spec());
}
