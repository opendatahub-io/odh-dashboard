import type { PageBranding } from '@odh-dashboard/ui-core/utilities/branding';

/**
 * Serves the page at `pathname`, the dashboard's by default, with a brand block right after the title, as
 * core-bff does. A string goes into the block as it is, to test a broken block.
 */
export const interceptPageBranding = (brand: PageBranding | string, pathname = '/'): void => {
  const block = typeof brand === 'string' ? brand : JSON.stringify(brand).replace(/</g, '\\u003c');

  cy.request<string>(pathname).then(({ body }) => {
    cy.intercept(
      { method: 'GET', pathname, resourceType: 'document' },
      {
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: body.replace(
          '</title>',
          () => `</title><script id="branding-json" type="application/json">${block}</script>`,
        ),
      },
    );
  });
};

/** Serves an SVG of the given size for every brand logo of the UI at `basePath`, which must end with a slash. */
export const interceptBrandLogos = (
  { width, height } = { width: 120, height: 36 },
  basePath = '/',
): void => {
  cy.intercept(
    { method: 'GET', pathname: `${basePath}branding/*` },
    {
      headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#06c"/></svg>`,
    },
  );
};
