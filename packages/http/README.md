# @fluojs/http

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

`Principal` is declared by `@fluojs/auth` and re-exported here with the same mutable contract. Authentication guards, credentials and challenges belong to `@fluojs/auth-http`; HTTP does not depend back on that integration.

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

The HTTP execution layer that turns route metadata into a request pipeline with binding, validation, guards, interceptors, and response writing.

<a id="when-to-use"></a>

## Overview

Use this package when you need to:

- define REST-style controllers with decorators such as `@Controller`, `@Get`, and `@Post`
- bind request data into DTOs with `@FromBody`, `@FromPath`, `@FromQuery`, and related decorators
- run guards, interceptors, and middleware in a predictable request lifecycle
- access the active request through `RequestContext` without passing it through every function

## Installation

```bash
npm install @fluojs/http
```

## Quick Start

This is a DTO/controller declaration fragment. Also install `@fluojs/validation` and register `UserController` in the application module's `controllers`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for the HTTP listener and decorator configuration.

```ts
import { Controller, FromBody, FromPath, Get, Post, RequestDto } from '@fluojs/http';
import { IsString, MinLength } from '@fluojs/validation';

class CreateUserDto {
  @FromBody()
  @IsString()
  @MinLength(3)
  name = '';
}

class FindUserParamsDto {
  @FromPath('id')
  id = '';
}

@Controller('/users')
export class UserController {
  @Post('/')
  @RequestDto(CreateUserDto)
  create(input: CreateUserDto) {
    return { id: '1', name: input.name };
  }

  @Get('/:id')
  @RequestDto(FindUserParamsDto)
  getById(input: FindUserParamsDto) {
    return { id: input.id, name: 'John Doe' };
  }
}
```

Initialize decorated DTO fields, as shown above, or declare them optional. A definite assignment assertion such as `name!: string` does not compile with the Babel decorator configuration Fluo ships, which rejects a definitely assigned field on a decorated class with `Definitely assigned fields cannot be initialized here, but only in the constructor`.

## Core APIs

`Controller` · `Get` · `Post` · `RequestDto` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Errors use JSON by default. HTML error documents require an application-supplied provider.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="static-asset-delivery"></a>[Static Asset Delivery](./docs/guides/static-assets.md)
- <a id="optional-route-paths"></a><a id="route-path-contract"></a><a id="custom-http-method-contract"></a><a id="versioning"></a>[Route paths, methods and versioning](./docs/guides/routing.md)
- <a id="cors-origin-variance"></a><a id="portable-header-helpers"></a>[CORS and portable headers](./docs/guides/headers.md)
- <a id="content-negotiation"></a>[Content negotiation](./docs/guides/content-negotiation.md)
- <a id="common-patterns"></a><a id="explicit-input-policies"></a><a id="standard-schema-output-binding"></a>[Explicit input policies](./docs/guides/input-policies.md)
- <a id="guards-and-interceptors"></a>[Guards and interceptors](./docs/guides/guards.md)
- <a id="request-observers"></a><a id="access-logging"></a>[Request observers](./docs/guides/observability.md)
- <a id="async-request-context"></a><a id="request-context-helpers"></a>[Async request context · Request context helpers](./docs/guides/request-context.md)
- <a id="response-cookies"></a>[Response Cookies](./docs/guides/response-cookies.md)
- <a id="early-hints"></a>[Early Hints](./docs/guides/early-hints.md)
- <a id="http-owned-react-navigation"></a>[HTTP-Owned React Navigation](./docs/guides/react-navigation.md)
- <a id="http-error-representations"></a>[HTTP Error Representations](./docs/guides/error-responses.md)
- <a id="rate-limiting-behind-proxies"></a>[Rate limiting behind proxies](./docs/guides/proxies.md)
- <a id="server-sent-events"></a>[Server-sent events](./docs/guides/streaming.md)
- <a id="opt-in-head-selection"></a>[Opt-in HEAD Selection](./docs/guides/head-requests.md)
- <a id="conditional-requests"></a>[Conditional Requests](./docs/guides/conditional-requests.md)
- <a id="byte-range-responses"></a>[Byte Range Responses](./docs/guides/byte-ranges.md)
- <a id="progressive-native-http-forms"></a>[Progressive native HTTP forms](./docs/guides/native-forms.md)
- <a id="realtime-adapter-capabilities"></a><a id="bun-decorator-bundling-compatibility"></a><a id="public-api"></a><a id="portable-subpath-fluojshttpportable"></a><a id="internal-subpath-fluojshttpinternal"></a>[Public API](./docs/reference/api.md)
- <a id="type-only-converter-wire-input"></a>[Type-only converter wire input](./docs/reference/converters.md)
- <a id="bounded-body-parser-policy"></a><a id="adapter-capability-matrix"></a>[Bounded Body Parser Policy](./docs/reference/body-parser.md)
- <a id="fast-path-observability"></a>[Fast-path observability](./docs/concepts/fast-path.md)
- <a id="request-cleanup-and-portability"></a><a id="compatible-duplicate-copies"></a><a id="multipart-dto-fields"></a>[Request Cleanup and Portability](./docs/concepts/request-cleanup.md)
- [SSE cleanup and streaming details](./docs/server-sent-events.md)

[Progressive native HTTP forms](../../docs/contracts/react-progressive-forms.md)

[React Navigation Payload Contract](../../docs/contracts/react-navigation-payload.md)

## Related Packages

- `@fluojs/core`: stores controller, route, and DTO metadata
- `@fluojs/validation`: validates DTOs after HTTP binding
- `@fluojs/runtime`: assembles the dispatcher during application bootstrap
- `@fluojs/passport`: plugs auth guards into the same HTTP guard chain

<a id="example-sources"></a>

## Examples

- `integration-apps/realworld-api/src/users/create-user.dto.ts`
- `integration-apps/auth-jwt-passport/src/auth/auth.controller.ts`
- `packages/http/src/dispatch/dispatcher.test.ts`
