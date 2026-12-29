# Global Exception Filters

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./errors.ko.md)

Handle cross-cutting errors by registering filters during bootstrap.

```typescript
import { FluoFactory, type ExceptionFilterHandler } from '@fluojs/runtime';

class GlobalErrorFilter implements ExceptionFilterHandler {
  async catch(error, { response }) {
    console.error('Caught error:', error);
    response.setStatus(500);
    void response.send({ error: 'Internal Server Error' });
    return true; // Mark as handled
  }
}

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  filters: [new GlobalErrorFilter()],
});
```

## Content negotiation

`FluoFactory.create(...)` accepts `contentNegotiation` and forward
it unchanged to the HTTP dispatcher. Configure formatters once at the application boundary and use
`@Produces(...)` on routes to select their allowed representations:

```typescript
import { Controller, Get, Produces } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';

@Controller('/reports')
class ReportController {
  @Produces('application/json', 'text/plain')
  @Get('/')
  getReport() {
    return { ok: true };
  }
}

const app = await FluoFactory.create(AppModule, {
  contentNegotiation: {
    defaultMediaType: 'application/json',
    formatters: [
      { mediaType: 'application/json', format: JSON.stringify },
      { mediaType: 'text/plain', format: (value) => `plain:${JSON.stringify(value)}` },
    ],
  },
});
```

Runtime does not parse `Accept` or own response policy. `@fluojs/http` applies the documented
quality, wildcard, suffix, default, malformed-input, and 406 semantics and emits canonical
`Vary: Accept` for every successful formatter selection. Standalone application contexts do not
create an HTTP dispatcher, so they do not use this option. See the
[HTTP package contract](../../../http#content-negotiation).

## Optional HTML Error Representations

`FluoFactory.create(...)` accepts `CreateApplicationOptions.errorRepresentation`,
inherited from `BootstrapApplicationOptions.errorRepresentation`, and passes it
unchanged to the HTTP dispatcher. Register an application-owned provider when negotiated browser
requests should receive complete HTML error or not-found documents while JSON remains canonical:

```typescript
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  errorRepresentation: {
    html: {
      render({ json }) {
        return `<!doctype html><main>${json.error.status}: ${escapeHtml(json.error.message)}</main>`;
      },
    },
  },
});
```

Runtime only wires this option. `@fluojs/http` owns error classification, `Accept` negotiation,
request scope, response status and headers, `HEAD`, abort, commit, and canonical JSON fallback.
The returned string or bytes are trusted application HTML: runtime does not escape or sanitize
request-derived or error-derived values, so the provider must do so before interpolation.
Standalone application contexts do not use the option because they do not create an HTTP dispatcher.
See the [HTTP package contract](../../../http#http-error-representations).
