# Type-only converter wire input

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./converters.ko.md)

`HttpWire<Server, Wire>` distinguishes raw HTTP input from a converted DTO property
for compiler tooling. It is type-only and does not install conversion or validation:

```ts
import { Convert, FromQuery, type HttpWire } from '@fluojs/http';

class SearchInput {
  @Convert({ convert(value: unknown) { return Number(value); } })
  @FromQuery('page')
  page: HttpWire<number, string> = 1;
}
```

Use the same declaration for fields affected by global converter chains.
`@Convert` retains its existing converter instance/DI-token contract; an arrow function
is not a converter constructor. The compiled binder supplies source aliases and
`@Optional()` omission policy. Required missing input is still rejected, while only
an optional binding preserves an initializer when its input is absent.

Tooling projections retain actual controller/DTO identity and never instantiate DTOs
or execute converters. HTTP mapping also records authoritative `versionSelection`;
React typegen supports provenance-backed URI hrefs and rejects unsupported
header/media/custom requirements rather than guessing from a `/v2` path.
Path placeholders remain compiled route names; query/body contracts distinguish DTO
properties from `@FromQuery`/`@FromBody` aliases. Browser wire values are text or
repeated text, not already-converted DTO values. Neither a generated href nor
`HttpWire` bypasses runtime required-input checks, validators, guards or CSRF policy.
See the [React end-to-end types contract](../../../../docs/contracts/react-end-to-end-types.md).
