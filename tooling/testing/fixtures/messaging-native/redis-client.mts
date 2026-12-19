import { Redis } from 'ioredis';
import type { RedisStreamClientLike } from '@fluojs/microservices/redis-streams';

export function redisClient(port: number) {
  return new Redis({ host: '127.0.0.1', port, lazyConnect: true, retryStrategy: () => null, commandTimeout: 5_000 });
}

// Each blocking group read uses a dedicated real connection so it cannot block ACKs.
export function streamsClient(client: Redis, readers: Redis[]): RedisStreamClientLike {
  const readerByStream = new Map<string, Redis>();
  return {
    async xadd(stream, fields, options) {
      const trim = options?.maxLenApproximate ? ['MAXLEN', '~', options.maxLenApproximate] : [];
      const id = await client.xadd(stream, ...trim, '*', ...Object.entries(fields).flat());
      if (!id) {
        throw new Error('Redis did not return an entry ID');
      }
      return id;
    },
    async xreadgroup(group, consumer, streams, options) {
      const stream = streams[0];
      if (!stream) {
        throw new Error('Expected one stream');
      }
      let reader = readerByStream.get(stream);
      if (!reader) {
        reader = client.duplicate();
        readers.push(reader);
        readerByStream.set(stream, reader);
      }
      const result = await reader.xreadgroup(
        'GROUP', group, consumer, 'COUNT', options?.count ?? 10,
        'BLOCK', options?.blockMs ?? 100, 'STREAMS', stream, '>',
      );
      if (!result) {
        return null;
      }
      return result.flatMap(row => {
        if (!Array.isArray(row) || !Array.isArray(row[1])) {
          throw new Error('Invalid Redis stream reply');
        }
        return row[1].map((entry: unknown) => {
          if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Array.isArray(entry[1])) {
            throw new Error('Invalid Redis stream entry');
          }
          const fields: Record<string, string> = {};
          for (let index = 0; index < entry[1].length; index += 2) {
            const key: unknown = entry[1][index];
            const value: unknown = entry[1][index + 1];
            if (typeof key !== 'string' || typeof value !== 'string') {
              throw new Error('Invalid Redis stream fields');
            }
            fields[key] = value;
          }
          return { id: entry[0], fields };
        });
      });
    },
    async xack(stream, group, id) { await client.xack(stream, group, id); },
    async xdel(stream, id) { await client.xdel(stream, id); },
    async del(key) { await client.del(key); },
    async xgroupCreate(stream, group, start, mkstream) {
      if (mkstream) {
        await client.xgroup('CREATE', stream, group, start, 'MKSTREAM');
      } else {
        await client.xgroup('CREATE', stream, group, start);
      }
    },
    async xgroupDestroy(stream, group) { await client.xgroup('DESTROY', stream, group); },
  };
}
