# NestJS Migration Contract Differences

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./nestjs-migration.ko.md)

Generated documents are not a one-to-one NestJS Swagger compatibility layer. By default, fluo adds `400`, `401`, `403`, `404`, and `500` responses that do not replace explicitly declared responses, and includes the shared `ErrorResponse` schema. Verify the generated error contract before regenerating clients; set `defaultErrorResponsesPolicy: 'omit'` when the legacy document must not receive those default responses.

In the default `ErrorResponse`, `error.details[].source` is optional. When present, it is one of the `MetadataSource` values: `path`, `query`, `header`, `cookie`, `body`, or `files`. The `files` value identifies validation errors for uploaded files; it does not imply automatic inference of file schemas in request bodies.

Fluo derives each `operationId` deterministically from the controller tag, handler name, HTTP method, and normalized path. Collisions receive numeric suffixes. If generated clients rely on legacy identifiers, rename the generated operation IDs in `documentTransform` before the document is served, then verify the transformed document with the client generator.

With `forRootAsync(...)`, `documentPath` and `uiPath` are outer registration options because their routes are compiled before `useFactory(...)` resolves. Keep those paths beside `inject` and `useFactory`; return only document configuration from the factory. A path returned by the factory cannot reconfigure the already-registered routes.
