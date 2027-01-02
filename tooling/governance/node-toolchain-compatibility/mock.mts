import assert from 'node:assert/strict';
import type { ShallowMocked } from '@fluojs/testing';
import { asMock, PrototypeMock, ShallowMock } from '@fluojs/testing/mock';
import { type Mock, vi } from 'vitest';

class Service {
  count(): number {
    return 0;
  }

  read(id: string): Promise<string> {
    return Promise.resolve(id);
  }
}

const supplied = vi.fn<Service['count']>();
const shallow: ShallowMocked<Service> = ShallowMock.create<Service>({ count: supplied });
assert.equal(shallow.count, supplied);
const prototype = PrototypeMock.create(Service);
for (const double of [shallow, prototype]) {
  const count: Mock<Service['count']> = double.count;
  count.mockReturnValueOnce(1).mockReturnValue(2);
  assert.equal(double.count(), 1);
  assert.equal(double.count(), 2);
  const read: Mock<Service['read']> = double.read;
  assert.equal(vi.isMockFunction(read), true);
  assert.equal(read, double.read);
  read.mockResolvedValue('mocked');
  assert.equal(await double.read('key'), 'mocked');
  assert.deepEqual(read.mock.calls, [['key']]);
  read.mockClear();
  assert.deepEqual(read.mock.calls, []);
}

const service = new Service();
const spy = vi.spyOn(service, 'read');
try {
  const read: Mock<Service['read']> = asMock(service.read);
  assert.equal(read, spy);
  read.mockResolvedValueOnce('spy');
  assert.equal(await service.read('key'), 'spy');
  assert.deepEqual(spy.mock.calls, [['key']]);
} finally {
  spy.mockRestore();
}
assert.equal(await service.read('key'), 'key');
