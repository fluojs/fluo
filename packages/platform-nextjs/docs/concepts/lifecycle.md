# Lifecycle

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lifecycle.ko.md)

The backend module performs ordinary Fluo bootstrap once when the first route
request imports it:

```typescript
const nextAdapter = NextHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
});
await app.listen();
```

The route handler caches one loader promise, so concurrent first requests share
the same backend import and startup. Application code owns the normal Fluo
`Application`. Calling
`Application.close()` runs the standard shutdown lifecycle and closes the
adapter. Requests sent afterward receive HTTP 503 problem JSON.

```typescript
await app.close('manual shutdown');
```

Next.js owns process startup and shutdown. The package does not register
process signal handlers or automatically create a second application after
explicit close.
