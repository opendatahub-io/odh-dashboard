import http from 'http';
import https from 'https';
import type { FastifyBaseLogger } from 'fastify';
import type { ModuleFederationConfig } from '@odh-dashboard/app-config';
import { getTrustedCAs } from './caBundles';
import {
  CORE_BFF_FEDERATION_NAME,
  getPodLocalServiceAddress,
  PodLocalServiceAddress,
} from './podLocalService';

/** Branding is on in Node only when the core-bff entry has a proxy for this path. */
export const CORE_BFF_API_PATH = '/core-bff/api';
/** The core-bff route that writes the brand into a page. */
export const PAGE_BRANDING_PATH = '/page-branding';
/** Where the brand files are served, by core-bff and through Node. */
export const BRANDING_PATH = '/branding';
export const PAGE_BRANDING_TIMEOUT_MS = 1000;
/** Above core-bff's 1 s catch-up read for a file version it has not read yet. */
export const BRANDING_ASSET_TIMEOUT_MS = 2000;
/** core-bff refuses a page over 4 MiB; a page over 4 Mi characters is not sent. */
export const MAX_PAGE_BRANDING_CHARS = 4 * 1024 * 1024;

const SKIPPED = 'Page branding skipped, serving the page unbranded';

type ModuleFederationProxy = NonNullable<ModuleFederationConfig['proxyService']>[number];

/** The core-bff API proxy of the module federation config, when there is one. */
const getCoreBffApiProxy = (configs: ModuleFederationConfig[]): ModuleFederationProxy | undefined =>
  configs
    .find((config) => config.name === CORE_BFF_FEDERATION_NAME)
    ?.proxyService?.find((proxy) => proxy.path === CORE_BFF_API_PATH);

/** The address of the core-bff in this pod, used for the brand; undefined when branding is off. */
export const getBrandingAddress = (
  configs: ModuleFederationConfig[],
): PodLocalServiceAddress | undefined => {
  const proxy = getCoreBffApiProxy(configs);
  if (!proxy) {
    return undefined;
  }
  return getPodLocalServiceAddress({
    tls: proxy.tls,
    service: { ...proxy.service, namespace: proxy.service.namespace ?? process.env.OC_PROJECT },
    local: proxy.localService,
  });
};

type Answer = { status: number; type: string; body: string };

const postPage = (address: PodLocalServiceAddress, page: string, signal: AbortSignal) =>
  new Promise<Answer>((resolve, reject) => {
    const url = new URL(PAGE_BRANDING_PATH, address.upstream);
    const body = Buffer.from(page, 'utf8');
    const options: https.RequestOptions = {
      method: 'POST',
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length },
      signal,
    };
    if (url.protocol === 'https:') {
      // Certificate checks stay on, against the trusted bundle and the Service name. They are set on
      // explicitly because the dev scripts turn Node's default off (NODE_TLS_REJECT_UNAUTHORIZED=0).
      options.ca = getTrustedCAs();
      options.servername = address.connect?.servername;
      options.rejectUnauthorized = true;
    }
    const request = (url.protocol === 'https:' ? https : http).request(url, options, (response) => {
      let text = '';
      response
        .setEncoding('utf8')
        .on('data', (chunk: string) => {
          text += chunk;
        })
        .on('error', reject)
        .on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            type: (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(),
            body: text,
          }),
        );
    });
    request.on('error', reject);
    request.end(body);
  });

// Not `instanceof Error`: a socket error can come from another realm (as under Jest). A refused
// localhost address that resolves to both ::1 and 127.0.0.1 rejects with an AggregateError whose
// message is empty, so the reason then comes from its code, or from the errors it holds.
const messageOf = (e: unknown): string => {
  if (typeof e !== 'object' || e === null) {
    return String(e);
  }
  if ('message' in e && e.message) {
    return String(e.message);
  }
  if ('code' in e && e.code) {
    return String(e.code);
  }
  if ('errors' in e && Array.isArray(e.errors) && e.errors.length > 0) {
    return e.errors.map(messageOf).join('; ');
  }
  return String(e);
};

/** What the page fallback of core-bff sends when it has no index.html (serveIndexHTML in routes.go). */
const FALLBACK_WITHOUT_INDEX_HTML = 'document unavailable';

/**
 * A core-bff without the route answers from its page fallback: 200 text/html, or 500 text/plain
 * with a fixed body when it has no index.html. Any other HTML or text answer is a real error.
 */
const isMissingRoute = ({ status, type, body }: Answer): boolean =>
  (status === 200 && type === 'text/html') ||
  (status === 500 && type === 'text/plain' && body.trim() === FALLBACK_WITHOUT_INDEX_HTML);

/**
 * Sends the page Node rendered, before the CSP nonce is filled in, to the core-bff in this pod and
 * returns it with the brand. With no brand, a 404 or a core-bff without the route, the page comes
 * back as it is and nothing is logged. A slow, down or failing core-bff also gives the page back as
 * it is, with one warning that says why.
 */
export const brandPage = async (
  address: PodLocalServiceAddress,
  page: string,
  log: FastifyBaseLogger,
): Promise<string> => {
  if (page.length > MAX_PAGE_BRANDING_CHARS) {
    log.warn(`${SKIPPED}: the page is over ${MAX_PAGE_BRANDING_CHARS} characters`);
    return page;
  }
  const signal = AbortSignal.timeout(PAGE_BRANDING_TIMEOUT_MS);
  let answer: Answer;
  try {
    answer = await postPage(address, page, signal);
  } catch (e) {
    log.warn(
      `${SKIPPED}: ${
        signal.aborted ? `no answer within ${PAGE_BRANDING_TIMEOUT_MS} ms` : messageOf(e)
      }`,
    );
    return page;
  }
  if (answer.status === 200 && answer.type === 'text/plain') {
    return answer.body;
  }
  if (answer.status === 204 || answer.status === 404 || isMissingRoute(answer)) {
    return page;
  }
  log.warn(`${SKIPPED}: core-bff answered ${answer.status}`);
  return page;
};
