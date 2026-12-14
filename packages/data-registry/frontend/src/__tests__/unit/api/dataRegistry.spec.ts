/* eslint-disable camelcase */
import * as modArchCore from 'mod-arch-core';
import {
  createGenericTable,
  createLabel,
  createVolume,
  DataRegistryApiError,
  deleteCollection,
  deleteGenericTable,
  deleteVolume,
  fetchAssets,
  fetchCollections,
  fetchCollectionDetails,
  fetchGenericTable,
  fetchLabels,
  fetchVolume,
  fetchVolumes,
  is403Error,
  isConnectionError,
  updateGenericTable,
  updateVolume,
} from '~/app/api/dataRegistry';
import { mockVolumeInfo } from '~/__mocks__/mockVolumeInfo';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  restGET: jest.fn(),
}));

const mockRestGET = jest.mocked(modArchCore.restGET);

describe('fetchGenericTable', () => {
  it('should accept a legacy response without display_name', async () => {
    const legacyAsset = mockAssetResponse({
      name: 'legacy-table',
    });
    delete legacyAsset.display_name;
    mockRestGET.mockResolvedValue(legacyAsset);

    await expect(
      fetchGenericTable('test-project', 'default', 'legacy-table'),
    ).resolves.toMatchObject({ name: 'legacy-table' });
  });

  it('should accept null columns for tables without a schema', async () => {
    mockRestGET.mockResolvedValue({
      ...mockAssetResponse({ name: 'schema-less-table' }),
      columns: null,
    });

    await expect(
      fetchGenericTable('test-project', 'default', 'schema-less-table'),
    ).resolves.toMatchObject({
      name: 'schema-less-table',
      columns: null,
    });
  });

  it('should reject unsupported format values in table responses', async () => {
    mockRestGET.mockResolvedValue({
      ...mockAssetResponse({ name: 'external-table' }),
      format: 'external',
    } as never);

    await expect(fetchGenericTable('test-project', 'default', 'external-table')).rejects.toThrow();
  });
});

describe('fetchVolume', () => {
  it('should reject unsupported format values in volume responses', async () => {
    mockRestGET.mockResolvedValue({
      ...mockVolumeInfo({ name: 'pdf-volume' }),
      format: 'pdf',
    } as never);

    await expect(fetchVolume('test-project', 'default', 'pdf-volume')).rejects.toThrow();
  });

  it('should reject non-string volume properties', async () => {
    mockRestGET.mockResolvedValue({
      ...mockVolumeInfo({ name: 'invalid-volume', storage_location: 's3://bucket/documents' }),
      properties: { 'content-type': 123 },
    });

    await expect(fetchVolume('test-project', 'default', 'invalid-volume')).rejects.toThrow();
  });
});

describe('list response validation', () => {
  it('should reject malformed asset list responses', async () => {
    mockRestGET.mockResolvedValue({ assets: 'invalid' } as never);

    await expect(fetchAssets('test-project', 'default')).rejects.toThrow(
      'Data Registry response validation failed for /data-registry/api/v1/test-project/namespaces/default/generic-tables: assets: Invalid input: expected array, received string',
    );
  });

  it('should reject malformed volume list responses', async () => {
    mockRestGET.mockResolvedValue({ volumes: 'invalid' } as never);

    await expect(fetchVolumes('test-project', 'default')).rejects.toThrow(
      'Data Registry response validation failed for /data-registry/api/v1/test-project/namespaces/default/volumes: volumes: Invalid input: expected array, received string',
    );
  });

  it('should reject malformed namespace list responses', async () => {
    mockRestGET.mockResolvedValue({ namespaces: [['default'], [42]] } as never);

    await expect(fetchCollections('test-project')).rejects.toThrow(
      'Data Registry response validation failed for /data-registry/api/v1/test-project/namespaces: namespaces.1.0: Invalid input: expected string, received number',
    );
  });

  it('should reject malformed label list responses', async () => {
    mockRestGET.mockResolvedValue({ labels: [42] } as never);

    await expect(fetchLabels('test-project')).rejects.toThrow(
      'Data Registry response validation failed for /data-registry/api/v1/test-project/labels: labels.0: Invalid input: expected string, received number',
    );
  });
});

describe('fetchCollectionDetails', () => {
  it('should reject malformed namespace details responses', async () => {
    mockRestGET.mockResolvedValue({
      namespace: ['default'],
      properties: { description: 42 },
    } as never);

    await expect(fetchCollectionDetails('test-project', 'default')).rejects.toThrow(
      'Data Registry response validation failed for /data-registry/api/v1/test-project/namespaces/default: properties.description: Invalid input: expected string, received number',
    );
  });
});

const httpResponse = (status: number, body = ''): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }) as Response;

describe('data registry mutations', () => {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each([
    ['plain text', 'Forbidden', 'Forbidden'],
    ['JSON', '{"error":{"code":"403","message":"Access forbidden"}}', 'Access forbidden'],
    ['an empty body', '', 'Request failed with status 403'],
  ])('preserves a POST 403 with %s', async (_label, body, message) => {
    fetchMock.mockResolvedValue(httpResponse(403, body));

    const error = await createLabel('project', { name: 'gold' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DataRegistryApiError);
    expect(error).toMatchObject({ status: 403, message });
    expect(is403Error(error)).toBe(true);
    expect(isConnectionError(error)).toBe(false);
  });

  it.each([
    [
      'POST',
      () =>
        createVolume('project', 'collection', {
          name: 'asset',
          display_name: 'Asset',
          format: 'other',
        }),
    ],
    [
      'POST',
      () =>
        createGenericTable('project', 'collection', {
          name: 'asset',
          display_name: 'Asset',
          format: 'other',
        }),
    ],
    ['PATCH', () => updateVolume('project', 'collection', 'asset', { description: 'next' })],
    ['PATCH', () => updateGenericTable('project', 'collection', 'asset', { description: 'next' })],
    ['DELETE', () => deleteVolume('project', 'collection', 'asset')],
    ['DELETE', () => deleteGenericTable('project', 'collection', 'asset')],
    ['DELETE', () => deleteCollection('project', 'collection')],
  ])('rejects a %s 403 before treating it as success', async (method, request) => {
    fetchMock.mockResolvedValue(httpResponse(403, 'Forbidden'));

    await expect(request()).rejects.toMatchObject({ status: 403, message: 'Forbidden' });
    expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method }));
  });

  it('keeps 401, 409, and 204 distinct from a forbidden response', async () => {
    fetchMock.mockResolvedValueOnce(httpResponse(401, 'authentication required'));
    const unauthorized = await deleteCollection('project', 'collection').catch(
      (caught: unknown) => caught,
    );
    expect(unauthorized).toMatchObject({ status: 401 });
    expect(is403Error(unauthorized)).toBe(false);
    expect(isConnectionError(unauthorized)).toBe(false);

    fetchMock.mockResolvedValueOnce(
      httpResponse(409, '{"error":{"code":409,"message":"Collection is not empty"}}'),
    );
    await expect(deleteCollection('project', 'collection')).rejects.toMatchObject({
      status: 409,
      message: 'Collection is not empty',
    });

    fetchMock.mockResolvedValueOnce(httpResponse(204));
    await expect(deleteCollection('project', 'collection')).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(httpResponse(204));
    await expect(
      updateVolume('project', 'collection', 'asset', { description: 'saved' }),
    ).resolves.toBeUndefined();
  });

  it('encodes mutation paths and does not parse a successful empty delete', async () => {
    const { signal } = new AbortController();
    fetchMock.mockResolvedValue(httpResponse(204));

    await deleteVolume('project/name', 'collection/name', 'volume/name', { signal });

    expect(fetchMock).toHaveBeenCalledWith(
      '/data-registry/api/v1/project%2Fname/namespaces/collection%2Fname/volumes/volume%2Fname',
      expect.objectContaining({ method: 'DELETE', body: undefined, signal }),
    );
  });

  it('validates a successful create body and rejects a 2xx error envelope', async () => {
    fetchMock.mockResolvedValueOnce(httpResponse(201, JSON.stringify(mockVolumeInfo())));
    await expect(
      createVolume('project', 'default', {
        name: 'test-volume',
        display_name: 'Test volume',
        format: 'documents',
      }),
    ).resolves.toMatchObject({ name: 'test-volume' });

    fetchMock.mockResolvedValueOnce(httpResponse(200, '{"name":1}'));
    await expect(
      createVolume('project', 'default', {
        name: 'test-volume',
        display_name: 'Test volume',
        format: 'documents',
      }),
    ).rejects.toThrow('Data Registry response validation failed');

    fetchMock.mockResolvedValueOnce(
      httpResponse(200, '{"error":{"code":403,"message":"Access forbidden"}}'),
    );
    await expect(createLabel('project', { name: 'gold' })).rejects.toMatchObject({
      status: 403,
      message: 'Access forbidden',
    });
  });

  it('reports a network failure without an HTTP status', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const error = await createLabel('project', { name: 'gold' }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DataRegistryApiError);
    expect(isConnectionError(error)).toBe(true);
  });
});
