# Manual Transactions and currentSession()

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./manual-transactions.ko.md)

The `MongooseConnection` provides `currentSession()` to access the ambient MongoDB session and `current()` to access the root connection handle. Use these as escape hatches when you need to pass sessions to external utilities or perform advanced manual plumbing.

This example receives a `MongooseConnection<Connection>` wrapping an application-owned native `mongoose.Connection`. Register the `User` model with a `status` field on that same connection beforehand, and create native sessions from the same Mongoose installation. `current().model(...)` accesses the raw model, so it does not receive automatic session injection from the `conn.model(...)` facade.

```ts
import { MongooseConnection } from '@fluojs/mongoose';
import mongoose, { type Connection } from 'mongoose';

export class AdvancedRepository {
  constructor(private readonly conn: MongooseConnection<Connection>) {}

  async customOperation() {
    const session = this.conn.currentSession();
    if (session !== undefined && !(session instanceof mongoose.mongo.ClientSession)) {
      throw new TypeError('Expected a native Mongoose ClientSession.');
    }

    const User = this.conn.current().model('User');
    return User.find({ status: 'active' }).session(session ?? null);
  }
}
```

An active native session is passed to the query as the same object. Without a session, passing `null` queries active users outside a transaction. An active session that is not a native `ClientSession` is rejected before the query executes rather than switching to sessionless execution.

Use `conn.transaction()` for manual transaction blocks:

```ts
await this.conn.transaction(async () => {
  const User = this.conn.model('User');
  await User.create([{ name: 'Ada' }]);
});
```

If the wrapped connection implements `connection.transaction(...)`, fluo treats that as the strict transaction boundary. Otherwise, when the connection does not implement `startSession()`, transactions use fail-open direct callback execution by default (`strictTransactions: false`), which is useful for local fakes and staged migrations but provides no rollback atomicity. Open fail-open manual `transaction(...)` callbacks still drain during shutdown before `dispose(connection)` runs. Set `strictTransactions: true` for production flows that require MongoDB transaction guarantees; missing transaction support then makes readiness `not-ready` and causes transaction helpers to throw.

A facade obtained inside a transaction, including a saved reference to one of its supported methods, uses the same wrapper's active session at operation invocation, not at model or method lookup or query execution. After the owning callback closes, its session remains available only to nested request callbacks still running while the owner drains them. With no active session, the facade forwards the original arguments without session injection or conflict checks.

For supported facade methods, fluo preserves existing Mongoose operation options and only merges the ambient `{ session }` into the correct options argument. `create(...)` injects the session only through Mongoose's array overload, `create([docs], options?)`. Positional `create(docA, docB)` arguments are forwarded unchanged—even when the last document contains option-like fields such as `timestamps`—and therefore do not receive automatic session injection. Use the array overload for transaction participation. The facade accepts the same explicit session as the one active at invocation. It rejects `{ session: null }` or a different session object in the supported options argument, including the third argument of `findOne(filter, projection, options)`, to prevent accidental transaction escapes. Pass a result-specialized `MongooseModelFacade` as the `model<TModel>(...)` type argument when repository code needs typed operation results.
