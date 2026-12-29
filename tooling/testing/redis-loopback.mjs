import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';

const host = '127.0.0.1';

export async function reserveRedisPort(timeout) {
  const server = createServer((socket) => socket.destroy());
  const lock = createServer((socket) => socket.destroy());
  const signal = AbortSignal.timeout(timeout);
  try {
    server.listen({ host, port: 0, exclusive: true, signal });
    await once(server, 'listening', { signal });
    const { port } = server.address();
    // A Linux abstract socket holds the reservation across the TCP handoff
    // for all workers in this namespace, even when their tmpdirs differ.
    lock.listen({ path: `\0fluo-redis-port-${port}`, signal });
    await once(lock, 'listening', { signal });
    return { port, filename: `${randomUUID()}.rdb`, release: () => lock.close() };
  } finally {
    if (server.listening) await server[Symbol.asyncDispose]();
  }
}

export async function checkRedisOwner({ port, filename }, timeout) {
  // A PONG alone could come from an unrelated Redis which won the bind.
  const expected = `+PONG\r\n*2\r\n$10\r\ndbfilename\r\n$${filename.length}\r\n${filename}\r\n`;
  const socket = createConnection({ host, port, signal: AbortSignal.timeout(timeout) });
  try {
    socket.write('PING\r\nCONFIG GET dbfilename\r\n');
    let reply = '';
    for await (const chunk of socket) {
      reply += chunk.toString();
      if (reply === expected) return;
      if (!expected.startsWith(reply)) break;
    }
    throw new Error('Redis fixture loopback ownership mismatch');
  } finally {
    socket.destroy();
  }
}
