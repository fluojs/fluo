# Service Transaction Boundary (@Transaction)

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./transactions.ko.md)

<a id="common-patterns"></a>

The canonical service boundary selects its connection explicitly with `@Transaction((self) => self.repo.conn, boundary?)`. It ensures that all repository calls made within the decorated method share the same MongoDB session without depending on host-property discovery.

```ts
import { Inject } from '@fluojs/core';
import { MongooseConnection, Transaction, type MongooseModelFacade } from '@fluojs/mongoose';

type UserDocumentSaveOptions = {
  readonly validateBeforeSave?: boolean;
  readonly session?: object | null;
};
type UserDocument = {
  readonly _id: string;
  readonly name: string;
  save(options?: UserDocumentSaveOptions): Promise<UserDocument>;
};
type UserCreateModel = MongooseModelFacade<Promise<readonly [UserDocument]>>;
type ProfileCreateModel = MongooseModelFacade<Promise<readonly { readonly userId: string }[]>>;

@Inject(MongooseConnection)
export class UserRepository {
  constructor(readonly conn: MongooseConnection) {}

  async create(data: CreateUserDto) {
    // model() returns a session-aware facade inside @Transaction().
    // Operations like create, find, findOne, aggregate, and bulkWrite
    // automatically participate in the ambient transaction.
    return this.conn.model<UserCreateModel>('User').create([data]);
  }

  async initProfile(userId: string) {
    return this.conn.model<ProfileCreateModel>('Profile').create([{ userId }]);
  }
}

@Inject(UserRepository)
export class UserService {
  constructor(private readonly repo: UserRepository) {}

  @Transaction((self) => self.repo.conn)
  async onboardUser(dto: CreateUserDto) {
    const [user] = await this.repo.create(dto);
    await this.repo.initProfile(user._id);
    return user;
  }
}
```

Calls to accessor-targeted `@Transaction(...)` methods are reentrant. If a decorated method calls another decorated method, they share the same underlying MongoDB session. Note that `doc.save()` is not automatically session-aware in v1; use the supported facade operations (`model.create()`, `model.find()`, `model.findOne()`, `model.aggregate()`, or `model.bulkWrite()`) for automatic transaction participation.

No-argument `@Transaction()` retains discovery of `this.conn`, the decorated instance, or one unique nested `this.*.conn` collaborator only for legacy single-target compatibility. It is not the normal recipe. Select the boundary explicitly before adding another connection or ORM:

```ts
@Inject(MongooseConnection)
export class AnalyticsService {
  constructor(private readonly analyticsConnection: MongooseConnection) {}

  @Transaction((self: AnalyticsService) => self.analyticsConnection)
  async rebuildReports() {
    // Uses analyticsConnection rather than an inferred connection.
  }
}
```

### Saving an Existing Document

<!-- fluo-mongoose-save-document-contract: opt-in, active-session, save-compatible-document -->

Use the opt-in `MongooseConnection.saveDocument(...)` helper when an existing Mongoose document must save inside an active explicit-target `@Transaction(...)`, `transaction()`, or `requestTransaction()` boundary:

```ts
@Transaction((self) => self.conn)
async rename(document: UserDocument) {
  return this.conn.saveDocument(document, { validateBeforeSave: false });
}
```

The helper forwards native Mongoose save options, attaches the ambient session, and returns the same document instance. It fails closed outside an active transaction and rejects `{ session: null }` or a different explicit session so a save cannot leave the current transaction accidentally. It never patches documents, prototypes, or model caches: calling `doc.save()` directly remains native Mongoose behavior and does not receive an automatic session.
