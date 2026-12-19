import { act, waitFor } from '@testing-library/react';
import { jest } from '@jest/globals';
import { getConnectionAssets } from '~/app/api/dch';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import type { ConnectionAssetSummary, ConnectionAssets } from '~/app/types';

jest.mock('~/app/api/dch', () => ({ getConnectionAssets: jest.fn() }));

const mockGetConnectionAssets = jest.mocked(getConnectionAssets);
const request = jest.fn<ReturnType<typeof getConnectionAssets>>();

const createAsset = (name: string): ConnectionAssetSummary => ({
  uuid: name,
  name,
  display_name: name,
  owner: 'data-team',
  asset_type: 'table',
  format: 'parquet',
  collection: 'archive',
});

describe('useConnectionAssets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    request.mockReset();
    mockGetConnectionAssets.mockReturnValue(request);
  });

  it('should load the assets and keep the result stable on an equivalent render', async () => {
    const assets = [createAsset('sales')];
    request.mockResolvedValue({ assets });
    const hook = testHook(useConnectionAssets)('test-project', 'connection-id');

    expect(hook.result.current).toEqual([[], false, undefined]);
    await waitFor(() => expect(hook.result.current).toEqual([assets, true, undefined]));
    expect(hook).hookToHaveUpdateCount(2);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
      'test-project',
      'connection-id',
    );

    const result = hook.result.current[0];
    hook.rerender('test-project', 'connection-id');
    expect(hook.result.current[0]).toBe(result);
    expect(request).toHaveBeenCalledTimes(1);
    expect(hook).hookToHaveUpdateCount(3);
  });

  it.each([
    ['', 'connection-id', true],
    ['test-project', '', true],
    ['test-project', 'connection-id', false],
  ] as const)(
    'should skip lookup for namespace=%s, connection=%s, enabled=%s',
    async (ns, id, enabled) => {
      const hook = testHook(useConnectionAssets)(ns, id, enabled);
      await act(async () => {
        await Promise.resolve();
      });

      expect(mockGetConnectionAssets).not.toHaveBeenCalled();
      expect(hook.result.current).toEqual([[], false, undefined]);
      expect(hook).hookToHaveUpdateCount(1);
    },
  );

  it('should surface lookup errors without marking an empty result as loaded', async () => {
    const error = new Error('Registry unavailable');
    request.mockRejectedValue(error);
    const hook = testHook(useConnectionAssets)('test-project', 'connection-id');

    await waitFor(() => expect(hook.result.current).toEqual([[], false, error]));
    expect(hook).hookToHaveUpdateCount(2);
  });

  it.each([
    ['other-project', 'connection-id'],
    ['test-project', 'other-connection'],
  ])('should cancel stale lookups when switching to %s/%s and on unmount', async (ns, id) => {
    let resolveOld: (value: ConnectionAssets) => void = () => undefined;
    request.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    );
    const assets = [createAsset('current')];
    request.mockResolvedValueOnce({ assets });
    const hook = testHook(useConnectionAssets)('test-project', 'connection-id');
    const oldSignal = request.mock.calls[0][0].signal;

    hook.rerender(ns, id);
    expect(oldSignal?.aborted).toBe(true);
    expect(hook.result.current).toEqual([[], false, undefined]);
    await waitFor(() => expect(hook.result.current).toEqual([assets, true, undefined]));

    await act(async () => {
      resolveOld({ assets: [createAsset('stale')] });
    });
    expect(hook.result.current).toEqual([assets, true, undefined]);
    expect(request).toHaveBeenLastCalledWith(expect.any(Object), ns, id);
    const currentSignal = request.mock.calls[1][0].signal;
    hook.unmount();
    expect(currentSignal?.aborted).toBe(true);
  });
});
