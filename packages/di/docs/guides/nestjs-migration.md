# NestJS Scope and Optional Dependency Migration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./nestjs-migration.ko.md)

NestJS `@Injectable({ scope: Scope.REQUEST })` and `@Injectable({ scope: Scope.TRANSIENT })` map to a fluo provider with `@Scope('request')` / `@Scope('transient')`, or an explicit provider `scope: 'request'` / `scope: 'transient'`. Singleton remains the default.

fluo does not implement NestJS scope bubbling. Resolve request-scoped providers from a `createRequestScope()` child container: root resolution throws `RequestScopeResolutionError`, and a singleton that depends on a request-scoped provider throws `ScopeMismatchError`.

NestJS `@Optional()` maps to `Optional.create(Token)` in a class-level `@Inject(...)` list or a provider `inject` array. `Optional.create(...)` is a token wrapper, not a decorator, and a missing registration resolves to `undefined`.

```typescript
import { Inject, Scope } from '@fluojs/core';
import { Optional } from '@fluojs/di';

class AuditLogger {}

@Scope('request')
@Inject(Optional.create(AuditLogger))
class RequestAuditService {
  constructor(private readonly auditLogger: AuditLogger | undefined) {}
}
```
