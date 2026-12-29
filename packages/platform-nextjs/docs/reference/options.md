# Options

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./options.ko.md)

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

- `maxBodySize`: omit or supply a non-negative safe integer for the maximum request body size in bytes
- `rawBody`: omit, use `undefined`, or supply a primitive boolean; `true` preserves parsed request bytes on `context.request.rawBody`
- `headRouting`: omit, use `undefined`, or supply `'explicit-or-get'` to opt in to route selection and the bodyless HEAD lifecycle; see [HEAD Routing](./head.md#head-routing)
- Fluo runtime options remain ordinary `FluoFactory.create()` options

Both `new NextHttpApplicationAdapter(options)` and
`NextHttpApplicationAdapter.create(options)` synchronously throw the root-exported
`InvalidNextAdapterOptionError` for an invalid value of `headRouting`, `rawBody`,
or `maxBodySize`. Valid settings are unchanged. JavaScript callers passing
unsupported values such as `null` or `'true'` must omit the option or use a
supported value instead.
