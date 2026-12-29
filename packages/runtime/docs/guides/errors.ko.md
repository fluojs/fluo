# 전역 예외 필터

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./errors.md)

부트스트랩 시 필터를 등록하여 횡단 관심사 에러를 처리합니다.

```typescript
import { FluoFactory, type ExceptionFilterHandler } from '@fluojs/runtime';

class GlobalErrorFilter implements ExceptionFilterHandler {
  async catch(error, { response }) {
    console.error('에러 발생:', error);
    response.setStatus(500);
    void response.send({ error: 'Internal Server Error' });
    return true; // 처리됨으로 표시
  }
}

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  filters: [new GlobalErrorFilter()],
});
```

## Content negotiation

`FluoFactory.create(...)`는 `contentNegotiation`을 받아 HTTP
dispatcher에 변경 없이 전달합니다. Application boundary에서 formatter를 한 번 구성하고 route의 허용
representation은 `@Produces(...)`로 선택하세요.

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

Runtime은 `Accept`를 parse하거나 response policy를 소유하지 않습니다. `@fluojs/http`가 문서화된
quality, wildcard, suffix, default, malformed-input, 406 의미를 적용하고 성공한 모든 formatter 선택에
canonical `Vary: Accept`를 작성합니다. Standalone application context는 HTTP dispatcher를 만들지
않으므로 이 option을 사용하지 않습니다. 자세한 내용은
[HTTP package contract](../../../http/docs/guides/content-negotiation.ko.md#content-negotiation)를 참고하세요.

## Optional HTML Error Representations

`FluoFactory.create(...)`는 `BootstrapApplicationOptions.errorRepresentation`에서
상속한 `CreateApplicationOptions.errorRepresentation`을 받아 HTTP dispatcher에
변경 없이 전달합니다. JSON을 canonical representation으로 유지하면서 negotiated browser request에 complete
HTML error/not-found document를 제공하려면 application-owned provider를 등록하세요.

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

Runtime은 이 option을 wiring만 합니다. Error classification, `Accept` negotiation, request scope, response status와
header, `HEAD`, abort, commit, canonical JSON fallback은 `@fluojs/http`가 소유합니다. 반환 string/byte는
application이 책임지는 trusted HTML입니다. Runtime은 request-derived 또는 error-derived value를 escape하거나
sanitize하지 않으므로 provider가 interpolation 전에 처리해야 합니다. Standalone application
context는 HTTP dispatcher를 생성하지 않으므로 이 option을 사용하지 않습니다. 자세한 내용은
[HTTP package contract](../../../http/docs/guides/error-responses.ko.md#http-error-representations)를 참고하세요.
