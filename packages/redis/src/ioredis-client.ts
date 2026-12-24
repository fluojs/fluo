import Redis from 'ioredis';

import type { RedisClientOptions } from './types.js';

export function createIoredisClient(options: RedisClientOptions & { lazyConnect: true }): Redis {
  return new Redis(options);
}
