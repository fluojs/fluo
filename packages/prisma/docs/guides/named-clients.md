# Named Registrations for Multiple Clients

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./named-clients.ko.md)

Keep at most one unnamed default registration per application. If several features use the same client, share the module returned by one call instead of calling `forRoot(...)` or `forRootAsync(...)` again. For each additional client, give it a top-level `name` that is unique after trimming and use that same name with `getPrismaServiceToken(name)`, `getPrismaClientToken(name)`, and `getPrismaOptionsToken(name)` to inject the tokens you need. For `forRootAsync(...)`, put `name` in the registration options, not in the factory result. Names are case-sensitive, and a registration named `'default'` is distinct from the unnamed default.

If separate registrations reachable from one app share an identity, both `FluoFactory.create(...)` and `FluoFactory.createApplicationContext(...)` fail before calling Prisma registrations' `useFactory`, `$connect()`, or `$disconnect()`. This does not undo construction of a static client object already created by application code. Independent app bootstraps can reuse the same name or async registration module. The general `duplicateProviderPolicy` is unchanged, and neither `warn` nor `ignore` allows conflicting Prisma registrations. Before upgrading, follow [Migrate Prisma Registration](../../../../docs/getting-started/migrate-prisma-registration.md#resolve-duplicate-registrations).

For named clients, pass an accessor to `@Transaction()` to target the correct service. Default `@Transaction()` resolution only selects Prisma service/facade-shaped properties; transaction-like objects from other persistence integrations are ignored so ambiguous hosts must use an explicit accessor.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaModule, PrismaService, getPrismaServiceToken, Transaction, type PrismaServiceFacade } from '@fluojs/prisma';

const usersPrismaModule = PrismaModule.forRoot({ name: 'users', client: usersPrisma });
const analyticsPrismaModule = PrismaModule.forRoot({ name: 'analytics', client: analyticsPrisma });

@Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
export class MultiDatabaseService {
  constructor(
    private readonly users: PrismaServiceFacade<typeof usersPrisma>,
    private readonly analytics: PrismaServiceFacade<typeof analyticsPrisma>,
  ) {}

  @Transaction((self) => self.users)
  async updateAndLog(userId: string, data: any) {
    const user = await this.users.user.update({ where: { id: userId }, data });
    // This call is outside the 'users' transaction unless 'analytics' also opens one
    await this.analytics.report.create({ data: { event: 'update', userId } });
    return user;
  }
}
```

If an explicit accessor returns `null` or `undefined`, the decorated method rejects before any transaction runner or method body starts. The decorator does not fall back to automatic discovery and never substitutes another registered Prisma service for an empty accessor result.
