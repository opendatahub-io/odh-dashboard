/**
 * Reads the policy delivered with a document of the application.
 *
 * `documentUrl` defaults to the document the window is showing, and is also passed for a
 * document a spec navigated away from so each document can be classified independently.
 * The fetch reuses the browser's session, so the response is the document that URL serves.
 * Auth-proxy and gateway documents in front of the application carry no policy and are
 * outside its scope (see docs/content-security-policy.md), so only responses that contain
 * the dashboard root are treated as the dashboard document.
 *
 * The outcomes are kept distinct on purpose: collapsing a failed verification into
 * "not the dashboard document" would let a spec pass without ever checking a policy, which
 * is exactly what this guard exists to prevent. A build that predates CSP support is the
 * one case where there is nothing to verify, and it is reported as such instead of failing.
 */
export type DocumentPolicyOutcome =
  /** The dashboard shell, carrying a non-empty policy header. */
  | { status: 'verified'; policy: string }
  /** A document outside the dashboard policy boundary, or not a document at all. */
  | { status: 'not-a-dashboard-document'; detail: string }
  /** The dashboard shell was served by a build that predates CSP support. */
  | { status: 'policy-not-supported'; detail: string }
  /** The dashboard shell could not be read, or it carried no policy. Never a skip. */
  | { status: 'verification-error'; detail: string };

/** The part of a browser window this reads; `Cypress.AUTWindow` satisfies it. */
export type DocumentWindow = {
  location: { href: string };
  fetch: typeof fetch;
};

const isDashboardShell = (html: string): boolean => html.includes('id="root"');

/**
 * Whether the shell was built with CSP support. Every CSP-capable server renders the shell
 * with a nonce on its inline script, including a server that failed to substitute the
 * placeholder; a shell built before CSP support has no nonce. This distinguishes an old
 * deployment from a CSP-capable one that is missing the header, which must keep failing.
 */
const hasScriptNonce = (html: string): boolean => /<script\b[^>]*\bnonce\s*=/i.test(html);

/** Whether the loaded document was rendered by a CSP-capable build. */
export const documentHasScriptNonce = (doc: Document): boolean =>
  Array.from(doc.querySelectorAll('script')).some(
    (script) => script.hasAttribute('nonce') || (script.nonce?.length ?? 0) > 0,
  );

export const readDocumentPolicy = async (
  win: DocumentWindow,
  documentUrl: string = win.location.href,
): Promise<DocumentPolicyOutcome> => {
  let response: Response;
  let html: string;
  try {
    response = await win.fetch(documentUrl, {
      credentials: 'same-origin',
      headers: { Accept: 'text/html' },
    });
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('text/html')) {
      return {
        status: 'not-a-dashboard-document',
        detail: `the response was ${contentType || 'untyped'}, not HTML`,
      };
    }
    html = await response.text();
  } catch (error) {
    return {
      status: 'verification-error',
      detail: `fetching ${documentUrl} failed: ${String(error)}`,
    };
  }

  if (!isDashboardShell(html)) {
    return {
      status: 'not-a-dashboard-document',
      detail: 'the document does not contain the dashboard root element',
    };
  }

  const policy =
    response.headers.get('content-security-policy') ??
    response.headers.get('content-security-policy-report-only');
  if (!policy) {
    if (!hasScriptNonce(html)) {
      return {
        status: 'policy-not-supported',
        detail: 'the dashboard build predates CSP support (its shell carries no script nonce)',
      };
    }
    return {
      status: 'verification-error',
      detail: 'the dashboard document carried no Content-Security-Policy header',
    };
  }

  return { status: 'verified', policy };
};
