# 애플리케이션 컨텍스트 (HTTP 제외)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./context.md)

백그라운드 워커나 스크립트의 경우, `createApplicationContext`를 사용하여 HTTP 설정을 건너뛸 수 있습니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';

const context = await FluoFactory.createApplicationContext(AppModule);

// 컨테이너에서 직접 서비스 해석
const userService = await context.get(UserService);
await userService.doWork();

await context.close();
```
