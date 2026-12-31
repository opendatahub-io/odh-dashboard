import axios from '@odh-dashboard/ui-core/utilities/axios';
import type { BrandingSettings, BrandingSlot } from '#~/pages/brandingSettings/types';

const BRANDING_SETTINGS_URL = '/core-bff/api/v1/branding/settings';

/** A failed settings call, with the HTTP status the page acts on (400, 404, 409). */
export class BrandingApiError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'BrandingApiError';
    this.status = status;
  }
}

/** core-bff sends its message in an `error` object. In the Node proxy's body, `error` is a string. */
type ErrorBody = { error?: { message?: unknown } | string | null };

/** What core-bff, the Node proxy or a gateway answers for a server it cannot reach. */
const GATEWAY_ERRORS = [502, 503, 504];

/** Only core-bff's own messages are for the admin; others name internal services or connections. */
const getErrorMessage = (response?: { status: number; data?: ErrorBody }): string => {
  if (!response || GATEWAY_ERRORS.includes(response.status)) {
    return 'The server did not answer. Try again.';
  }
  const error = response.data?.error;
  const message = typeof error === 'object' ? error?.message : undefined;
  return typeof message === 'string' && message
    ? message
    : 'The server could not process the request.';
};

const rejectWithApiError = ({
  response,
}: {
  response?: { status: number; data?: ErrorBody };
}): never => {
  throw new BrandingApiError(getErrorMessage(response), response?.status);
};

/** Every write needs exactly one precondition: the loaded version, or `*` when nothing was there. */
const getPrecondition = (resourceVersion: string): Record<string, string> =>
  resourceVersion ? { 'If-Match': resourceVersion } : { 'If-None-Match': '*' };

/** The address of a stored file. The server ignores the hash: it makes the browser load a changed file. */
export const getBrandingFileUrl = (slot: BrandingSlot, sha256: string): string =>
  `${BRANDING_SETTINGS_URL}/files/${slot}?v=${sha256}`;

export const getBrandingSettings = (signal?: AbortSignal): Promise<BrandingSettings> =>
  axios
    .get<BrandingSettings | string>(BRANDING_SETTINGS_URL, { signal })
    .catch(rejectWithApiError)
    .then(({ data }) => {
      // Without a core-bff proxy, the dashboard backend answers this path with its HTML page.
      if (typeof data === 'string') {
        throw new BrandingApiError('The branding settings are not available', 404);
      }
      return data;
    });

export const saveBrandingSettings = (
  formData: FormData,
  resourceVersion: string,
): Promise<BrandingSettings> =>
  axios
    .put<BrandingSettings>(BRANDING_SETTINGS_URL, formData, {
      headers: getPrecondition(resourceVersion),
    })
    .then((response) => response.data)
    .catch(rejectWithApiError);

export const resetBrandingSettings = (resourceVersion: string): Promise<void> =>
  axios
    .delete(BRANDING_SETTINGS_URL, { headers: getPrecondition(resourceVersion) })
    .then(() => undefined)
    .catch(rejectWithApiError);
