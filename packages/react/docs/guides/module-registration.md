# ReactModule Registration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./module-registration.ko.md)

Use `ReactModule.forRoot({ controllers: [...] })` inside an ordinary fluo module import to register
React routers. The returned module is a normal fluo module definition: it may include `imports`,
`providers`, `exports`, and `middleware`, and those fields keep the same visibility and lifecycle
rules as `@Module(...)` metadata.

```tsx
import { Module, Inject } from '@fluojs/core';
import { ReactModule, Router, Path } from '@fluojs/react';

class DashboardPresenter {
  render() {
    return { page: 'dashboard' };
  }
}

@Inject(DashboardPresenter)
@Router('/dashboard')
class DashboardRouter {
  constructor(private readonly presenter: DashboardPresenter) {}

  @Path('/')
  index() {
    return this.presenter.render();
  }
}

@Module({
  imports: [
    ReactModule.forRoot({
      controllers: [DashboardRouter],
      providers: [DashboardPresenter],
    }),
  ],
})
class AppModule {}
```

`ReactModule` does not own URL matching. Routers registered through it become ordinary HTTP handler
sources, so `createHandlerMapping(...)` and `Dispatcher` still detect duplicate routes, apply
module-level middleware, create request scopes, run guards and interceptors, and resolve route
versioning.
