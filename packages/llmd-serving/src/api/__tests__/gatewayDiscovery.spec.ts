import { getGatewayOptions, isGatewayOption } from '../gatewayDiscovery';

const originalFetch = global.fetch;
const mockBody = jest.fn();
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: mockBody });
  mockBody.mockReset();
  global.fetch = fetchMock;
});

afterAll(() => {
  global.fetch = originalFetch;
});

describe('isGatewayOption', () => {
  it.each([
    { name: '', namespace: 'ns' },
    { name: 'gateway', namespace: ' ' },
    { name: 'gateway', namespace: 'ns', status: 'Invalid' },
    { name: 'gateway', namespace: 'ns', status: 123 },
  ])('rejects malformed gateway fields: %p', (value) => {
    expect(isGatewayOption(value)).toBe(false);
  });

  it('accepts required fields and supported optional fields', () => {
    expect(
      isGatewayOption({
        name: 'gateway',
        namespace: 'ns',
        listener: 'https',
        status: 'Ready',
        displayName: 'Gateway',
        description: 'Gateway description',
      }),
    ).toBe(true);
  });
});

describe('getGatewayOptions', () => {
  it.each([403, 404, 502, 503])('rejects HTTP failures (%s)', async (status) => {
    fetchMock.mockResolvedValue({ ok: false, status });
    await expect(getGatewayOptions('ns')).rejects.toThrow('Gateway discovery failed.');
    expect(mockBody).not.toHaveBeenCalled();
  });

  it('rejects invalid payloads', async () => {
    mockBody.mockResolvedValue({ gateways: [{ name: 123 }] });
    await expect(getGatewayOptions('ns')).rejects.toThrow(
      'Invalid response from gateway discovery API.',
    );
  });

  it('preserves cancellation while reading the response', async () => {
    const error = new DOMException('Cancelled', 'AbortError');
    mockBody.mockRejectedValueOnce(error);
    await expect(getGatewayOptions('ns')).rejects.toBe(error);
  });

  it('requires a namespace before requesting discovery', async () => {
    await expect(getGatewayOptions(' ')).rejects.toThrow('Namespace is required');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls the legacy endpoint with the selected namespace', async () => {
    mockBody.mockResolvedValue({
      gateways: [{ name: 'gateway', namespace: 'test-ns' }],
    });

    await getGatewayOptions('test-ns');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/service/model-serving/api/v1/gateways?namespace=test-ns',
      { method: 'GET' },
    );
  });

  it('returns an empty array when gateways is empty', async () => {
    mockBody.mockResolvedValue({ gateways: [] });
    await expect(getGatewayOptions('ns')).resolves.toEqual([]);
  });
});
