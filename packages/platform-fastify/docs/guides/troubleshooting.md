# Troubleshooting

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./troubleshooting.ko.md)

- **CORS Errors**: Ensure you're using the `cors` bootstrap option. Since Fastify's native CORS plugin is not registered, only the fluo-managed CORS logic applies.
- **Middleware Issues**: The `middleware` option accepts runtime-level `MiddlewareLike[]` functions. These are not Fastify plugins and follow the standard middleware interface used across fluo adapters.
- **Logging**: The native Fastify logger is disabled. Explicitly supply `createConsoleApplicationLogger()` or a custom `ApplicationLogger` to Factory.
- **Global Prefix**: Use `globalPrefixExclude` to prevent the prefix from being applied to internal routes or health check endpoints.
- **Malformed Cookies**: Malformed cookie headers are preserved rather than failing the request.
- **HTTPS startup**: Use Node.js `^24.11.0 || ^26.0.0` and pass certificate material under the adapter `https` option when the Fastify process owns TLS. If TLS is terminated by infrastructure, keep the adapter on plain HTTP behind that boundary.
- **Startup and shutdown failures**: When startup and Fastify `onClose` both fail, callers receive the original startup rejection with the close failure in `cause` only when `cause` can be read, written, and read back. Otherwise, callers receive a startup-first `AggregateError` whose `errors[0]` is the startup rejection and whose `errors[1]` is the close failure.
