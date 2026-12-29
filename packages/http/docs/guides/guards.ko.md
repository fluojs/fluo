# 가드와 인터셉터

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./guards.md)

```ts
import { Controller, Get, UseGuards, UseInterceptors } from '@fluojs/http';

@Controller('/admin')
@UseGuards(AdminGuard)
@UseInterceptors(LoggingInterceptor)
class AdminController {
  @Get('/')
  dashboard() {
    return { data: 'secret' };
  }
}
```
