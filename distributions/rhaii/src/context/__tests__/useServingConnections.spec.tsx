import { renderHook, waitFor } from '@testing-library/react';
import { setUtilsConfig } from '@openshift/dynamic-plugin-sdk-utils';
import { useServingConnections } from '../useServingConnections';
import { k8sFetch } from '../k8sFetch';

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

// The SDK parses text; transport errors parse JSON. Neither path needs a browser Response body.
const response = (body: unknown, status = 201): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as Response);

const connectionSecret = {
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: {
    name: 'saved-uri',
    namespace: 'model-project',
    labels: { 'opendatahub.io/dashboard': 'true' },
    annotations: {
      'openshift.io/display-name': 'Saved URI',
      'opendatahub.io/connection-type-ref': 'uri-v1',
      'opendatahub.io/connection-type': 'uri',
    },
  },
  stringData: { URI: 'hf://model' },
};

const plainSecret = {
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: {
    name: 'not-a-connection',
    namespace: 'model-project',
    labels: { 'opendatahub.io/dashboard': 'true' },
  },
  stringData: { token: 'value' },
};

beforeAll(() => {
  setUtilsConfig({
    appFetch: k8sFetch,
    wsAppSettings: async () => ({ host: 'ws://localhost', subProtocols: [] }),
  });
});

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('useServingConnections', () => {
  it.each([false, true])(
    'should filter unresolved connection types unless compatibility is bypassed (%s)',
    async (skipCompatibilityCheck) => {
      const withType = (ref: string, protocol: string) => ({
        ...connectionSecret,
        metadata: {
          ...connectionSecret.metadata,
          name: ref,
          annotations: {
            'opendatahub.io/connection-type-ref': ref,
            'opendatahub.io/connection-type-protocol': protocol,
          },
        },
        stringData: protocol === 'uri' ? connectionSecret.stringData : {},
      });
      fetchMock.mockResolvedValueOnce(
        response({
          apiVersion: 'v1',
          kind: 'SecretList',
          items: [
            connectionSecret,
            withType('legacy-uri', 'uri'),
            withType('s3-v1', 's3'),
            withType('oci-v1', 'oci'),
            withType('unknown', 'unknown'),
            plainSecret,
          ],
        }),
      );
      const { result } = renderHook(() =>
        useServingConnections('model-project', true, skipCompatibilityCheck),
      );

      await waitFor(() => expect(result.current[1]).toBe(true));
      expect(result.current[0].map((connection) => connection.metadata.name)).toEqual(
        skipCompatibilityCheck
          ? ['saved-uri', 'legacy-uri', 's3-v1', 'oci-v1', 'unknown']
          : ['saved-uri', 'legacy-uri'],
      );
    },
  );

  it('should list only connection secrets through the transport', async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        apiVersion: 'v1',
        kind: 'SecretList',
        items: [connectionSecret, plainSecret],
      }),
    );
    const { result } = renderHook(() => useServingConnections('model-project', true, false));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0].map((c) => c.metadata.name)).toEqual(['saved-uri']);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/k8s/api/v1/namespaces/model-project/secrets',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('should abort the listing on unmount', async () => {
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>(() => {
          // Stays pending: the abort is what ends it.
        }),
    );
    const { unmount } = renderHook(() => useServingConnections('model-project', true, false));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const { signal } = fetchMock.mock.calls[0][1] as RequestInit;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('should list by the dashboard label when hidden connections are excluded', async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        apiVersion: 'v1',
        kind: 'SecretList',
        items: [connectionSecret],
      }),
    );
    const { result } = renderHook(() => useServingConnections('model-project'));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0].map((c) => c.metadata.name)).toEqual(['saved-uri']);
    expect(fetchMock.mock.calls[0][0]).toContain('labelSelector=');
    expect(fetchMock.mock.calls[0][1]).toEqual(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("should not serve the previous namespace's connections after a denied switch", async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return url.includes('namespaces/model-project')
        ? Promise.resolve(
            response({
              apiVersion: 'v1',
              kind: 'SecretList',
              items: [connectionSecret],
            }),
          )
        : Promise.resolve(response({ message: 'secrets is forbidden' }, 403));
    });

    const { result, rerender } = renderHook(
      ({ namespace }: { namespace: string }) => useServingConnections(namespace, true, false),
      { initialProps: { namespace: 'model-project' } },
    );

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toHaveLength(1);

    rerender({ namespace: 'other-project' });

    await waitFor(() => expect(result.current[2]).toBeDefined());
    expect(result.current[0]).toEqual([]);
    expect(result.current[1]).toBe(false);
  });
});
