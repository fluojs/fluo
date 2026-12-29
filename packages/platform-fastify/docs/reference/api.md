# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `FastifyHttpApplicationAdapter.create(options)`: Recommended factory for the Fastify adapter. `options` includes transport startup knobs such as `host`, `port`, and Node.js `https` server options. `options.multipart` configures limits such as `maxFileSize`, `maxFiles`, and `maxTotalSize`.
- `isFastifyMultipartTooLargeError(error)`: Detects multipart limit errors across Fastify error shapes.
- `FastifyHttpApplicationAdapter`: The core adapter implementation.
- Option types: `FastifyAdapterOptions`.
