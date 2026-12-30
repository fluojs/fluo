import { describe, expect, it } from 'vitest';

import { createSwaggerUiHtml, resolveSwaggerUiAssets } from './swagger-ui.js';

describe('Swagger UI document URL', () => {
  for (const prefix of ['', '/api', '/api/v1', '/docs/public']) {
    it.each([
      { uiPath: '/docs', pathname: '/docs' },
      { uiPath: '/reference/custom', pathname: '/reference/custom' },
      { uiPath: '/docs/:audience', pathname: '/docs/public' },
      { uiPath: '/docs/:audience', pathname: '/docs/admin' },
      { uiPath: '/:audience/docs/:version', pathname: '/public/docs/v1' },
      { uiPath: '/docs/^v1.$|/:audience', pathname: '/docs/^v1.$|/public' },
      { uiPath: '/', pathname: '/' },
    ])(`resolves $uiPath at $pathname with prefix "${prefix}" to its own document`, ({ uiPath, pathname }) => {
      const html = createSwaggerUiHtml('Docs API', resolveSwaggerUiAssets(undefined), {
        documentPath: '/openapi/public-$&.json',
        uiPath,
      });
      const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
      if (!script) {
        throw new Error('Expected the Swagger UI inline script.');
      }

      for (const trailingSlash of ['', '/']) {
        const options: unknown[] = [];
        const publicPath = uiPath === '/' ? `${prefix}${trailingSlash}` || '/' : `${prefix}${pathname}${trailingSlash}`;
        const window = { location: { pathname: publicPath } };
        new Function('window', 'SwaggerUIBundle', script)(window, (value: unknown) => options.push(value));

        expect(options).toEqual([{ dom_id: '#swagger-ui', url: `${prefix}/openapi/public-$&.json` }]);
        expect(window).not.toHaveProperty('ui');
      }
    });
  }

  it('serializes route strings without allowing them to escape the inline script', () => {
    const documentPath = '/openapi/"</script><script>alert(1)</script>&.json';
    const uiPath = '/docs/"</script>';
    const html = createSwaggerUiHtml(
      '<Docs & "API">',
      {
        cssUrl: '/assets/ui.css?theme="dark"&mode=<safe>',
        jsBundleUrl: '/assets/ui.js?mode=<safe>',
      },
      { documentPath, uiPath },
    );
    const scripts = [...html.matchAll(/<script>\s*([\s\S]*?)<\/script>/g)];
    const script = scripts[0]?.[1];
    if (!script) {
      throw new Error('Expected the Swagger UI inline script.');
    }
    const options: unknown[] = [];

    new Function('window', 'SwaggerUIBundle', script)({ location: { pathname: uiPath } }, (value: unknown) =>
      options.push(value),
    );

    expect(scripts).toHaveLength(1);
    expect(options).toEqual([{ dom_id: '#swagger-ui', url: documentPath }]);
    expect(html).toContain('&lt;Docs &amp; &quot;API&quot;&gt;');
    expect(html).toContain('/assets/ui.css?theme=&quot;dark&quot;&amp;mode=&lt;safe&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});
