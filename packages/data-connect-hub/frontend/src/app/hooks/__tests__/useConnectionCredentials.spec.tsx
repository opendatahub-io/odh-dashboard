import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useFetchState, type APIOptions, type FetchStateCallbackPromise } from 'mod-arch-core';
import { getConnectionCredentials } from '~/app/api/dch';
import { useConnectionCredentials } from '~/app/hooks/useConnectionCredentials';
import type { ConnectionCredentials } from '~/app/types';

jest.mock('mod-arch-core', () => {
  const { jest: jestMock } = require('@jest/globals') as typeof import('@jest/globals');
  return {
    ...jestMock.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
    useFetchState: jestMock.fn(),
  };
});
jest.mock('~/app/api/dch');

const mockUseFetchState = jest.mocked(useFetchState);
const mockGetConnectionCredentials = jest.mocked(getConnectionCredentials);
const mockCredentialsRequest =
  jest.fn<
    (opts: APIOptions, namespace: string, connectionId: string) => Promise<ConnectionCredentials>
  >();
const requestOptions: APIOptions = { signal: new AbortController().signal };
let fetchCallback: FetchStateCallbackPromise<Record<string, string> | null> | undefined;

const captureFetchCallback = (
  callback: FetchStateCallbackPromise<Record<string, string> | null>,
) => {
  fetchCallback = callback;
  return [null, false, undefined] as never;
};

describe('useConnectionCredentials', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchCallback = undefined;
    mockUseFetchState.mockImplementation(captureFetchCallback as unknown as typeof useFetchState);
    mockGetConnectionCredentials.mockImplementation(() => mockCredentialsRequest);
    mockCredentialsRequest.mockResolvedValue({
      credentials: { URI: 'postgres://db' },
    });
  });

  it('resolves to null when the fetch is disabled', async () => {
    renderHook(() => useConnectionCredentials('test-project', 'connection-1', false));

    await expect(fetchCallback?.(requestOptions)).resolves.toBeNull();
    expect(mockGetConnectionCredentials).not.toHaveBeenCalled();
  });

  it('clears stale credentials when the connection changes', () => {
    renderHook(() => useConnectionCredentials('test-project', 'connection-1', true));

    expect(mockUseFetchState).toHaveBeenCalledWith(expect.any(Function), null, {
      initialPromisePurity: true,
    });
  });

  it('returns credentials when enabled', async () => {
    renderHook(() => useConnectionCredentials('test-project', 'connection-1', true));

    await expect(fetchCallback?.(requestOptions)).resolves.toEqual({
      URI: 'postgres://db',
    });
    expect(mockCredentialsRequest).toHaveBeenCalledWith(
      requestOptions,
      'test-project',
      'connection-1',
    );
  });
});
