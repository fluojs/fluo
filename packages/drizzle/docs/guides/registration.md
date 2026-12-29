# Named clients · Manual Module Composition

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

## Named clients

Register each additional client with a non-empty `name` and inject its package-owned token instead of the `DrizzleDatabase` class token:

```ts
const ANALYTICS_DRIZZLE = getDrizzleHandleProviderToken('analytics');

DrizzleModule.forRoot({ database: primaryDatabase });
DrizzleModule.forRoot({ database: analyticsDatabase, name: 'analytics' });

@Inject(ANALYTICS_DRIZZLE)
class AnalyticsService {
  constructor(private readonly analytics: DrizzleDatabase<AnalyticsDatabase>) {}

  @Transaction((self: AnalyticsService) => self.analytics)
  async rebuild() {}
}
```

`getDrizzleDatabaseToken`, `getDrizzleDisposeToken`, `getDrizzleOptionsToken`, and
`getDrizzleHandleProviderToken` return distinct stable identities for each trimmed name. Named clients are
non-global and independently own ALS transaction context, shutdown drain, disposal, and status. A consumer must import
a module that exports the matching named token; names do not create isolated runtime containers. Omitting `name`
preserves the existing default tokens and `DrizzleDatabase` class token. The module-owned facade
forwards direct Drizzle calls supported by both handles to `DrizzleDatabase.current()`; request-wide transactions require an
explicit `DrizzleDatabase.requestTransaction(...)` boundary.

Register at most one unnamed `DrizzleModule.forRoot(...)` or `forRootAsync(...)` per application container.
Two unnamed registrations, including a sync/async combination, fail bootstrap before async options factories
or lifecycle wrappers run. Give each additional client a distinct `name` and inject its named tokens; an
explicit `name: 'default'` is a separate named client, not the unnamed registration. If an application
previously composed multiple unnamed registrations, retain one default and name the others before upgrading.
Each registration then owns its own `dispose(database)` hook during shutdown.

## Manual Module Composition

Use `DrizzleModule.forRoot(...)` / `forRootAsync(...)` to register Drizzle. When you need to compose Drizzle support inside a custom `defineModule(...)` registration, import the module entrypoint there as well.

```ts
import { defineModule } from '@fluojs/runtime';
import { DrizzleModule } from '@fluojs/drizzle';

const database = {
  transaction: async <T>(callback: (tx: typeof database) => Promise<T>) => callback(database),
};

class ManualDrizzleModule {}

defineModule(ManualDrizzleModule, {
  imports: [DrizzleModule.forRoot({ database })],
});
```
