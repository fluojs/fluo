import { Inject } from '@fluojs/core';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { describe, expect, it } from 'vitest';

import { MongooseConnection, MongooseModule, Transaction } from './index.js';
import type { MongooseConnectionLike, MongooseSessionLike } from './types.js';

function createFakeSession(events: string[]): MongooseSessionLike & { id: string } {
  return {
    id: 'session-1',
    startTransaction() {
      events.push('transaction:start');
    },
    commitTransaction() {
      events.push('transaction:commit');
    },
    abortTransaction() {
      events.push('transaction:abort');
    },
    endSession() {
      events.push('session:end');
    },
  };
}

type TestMongooseOperationOptions = {
  allowDiskUse?: boolean;
  ordered?: boolean;
  session?: MongooseSessionLike | null;
  timestamps?: boolean;
};

type TestMongooseDocumentSaveOptions = {
  session?: MongooseSessionLike | null;
  timestamps?: boolean;
  validateBeforeSave?: boolean;
};

function createFakeConnection(
  events: string[],
  session: MongooseSessionLike,
): MongooseConnectionLike & {
  model(name: string): {
    create(...args: unknown[]): Promise<unknown[]>;
    find(filter?: unknown, projection?: unknown, opts?: TestMongooseOperationOptions): Promise<unknown[]>;
    findOne(filter?: unknown, projection?: unknown, opts?: TestMongooseOperationOptions): Promise<unknown>;
    aggregate(
      pipeline?: unknown[],
      opts?: TestMongooseOperationOptions,
    ): Promise<unknown[]>;
    bulkWrite(
      ops: unknown[],
      opts?: TestMongooseOperationOptions,
    ): Promise<{ ok: boolean }>;
  };
} {
  return {
    async startSession() {
      events.push('connection:startSession');
      return session;
    },
    model(name: string) {
      return {
        async create(...args: unknown[]) {
          const hasArrayOptions = args.length === 2 && Array.isArray(args[0]);
          const maybeOptions = hasArrayOptions ? args[1] : undefined;
          const opts = maybeOptions && typeof maybeOptions === 'object'
            ? (maybeOptions as TestMongooseOperationOptions)
            : undefined;
          const createdDocs: unknown[] = hasArrayOptions && Array.isArray(args[0]) ? args[0] : args;

          events.push(`model:${name}:create:session=${opts?.session != null ? 'set' : 'unset'}`);
          events.push(`model:${name}:create:docs=${createdDocs.length}`);
          if (opts && 'timestamps' in opts) {
            events.push(`model:${name}:create:timestamps=${String(opts.timestamps)}`);
          }
          return createdDocs;
        },
        async find(_filter?: unknown, projection?: unknown, opts?: TestMongooseOperationOptions) {
          if (projection && typeof projection === 'object' && 'session' in projection) {
            events.push(`model:${name}:find:projection-session=set`);
          }
          events.push(`model:${name}:find:session=${opts?.session != null ? 'set' : 'unset'}`);
          return [];
        },
        async findOne(_filter?: unknown, projection?: unknown, opts?: TestMongooseOperationOptions) {
          if (projection && typeof projection === 'object' && 'session' in projection) {
            events.push(`model:${name}:findOne:projection-session=set`);
          }
          events.push(`model:${name}:findOne:session=${opts?.session != null ? 'set' : 'unset'}`);
          return null;
        },
        async aggregate(_pipeline?: unknown[], opts?: TestMongooseOperationOptions) {
          events.push(
            `model:${name}:aggregate:pipeline=${
              _pipeline === undefined ? 'undefined' : Array.isArray(_pipeline) ? 'array' : 'invalid'
            }`,
          );
          events.push(
            `model:${name}:aggregate:session=${opts?.session != null ? 'set' : 'unset'}`,
          );
          if (opts && 'allowDiskUse' in opts) {
            events.push(`model:${name}:aggregate:allowDiskUse=${String(opts.allowDiskUse)}`);
          }
          return [];
        },
        async bulkWrite(_ops: unknown[], opts?: TestMongooseOperationOptions) {
          events.push(
            `model:${name}:bulkWrite:session=${opts?.session != null ? 'set' : 'unset'}`,
          );
          if (opts && 'ordered' in opts) {
            events.push(`model:${name}:bulkWrite:ordered=${String(opts.ordered)}`);
          }
          return { ok: true };
        },
      };
    },
  };
}

describe('@fluojs/mongoose Transaction decorator contract (RED - pending Task 9 impl)', () => {
  describe('decorator opens transaction boundary', () => {
    it('exports Transaction as a function', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');
    });

    it('opens a session transaction when @Transaction() is applied to a service method', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserService {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        @Transaction()
        async createUser(name: string) {
          const currentSession = this.conn.currentSession();
          events.push(`service:createUser:session=${currentSession != null ? 'set' : 'unset'}`);
          return { name };
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createUser('Ada')).resolves.toEqual({ name: 'Ada' });

        expect(events).toContain('connection:startSession');
        expect(events).toContain('transaction:start');
        expect(events).toContain('service:createUser:session=set');
        expect(events).toContain('transaction:commit');
        expect(events).toContain('session:end');
      } finally {
        await app.close();
      }
    });

    it('preserves delegated connection.transaction ambient and facade sessions for @Transaction()', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const modelConnection = createFakeConnection(events, session);
      const connection = {
        model: modelConnection.model,
        async transaction<T>(fn: (currentSession: MongooseSessionLike) => Promise<T>): Promise<T> {
          events.push('connection:transaction:start');
          const result = await fn(session);
          events.push('connection:transaction:end');
          return result;
        },
      };

      @Inject(MongooseConnection)
      class UserService {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        @Transaction()
        async createUser(name: string) {
          events.push(`service:session=${this.conn.currentSession() === session ? 'set' : 'unset'}`);
          return this.conn.model('User').create([{ name }]);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createUser('Ada')).resolves.toEqual([{ name: 'Ada' }]);
        expect(events).toEqual([
          'connection:transaction:start',
          'service:session=set',
          'model:User:create:session=set',
          'model:User:create:docs=1',
          'connection:transaction:end',
        ]);
      } finally {
        await app.close();
      }
    });

    it('reuses the ambient session for nested @Transaction() calls', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserService {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        @Transaction()
        async outer(name: string) {
          return this.inner(name);
        }

        @Transaction()
        async inner(name: string) {
          events.push(`inner:session=${this.conn.currentSession() != null ? 'set' : 'unset'}`);
          return { name };
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.outer('Grace')).resolves.toEqual({ name: 'Grace' });

        // Only one transaction should be opened (the outer); inner reuses the ambient session
        const txStarts = events.filter((e) => e === 'transaction:start');
        expect(txStarts).toHaveLength(1);
        expect(events).toContain('inner:session=set');
      } finally {
        await app.close();
      }
    });
  });

  describe('model facade auto-session', () => {
    it('model.create() receives the ambient session inside @Transaction()', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }]);
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.create('Ada');
        expect(events).toContain('model:User:create:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.create(docA, docB) preserves positional documents without appending ambient session options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createMany() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create({ name: 'Ada' }, { name: 'Grace' });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createMany() {
          return this.repo.createMany();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createMany()).resolves.toEqual([{ name: 'Ada' }, { name: 'Grace' }]);
        expect(events).toContain('model:User:create:session=unset');
        expect(events).toContain('model:User:create:docs=2');
      } finally {
        await app.close();
      }
    });

    it('model.create(docA, docB) treats a document session field as data, not operation options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createMany() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create({ name: 'Ada' }, { name: 'Grace', session: 'domain-field' });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createMany() {
          return this.repo.createMany();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createMany()).resolves.toEqual([
          { name: 'Ada' },
          { name: 'Grace', session: 'domain-field' },
        ]);
        expect(events).toContain('model:User:create:session=unset');
        expect(events).toContain('model:User:create:docs=2');
      } finally {
        await app.close();
      }
    });

    it('model.create(docA, docB) treats a null document session field as data, not operation options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createMany() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create({ name: 'Ada' }, { name: 'Grace', session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createMany() {
          return this.repo.createMany();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createMany()).resolves.toEqual([
          { name: 'Ada' },
          { name: 'Grace', session: null },
        ]);
        expect(events).toContain('model:User:create:session=unset');
        expect(events).toContain('model:User:create:docs=2');
      } finally {
        await app.close();
      }
    });

    it('model.create(docA, docB) treats an object document session field as data, not operation options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const domainSession = { status: 'invited' };

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createMany() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create({ name: 'Ada' }, { name: 'Grace', session: domainSession });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createMany() {
          return this.repo.createMany();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createMany()).resolves.toEqual([
          { name: 'Ada' },
          { name: 'Grace', session: domainSession },
        ]);
        expect(events).toContain('model:User:create:session=unset');
        expect(events).toContain('model:User:create:docs=2');
      } finally {
        await app.close();
      }
    });

    it('model.create(docA, docB) treats an option-like timestamps field on the last document as data', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const mongoose = new MongooseConnection<typeof connection>(connection);

      await expect(
        mongoose.transaction(async () => {
          const User = mongoose.model('User') as ReturnType<typeof connection.model>;
          return User.create({ name: 'Ada' }, { name: 'Grace', timestamps: false });
        }),
      ).resolves.toEqual([{ name: 'Ada' }, { name: 'Grace', timestamps: false }]);

      expect(events).toContain('model:User:create:session=unset');
      expect(events).toContain('model:User:create:docs=2');
    });

    it('model.create([doc], options) merges the ambient session into array-form create options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createOne() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name: 'Ada' }], { timestamps: false });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createOne() {
          return this.repo.createOne();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createOne()).resolves.toEqual([{ name: 'Ada' }]);
        expect(events).toContain('model:User:create:session=set');
        expect(events).toContain('model:User:create:docs=1');
        expect(events).toContain('model:User:create:timestamps=false');
      } finally {
        await app.close();
      }
    });

    it('model.create([doc], {}) treats an empty second argument as array-form create options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async createOne() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name: 'Ada' }], {});
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async createOne() {
          return this.repo.createOne();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.createOne()).resolves.toEqual([{ name: 'Ada' }]);
        expect(events).toContain('model:User:create:session=set');
        expect(events).toContain('model:User:create:docs=1');
      } finally {
        await app.close();
      }
    });

    it('model.find() receives the ambient session inside @Transaction()', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async findAll() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.find({}, { name: 1 });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async findAll() {
          return this.repo.findAll();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.findAll();

        expect(events).toContain('model:User:find:session=set');
        expect(events).not.toContain('model:User:find:projection-session=set');
      } finally {
        await app.close();
      }
    });

    it('model.find() preserves projection objects that contain a session field', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async findWithDomainProjection() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.find({ status: 'active' }, { name: 1, session: 1 });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async findWithDomainProjection() {
          return this.repo.findWithDomainProjection();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.findWithDomainProjection();
        expect(events).toContain('model:User:find:projection-session=set');
        expect(events).toContain('model:User:find:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.findOne() receives the ambient session inside @Transaction()', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async findOne(id: string) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.findOne({ _id: id }, { name: 1 });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async findOne(id: string) {
          return this.repo.findOne(id);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.findOne('user-1');

        expect(events).toContain('model:User:findOne:session=set');
        expect(events).not.toContain('model:User:findOne:projection-session=set');
      } finally {
        await app.close();
      }
    });

    it('model.findOne() preserves projection objects that contain a session field', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async findOneWithDomainProjection() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.findOne({ _id: 'user-1' }, { name: 1, session: 1 });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async findOneWithDomainProjection() {
          return this.repo.findOneWithDomainProjection();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.findOneWithDomainProjection();
        expect(events).toContain('model:User:findOne:projection-session=set');
        expect(events).toContain('model:User:findOne:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.aggregate() receives the ambient session inside @Transaction()', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async aggregate(pipeline: unknown[]) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.aggregate(pipeline);
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async aggregate(pipeline: unknown[]) {
          return this.repo.aggregate(pipeline);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.aggregate([{ $match: {} }]);

        expect(events).toContain('model:User:aggregate:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.aggregate() preserves its empty pipeline slot while receiving the ambient session', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async aggregate() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.aggregate();
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async aggregate() {
          return this.repo.aggregate();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.aggregate();

        expect(events).toContain('model:User:aggregate:pipeline=undefined');
        expect(events).toContain('model:User:aggregate:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.aggregate() preserves operation options while adding the ambient session', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async aggregate(pipeline: unknown[]) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.aggregate(pipeline, { allowDiskUse: true });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async aggregate(pipeline: unknown[]) {
          return this.repo.aggregate(pipeline);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.aggregate([{ $match: { active: true } }]);

        expect(events).toContain('model:User:aggregate:session=set');
        expect(events).toContain('model:User:aggregate:allowDiskUse=true');
      } finally {
        await app.close();
      }
    });

    it('model.bulkWrite() receives the ambient session inside @Transaction()', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async bulkWrite(ops: unknown[]) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.bulkWrite(ops);
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async bulkWrite(ops: unknown[]) {
          return this.repo.bulkWrite(ops);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.bulkWrite([{ insertOne: { document: { name: 'Ada' } } }]);

        expect(events).toContain('model:User:bulkWrite:session=set');
      } finally {
        await app.close();
      }
    });

    it('model.bulkWrite() preserves operation options while adding the ambient session', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async bulkWrite(ops: unknown[]) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.bulkWrite(ops, { ordered: false });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async bulkWrite(ops: unknown[]) {
          return this.repo.bulkWrite(ops);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await service.bulkWrite([{ insertOne: { document: { name: 'Ada' } } }]);

        expect(events).toContain('model:User:bulkWrite:session=set');
        expect(events).toContain('model:User:bulkWrite:ordered=false');
      } finally {
        await app.close();
      }
    });

    it('saveDocument() preserves document identity and forwards caller options with the ambient session', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const conn = new MongooseConnection(createFakeConnection(events, session));
      const savedOptions: TestMongooseDocumentSaveOptions[] = [];
      const document = {
        async save(options?: TestMongooseDocumentSaveOptions) {
          savedOptions.push(options ?? {});
          return document;
        },
      };

      const saved = await conn.transaction(() =>
        conn.saveDocument(document, { timestamps: false, validateBeforeSave: false }),
      );

      expect(saved).toBe(document);
      expect(savedOptions).toEqual([
        { session, timestamps: false, validateBeforeSave: false },
      ]);
    });

    it('saveDocument() waits for a distinct native save result and returns the input document', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const conn = new MongooseConnection(createFakeConnection(events, session));
      let finishSave: (result: SavedDocument) => void;
      const nativeSave = new Promise<SavedDocument>((resolve) => {
        finishSave = resolve;
      });
      const saves: { receiver: SavedDocument; options?: TestMongooseDocumentSaveOptions }[] = [];
      class SavedDocument {
        save(options?: TestMongooseDocumentSaveOptions): Promise<SavedDocument> {
          saves.push({ receiver: this, options });
          return nativeSave;
        }
      }
      Object.freeze(SavedDocument.prototype);
      const document = Object.freeze(new SavedDocument());
      const nativeResult = new SavedDocument();

      const saved = await conn.transaction(async () => {
        const pending = conn.saveDocument(document, { timestamps: false, validateBeforeSave: false });
        try {
          const state = await Promise.race([
            pending.then(() => 'saved'),
            Promise.resolve().then(() => 'pending'),
          ]);
          expect(state).toBe('pending');
        } finally {
          finishSave(nativeResult);
        }
        return pending;
      });

      expect(saved).toBe(document);
      expect(saves).toHaveLength(1);
      expect(saves[0]?.receiver).toBe(document);
      expect(saves[0]?.options?.session).toBe(session);
      expect(saves[0]?.options).toEqual({
        session, timestamps: false, validateBeforeSave: false,
      });
    });

    it('saveDocument() fails closed without an ambient transaction session', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const conn = new MongooseConnection(createFakeConnection(events, session));
      const document = {
        async save() {
          events.push('document:save');
          return document;
        },
      };

      await expect(conn.saveDocument(document)).rejects.toThrow(
        'Mongoose document saves require an active transaction session.',
      );
      expect(events).not.toContain('document:save');
    });

    it('saveDocument() propagates document validation errors unchanged', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const conn = new MongooseConnection(createFakeConnection(events, session));
      const validationError = new Error('validation failed');
      const document = {
        async save(_options?: TestMongooseDocumentSaveOptions) {
          throw validationError;
        },
      };

      await expect(conn.transaction(() => conn.saveDocument(document))).rejects.toBe(validationError);
    });

    it.each(['null', 'different'] as const)('saveDocument() rejects a %s explicit session that conflicts with the ambient transaction', async (kind) => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const differentSession = { ...createFakeSession(events), id: 'session-2' };
      const conn = new MongooseConnection(createFakeConnection(events, session));
      const document = {
        async save(_options?: TestMongooseDocumentSaveOptions) {
          events.push('document:save');
          return document;
        },
      };

      await expect(
        conn.transaction(() => conn.saveDocument(document, { session: kind === 'null' ? null : differentSession })),
      ).rejects.toThrow(kind === 'null'
        ? 'Explicit session: null conflicts with ambient transaction session'
        : 'Explicit session conflicts with ambient transaction session');
      expect(events).not.toContain('document:save');
    });
  });

  describe('session conflict guardrails', () => {
    it('throws when { session: null } is passed inside an active @Transaction() boundary', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          // Passing { session: null } explicitly inside a transaction is a conflict
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }], { session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.create('Ada')).rejects.toThrow(
          'Explicit session: null conflicts with ambient transaction session',
        );
        expect(events.filter((event) => event.startsWith('model:User:create:docs='))).toHaveLength(0);
      } finally {
        await app.close();
      }
    });

    it('throws when model.create([doc], { session: null }) uses array-form create options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }], { session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.create('Ada')).rejects.toThrow(
          'Explicit session: null conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:create:session=set');
        expect(events.filter((event) => event.startsWith('model:User:create:docs='))).toHaveLength(0);
      } finally {
        await app.close();
      }
    });

    it('throws when model.find() receives { session: null } as the third options argument', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async findAll() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.find({}, { name: 1 }, { session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async findAll() {
          return this.repo.findAll();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.findAll()).rejects.toThrow(
          'Explicit session: null conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:find:projection-session=set');
      } finally {
        await app.close();
      }
    });

    it('throws when model.findOne() receives { session: null } as the third options argument', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const mongoose = new MongooseConnection<typeof connection>(connection);

      await expect(
        mongoose.transaction(async () => {
          const User = mongoose.model('User') as ReturnType<typeof connection.model>;
          return User.findOne({ _id: 'user-1' }, { name: 1 }, { session: null });
        }),
      ).rejects.toThrow('Explicit session: null conflicts with ambient transaction session');

      expect(events).not.toContain('model:User:findOne:session=set');
    });

    it('throws when model.findOne() receives a different session as the third options argument', async () => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const differentSession = createFakeSession([]);
      const connection = createFakeConnection(events, session);
      const mongoose = new MongooseConnection<typeof connection>(connection);

      await expect(
        mongoose.transaction(async () => {
          const User = mongoose.model('User') as ReturnType<typeof connection.model>;
          return User.findOne({ _id: 'user-1' }, { name: 1 }, { session: differentSession });
        }),
      ).rejects.toThrow('Explicit session conflicts with ambient transaction session');

      expect(events).not.toContain('model:User:findOne:session=set');
    });

    it('throws when model.aggregate() receives { session: null } as operation options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async aggregate() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.aggregate([{ $match: { active: true } }], { session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async aggregate() {
          return this.repo.aggregate();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.aggregate()).rejects.toThrow(
          'Explicit session: null conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:aggregate:session=set');
      } finally {
        await app.close();
      }
    });

    it('throws when model.bulkWrite() receives { session: null } as operation options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async bulkWrite() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.bulkWrite([{ insertOne: { document: { name: 'Ada' } } }], { session: null });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async bulkWrite() {
          return this.repo.bulkWrite();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.bulkWrite()).rejects.toThrow(
          'Explicit session: null conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:bulkWrite:session=set');
      } finally {
        await app.close();
      }
    });

    it('throws when model.aggregate() receives a different explicit session inside an active @Transaction() boundary', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const differentSession = createFakeSession([]);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async aggregate() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.aggregate([{ $match: { active: true } }], { session: differentSession });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async aggregate() {
          return this.repo.aggregate();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.aggregate()).rejects.toThrow(
          'Explicit session conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:aggregate:session=set');
      } finally {
        await app.close();
      }
    });

    it('throws when model.bulkWrite() receives a different explicit session inside an active @Transaction() boundary', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const differentSession = createFakeSession([]);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async bulkWrite() {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.bulkWrite([{ insertOne: { document: { name: 'Ada' } } }], {
            session: differentSession,
          });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async bulkWrite() {
          return this.repo.bulkWrite();
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.bulkWrite()).rejects.toThrow(
          'Explicit session conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:bulkWrite:session=set');
      } finally {
        await app.close();
      }
    });

    it('throws when a different explicit session is passed inside an active @Transaction() boundary', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      const differentSession = createFakeSession([]);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          // Passing a different session object is a session conflict
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }], {
            session: differentSession,
          });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.create('Ada')).rejects.toThrow('Explicit session conflicts with ambient transaction session');
      } finally {
        await app.close();
      }
    });

    it('throws when model.create([doc], { session }) uses different array-form create options', async () => {
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);
      const differentSession = createFakeSession([]);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }], { session: differentSession });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.create('Ada')).rejects.toThrow(
          'Explicit session conflicts with ambient transaction session',
        );
        expect(events).not.toContain('model:User:create:session=set');
        expect(events.filter((event) => event.startsWith('model:User:create:docs='))).toHaveLength(0);
      } finally {
        await app.close();
      }
    });

    it('allows passing the same ambient session explicitly inside an active @Transaction() boundary', async () => {
      // TODO: RED - will pass after Task 9 implementation
      const mongoosePackage = await import('./index.js');
      const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

      expect(ExportedTransaction).toBeTypeOf('function');

      const events: string[] = [];
      const session = createFakeSession(events);
      const connection = createFakeConnection(events, session);

      @Inject(MongooseConnection)
      class UserRepository {
        constructor(private readonly conn: MongooseConnection<typeof connection>) {}

        async create(name: string) {
          // Passing the same ambient session is allowed
          const ambientSession = this.conn.currentSession();
          const User = this.conn.model('User') as ReturnType<typeof connection.model>;
          return User.create([{ name }], { session: ambientSession });
        }
      }

      @Inject(UserRepository)
      class UserService {
        constructor(private readonly repo: UserRepository) {}

        @Transaction()
        async create(name: string) {
          return this.repo.create(name);
        }
      }

      class AppModule {}

      defineModule(AppModule, {
        imports: [MongooseModule.forRoot({ connection })],
        providers: [UserRepository, UserService],
      });

      const app = await FluoFactory.create(AppModule);
      const service = await app.container.resolve(UserService);

      try {
        await expect(service.create('Ada')).resolves.toBeDefined();
      } finally {
        await app.close();
      }
    });
  });
});

describe('@fluojs/mongoose Transaction decorator — named/accessor contract', () => {
  it('uses explicit accessor to select a specific MongooseConnection', async () => {
      const mongoosePackage = await import('./index.js');
    const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const primaryEvents: string[] = [];
    const analyticsEvents: string[] = [];

    const primarySession = createFakeSession(primaryEvents);
    const primaryConnection = createFakeConnection(primaryEvents, primarySession);

    const analyticsTransactionTarget = {
      async transaction<T>(fn: () => Promise<T>): Promise<T> {
        analyticsEvents.push('analytics:transaction:start');
        const result = await fn();
        analyticsEvents.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(MongooseConnection)
    class MultiConnectionService {
      readonly analyticsConn = analyticsTransactionTarget;

      constructor(private readonly conn: MongooseConnection<typeof primaryConnection>) {}

      @Transaction((self: MultiConnectionService) => self.analyticsConn)
      async loadAnalytics() {
        void this.conn;
        analyticsEvents.push('service:loadAnalytics');
        return { ok: true };
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [MongooseModule.forRoot({ connection: primaryConnection })],
      providers: [MultiConnectionService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(MultiConnectionService);

    try {
      const result = await service.loadAnalytics();

      expect(analyticsEvents).toContain('analytics:transaction:start');
      expect(analyticsEvents).toContain('analytics:transaction:end');
      expect(analyticsEvents).toContain('service:loadAnalytics');
      expect(primaryEvents).not.toContain('connection:startSession');
      expect(result).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('does not confuse two connections when only one accessor is decorated', async () => {
      const mongoosePackage = await import('./index.js');
    const ExportedTransaction = (mongoosePackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const primaryEvents: string[] = [];
    const analyticsEvents: string[] = [];

    const primarySession = createFakeSession(primaryEvents);
    const primaryConnection = createFakeConnection(primaryEvents, primarySession);

    const analyticsTransactionTarget = {
      async transaction<T>(fn: () => Promise<T>): Promise<T> {
        analyticsEvents.push('analytics:transaction:start');
        const result = await fn();
        analyticsEvents.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(MongooseConnection)
    class DualConnectionService {
      readonly analyticsConn = analyticsTransactionTarget;

      constructor(private readonly conn: MongooseConnection<typeof primaryConnection>) {}

      @Transaction((self: DualConnectionService) => self.analyticsConn)
      async analyticsWork() {
        void this.conn;
        analyticsEvents.push('service:analyticsWork');
      }

      async primaryWork() {
        primaryEvents.push('service:primaryWork');
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [MongooseModule.forRoot({ connection: primaryConnection })],
      providers: [DualConnectionService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(DualConnectionService);

    try {
      await service.analyticsWork();
      await service.primaryWork();

      expect(analyticsEvents).toContain('analytics:transaction:start');
      expect(primaryEvents).not.toContain('connection:startSession');
      expect(primaryEvents).toContain('service:primaryWork');
    } finally {
      await app.close();
    }
  });
});
