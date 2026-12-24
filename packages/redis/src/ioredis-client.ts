import Redis from 'ioredis';

import type { RedisClientOptions } from './types.js';

/**
 * Constructs the default driver without opening a connection during registration.
 *
 * @param options Normalized Redis options with lazy connection enabled.
 * @returns A fresh client for the module lifecycle to connect and close.
 */
export function createIoredisClient(options: RedisClientOptions & { lazyConnect: true }): Redis {
  return new Redis(options);
}
