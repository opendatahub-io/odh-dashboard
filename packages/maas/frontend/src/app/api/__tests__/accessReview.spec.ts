import * as modArchCore from 'mod-arch-core';
import { checkAccessViaBFF, type AccessReviewRequest } from '~/app/api/accessReview';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  handleRestFailures: jest.fn((p: Promise<unknown>) => p),
  restCREATE: jest.fn(),
}));

const mockRestCREATE = jest.mocked(modArchCore.restCREATE);
const mockHandleRestFailures = jest.mocked(modArchCore.handleRestFailures);

const validRequest: AccessReviewRequest = {
  group: 'maas.opendatahub.io',
  resource: 'subscriptions',
  verb: 'delete',
  namespace: 'maas-system',
  name: 'test-sub',
};

describe('checkAccessViaBFF', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should POST to the access-review endpoint with correct URL and body', async () => {
    mockRestCREATE.mockResolvedValue({ data: { allowed: true } });

    await checkAccessViaBFF()({} as never, validRequest);

    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/access-review'),
      validRequest,
      {},
      {},
    );
    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/maas/api/v1/access-review',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('should forward hostPath and opts to restCREATE', async () => {
    mockRestCREATE.mockResolvedValue({ data: { allowed: true } });
    const opts = { signal: new AbortController().signal } as unknown as never;

    await checkAccessViaBFF('/custom-host')(opts, validRequest);

    expect(mockRestCREATE).toHaveBeenCalledWith(
      '/custom-host',
      expect.anything(),
      validRequest,
      {},
      opts,
    );
  });

  it('should resolve with allowed true', async () => {
    mockRestCREATE.mockResolvedValue({ data: { allowed: true } });

    const result = await checkAccessViaBFF()({} as never, validRequest);

    expect(result).toEqual({ allowed: true });
  });

  it('should resolve with allowed false', async () => {
    mockRestCREATE.mockResolvedValue({ data: { allowed: false } });

    const result = await checkAccessViaBFF()({} as never, validRequest);

    expect(result).toEqual({ allowed: false });
  });

  it('should throw for a response missing the data envelope', async () => {
    mockRestCREATE.mockResolvedValue({ allowed: true });

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw when allowed is missing', async () => {
    mockRestCREATE.mockResolvedValue({ data: {} });

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw when allowed is not a boolean', async () => {
    mockRestCREATE.mockResolvedValue({ data: { allowed: 'true' } });

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw when data is an array', async () => {
    mockRestCREATE.mockResolvedValue({ data: [{ allowed: true }] });

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw when data is null', async () => {
    mockRestCREATE.mockResolvedValue({ data: null });

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should propagate HTTP rejection via handleRestFailures', async () => {
    const httpError = new Error('Network error');
    mockRestCREATE.mockResolvedValue({ data: { allowed: true } });
    mockHandleRestFailures.mockImplementation(() => Promise.reject(httpError));

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow('Network error');
  });

  it('should propagate rejection when handleRestFailures rejects', async () => {
    const wrappedError = new Error('403 Forbidden');
    mockRestCREATE.mockResolvedValue({ data: { allowed: true } });
    mockHandleRestFailures.mockImplementation(() => Promise.reject(wrappedError));

    await expect(checkAccessViaBFF()({} as never, validRequest)).rejects.toThrow('403 Forbidden');
  });
});
