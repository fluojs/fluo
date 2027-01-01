# Starting an Express listener

[한국어](./express-listener.ko.md)

The Express adapter cannot adopt an existing Express application. Configure `nativeMiddleware` at construction time; after bootstrap, native `use(...)` is unsupported. Prefer rewriting portable behavior as fluo `Middleware`. Changing the adapter does not replace explicit DI/module wiring. Its `engines.node` range is `^24.11.0 || ^26.0.0`. To discover the actual bound URL, call `getListenTarget()` after `listen()`:

```ts
import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module.js';

const adapter = ExpressHttpApplicationAdapter.create({ port: 0 });
const app = await FluoFactory.create(AppModule, { adapter });
await app.listen();
console.log(adapter.getListenTarget().url);
```
