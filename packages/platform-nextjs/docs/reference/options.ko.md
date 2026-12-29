# Options

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./options.md)

```typescript
const nextAdapter = NextHttpApplicationAdapter.create({
  maxBodySize: 1_048_576,
  rawBody: true,
});
const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
  // Ordinary Fluo CreateApplicationOptions stay here.
});
await app.listen();
```

- `maxBodySize`: 생략하거나 요청 본문 최대 바이트 수를 음수가 아닌 안전한 정수로 지정
- `rawBody`: 생략, `undefined`, 원시 boolean만 허용. `true`이면 파싱한 요청의 바이트를 `context.request.rawBody`에 보존
- `headRouting`: 생략, `undefined`, `'explicit-or-get'`만 허용. `'explicit-or-get'`으로 라우팅과 본문 없는 HEAD 수명주기를 활성화. [HEAD Routing](./head.ko.md#head-routing) 참조
- Fluo runtime options는 일반 `FluoFactory.create()` options에 유지

`new NextHttpApplicationAdapter(options)`와
`NextHttpApplicationAdapter.create(options)`는 `headRouting`, `rawBody`, 또는
`maxBodySize` 값이 잘못되면 root에서 export하는 `InvalidNextAdapterOptionError`를
동기적으로 던집니다. 유효한 설정의 동작은 그대로입니다. `null`이나 `'true'`와 같이
지원하지 않는 값을 전달하던 JavaScript 호출자는 옵션을 생략하거나 허용된 값으로 바꾸세요.
