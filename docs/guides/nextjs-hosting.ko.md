# Next.js에서 HTTP 앱 호스팅하기

[English](./nextjs-hosting.md)

소켓은 Next.js가 소유합니다. `src/backend.ts`에서 어댑터를 라우터에 노출하기 전에 Fluo 디스패처를 연결하세요.

```ts
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app';

export const nextAdapter = NextHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, { adapter: nextAdapter });
await app.listen();
```

`app/api/[[...path]]/route.ts`에서 첫 요청이 들어올 때 백엔드를 로드합니다. 핸들러는 패키지 루트가 아닌 App Router subpath에서 가져오세요.

```ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';

export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } =
  createNextAppRouterHandler(() => import('../../../src/backend').then(({ nextAdapter }) => nextAdapter));
```

Pages Router, 지원 런타임, 컴파일러 설정은 [어댑터 문서](../../packages/platform-nextjs/docs/README.ko.md)를 참고하세요.
