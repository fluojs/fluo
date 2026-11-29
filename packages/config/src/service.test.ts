import { describe, expect, it, vi } from 'vitest';

import { ConfigService } from './service.js';

describe('ConfigService – get() isolation (issue #451)', () => {
  it('returns a copy of nested objects, not the internal reference', () => {
    const service = new ConfigService({ db: { host: 'localhost', port: 5432 } });

    const first = service.get('db') as Record<string, unknown>;
    expect(first).toEqual({ host: 'localhost', port: 5432 });

    // Mutating the returned object must NOT affect subsequent reads
    first['host'] = 'mutated';

    const second = service.get('db') as Record<string, unknown>;
    expect(second).toEqual({ host: 'localhost', port: 5432 });
  });

  it('returns a copy via dot-path traversal', () => {
    const service = new ConfigService({ app: { options: { retries: 3 } } });

    const options = service.get('app.options') as Record<string, unknown>;
    expect(options).toEqual({ retries: 3 });

    options['retries'] = 999;

    expect(service.get('app.options')).toEqual({ retries: 3 });
  });

  it('returns a detached object clone through getOrThrow', () => {
    const service = new ConfigService({ app: { flags: ['alpha'], options: { retries: 3 } } });

    const options = service.getOrThrow('app') as {
      flags: string[];
      options: { retries: number };
    };
    expect(options).toEqual({ flags: ['alpha'], options: { retries: 3 } });

    options.flags.push('beta');
    options.options.retries = 999;

    expect(service.getOrThrow('app')).toEqual({ flags: ['alpha'], options: { retries: 3 } });
  });

  it.each([false, true])('preserves detached Buffers with function sibling: %s', (withFunction) => {
    const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);

    try {
      const cert = Buffer.from('ab');
      const tls = withFunction ? { cert, onReload: () => undefined } : { cert };
      const service = new ConfigService({ tls });
      cert[0] = 0x7a;

      const copies = [
        service.get('tls')?.cert,
        service.getOrThrow('tls.cert'),
        (service.snapshot().tls as typeof tls).cert,
      ];
      for (const copy of copies) {
        if (!Buffer.isBuffer(copy)) {
          expect(copy).toBeInstanceOf(Buffer);
          continue;
        }
        expect(copy.buffer).not.toBe(cert.buffer);
        expect(copy.toString()).toBe('ab');
        copy[0] = 0x79;
        expect(service.getOrThrow('tls.cert').toString()).toBe('ab');
      }

      expect(emitWarning).not.toHaveBeenCalled();
    } finally {
      emitWarning.mockRestore();
    }
  });

  it('detaches Buffer-containing plain data with an own getter on construction and reads', () => {
    const cert = Buffer.from('ab');
    const tls = {
      cert,
      mode: 'strict',
      get certificate() {
        return cert;
      },
    };
    const service = new ConfigService({ tls });

    tls.mode = 'changed';
    cert[0] = 0x7a;

    for (const copy of [service.get('tls'), service.getOrThrow('tls'), service.snapshot().tls as typeof tls]) {
      expect(copy?.mode).toBe('strict');
      if (copy === undefined) {
        throw new Error('Expected a TLS config object.');
      }
      for (const bytes of [copy.cert, copy.certificate]) {
        expect(bytes).toBeInstanceOf(Buffer);
        expect(bytes.buffer).not.toBe(cert.buffer);
        expect(bytes.toString()).toBe('ab');
      }

      copy.mode = 'changed again';
      copy.cert[0] = 0x79;
      copy.certificate[1] = 0x79;
      const current = service.getOrThrow('tls');
      expect(current.mode).toBe('strict');
      expect(current.cert.toString()).toBe('ab');
      expect(current.certificate.toString()).toBe('ab');
    }
  });

  it('resolves an optional parent only when present and gives direct keys precedence', () => {
    const service = new ConfigService<{ db?: { port: number } }>({});
    expect(service.get('db.port')).toBeUndefined();
    expect(() => service.getOrThrow('db.port')).toThrowError(expect.objectContaining({ code: 'CONFIG_KEY_MISSING' }));

    const direct = new ConfigService({ db: { port: 5432 }, 'db.port': 6432 });
    expect(direct.getOrThrow('db.port')).toBe(6432);
  });

  it('returns scalar values directly without cloning', () => {
    const service = new ConfigService({ port: 3000, name: 'app' });

    expect(service.get('port')).toBe(3000);
    expect(service.get('name')).toBe('app');
  });

  it('returns undefined for missing keys', () => {
    const service = new ConfigService({ port: 3000 });

    expect(service.get('missing' as never)).toBeUndefined();
    expect(service.get('a.b.c' as never)).toBeUndefined();
  });
});
