import axios from '@odh-dashboard/ui-core/utilities/axios';
import { mockBrandingSettings } from '#~/__mocks__/mockBrandingSettings';
import {
  BrandingApiError,
  getBrandingFileUrl,
  getBrandingSettings,
  resetBrandingSettings,
  saveBrandingSettings,
} from '#~/services/brandingSettingsService';

jest.mock('@odh-dashboard/ui-core/utilities/axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

const mockAxios = jest.mocked(axios);
const URL = '/core-bff/api/v1/branding/settings';

const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data },
  });

const NO_ANSWER = 'The server did not answer. Try again.';
const NOT_PROCESSED = 'The server could not process the request.';

describe('getBrandingFileUrl', () => {
  it('should give a changed file a new address', () => {
    expect(getBrandingFileUrl('logoDark', 'abc')).toBe(`${URL}/files/logoDark?v=abc`);
  });
});

describe('getBrandingSettings', () => {
  it('should return the settings', async () => {
    const settings = mockBrandingSettings();
    mockAxios.get.mockResolvedValue({ data: settings });
    const { signal } = new AbortController();

    await expect(getBrandingSettings(signal)).resolves.toStrictEqual(settings);
    expect(mockAxios.get).toHaveBeenCalledWith(URL, { signal });
  });

  it('should report a page instead of JSON as a missing settings API', async () => {
    mockAxios.get.mockResolvedValue({ data: '<!doctype html><html></html>' });

    await expect(getBrandingSettings()).rejects.toMatchObject({
      name: 'BrandingApiError',
      status: 404,
    });
  });

  // The Node bodies are those of backend/src/routes/module-federation.ts and @fastify/reply-from.
  it.each([
    ['core-bff', 500, { error: { code: 'X', message: 'from core-bff' } }, 'from core-bff'],
    [
      'core-bff without the API server',
      503,
      { error: { code: 'X', message: 'the upstream service is temporarily unavailable' } },
      NO_ANSWER,
    ],
    [
      'Node while core-bff restarts',
      503,
      {
        error: 'Service Unavailable',
        message: "Module federation service 'coreBff' is currently unavailable",
        statusCode: 503,
      },
      NO_ANSWER,
    ],
    [
      'Node when core-bff is too slow',
      504,
      {
        statusCode: 504,
        code: 'FST_REPLY_FROM_GATEWAY_TIMEOUT',
        error: 'Gateway Timeout',
        message: 'Gateway Timeout',
      },
      NO_ANSWER,
    ],
    [
      'Node when core-bff drops the connection',
      500,
      {
        statusCode: 500,
        code: 'FST_REPLY_FROM_INTERNAL_SERVER_ERROR',
        error: 'Internal Server Error',
        message: 'socket hang up',
      },
      NOT_PROCESSED,
    ],
    ['a body with no error in it', 500, { error: null }, NOT_PROCESSED],
    ['an empty message', 400, { error: { message: '' } }, NOT_PROCESSED],
    ['a message that is no text', 400, { error: { message: {} } }, NOT_PROCESSED],
    ['a gateway without a body', 503, undefined, NO_ANSWER],
    ['a gateway with a page', 503, '<html><body>503</body></html>', NO_ANSWER],
    ['a sign-in page', 401, '<html><body>Sign in</body></html>', NOT_PROCESSED],
    ['a size limit without a body', 413, undefined, NOT_PROCESSED],
  ])(
    'should keep the status and show no internal text for %s (%s)',
    async (_, status, body, message) => {
      mockAxios.get.mockRejectedValue(httpError(status, body));

      const error = await getBrandingSettings().catch((e) => e);
      expect(error).toBeInstanceOf(BrandingApiError);
      expect(error).toMatchObject({ status, message });
    },
  );

  it('should report a request that got no answer', async () => {
    mockAxios.get.mockRejectedValue(new Error('Network Error'));

    await expect(getBrandingSettings()).rejects.toMatchObject({
      status: undefined,
      message: NO_ANSWER,
    });
  });
});

describe.each([
  ['the loaded version', '42', { 'If-Match': '42' }],
  ['* when nothing was there', '', { 'If-None-Match': '*' }],
])('writes with a precondition: %s', (_, resourceVersion, headers) => {
  it('should save with exactly that one', async () => {
    const saved = mockBrandingSettings({ resourceVersion: '43' });
    mockAxios.put.mockResolvedValue({ data: saved });
    const formData = new FormData();

    await expect(saveBrandingSettings(formData, resourceVersion)).resolves.toStrictEqual(saved);
    expect(mockAxios.put).toHaveBeenCalledWith(URL, formData, { headers });
  });

  it('should reset with exactly that one', async () => {
    mockAxios.delete.mockResolvedValue({ status: 204, data: '' });

    await expect(resetBrandingSettings(resourceVersion)).resolves.toBeUndefined();
    expect(mockAxios.delete).toHaveBeenCalledWith(URL, { headers });
  });
});

describe('refused writes', () => {
  const body = { error: { code: 'CONFLICT', message: 'the branding settings were changed' } };

  it('should pass on the status and the message', async () => {
    mockAxios.put.mockRejectedValue(httpError(409, body));
    mockAxios.delete.mockRejectedValue(httpError(409, body));
    const expected = { status: 409, message: 'the branding settings were changed' };

    await expect(saveBrandingSettings(new FormData(), '1')).rejects.toMatchObject(expected);
    await expect(resetBrandingSettings('1')).rejects.toMatchObject(expected);
  });

  it.each([502, 504])(
    'should say that there was no answer for a %s without a body',
    async (status) => {
      mockAxios.put.mockRejectedValue(httpError(status));
      mockAxios.delete.mockRejectedValue(httpError(status));
      const expected = { status, message: NO_ANSWER };

      await expect(saveBrandingSettings(new FormData(), '1')).rejects.toMatchObject(expected);
      await expect(resetBrandingSettings('1')).rejects.toMatchObject(expected);
    },
  );
});
