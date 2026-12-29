# Application Context (No HTTP)

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./context.ko.md)

For background workers or scripts, use `createApplicationContext` to skip HTTP setup.

```typescript
import { FluoFactory } from '@fluojs/runtime';

const context = await FluoFactory.createApplicationContext(AppModule);

// Resolve a service directly from the container
const userService = await context.get(UserService);
await userService.doWork();

await context.close();
```
