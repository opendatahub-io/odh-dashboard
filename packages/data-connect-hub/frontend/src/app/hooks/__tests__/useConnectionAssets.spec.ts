import { useFetchState } from 'mod-arch-core';
import { getConnectionAssets } from '~/app/api/dch';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { testHook } from '~/__tests__/unit/testUtils/hooks';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
  useFetchState: jest.fn(),
}));
jest.mock('~/app/api/dch', () => ({ getConnectionAssets: jest.fn() }));

const mockUseFetchState = jest.mocked(useFetchState);
const mockGetConnectionAssets = jest.mocked(getConnectionAssets);
const fetchAssets = jest.fn();

describe('useConnectionAssets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchAssets.mockResolvedValue([]);
    mockGetConnectionAssets.mockReturnValue(fetchAssets);
    mockUseFetchState.mockReturnValue([[], true, undefined, jest.fn()]);
  });

  it('fetches assets for the namespace and connection', async () => {
    const opts = { signal: new AbortController().signal };
    testHook(useConnectionAssets)('test-project', 'connection-id', true);

    await expect(mockUseFetchState.mock.calls[0][0](opts)).resolves.toEqual([]);
    expect(fetchAssets).toHaveBeenCalledWith(opts, 'test-project', 'connection-id');
    expect(mockUseFetchState).toHaveBeenCalledWith(expect.any(Function), [], {
      initialPromisePurity: true,
    });
  });

  it.each([
    ['the namespace is empty', '', 'connection-id', true],
    ['the connection id is empty', 'test-project', '', true],
    ['fetching is disabled', 'test-project', 'connection-id', false],
  ])('does not fetch when %s', async (_description, namespace, connectionId, enabled) => {
    testHook(useConnectionAssets)(namespace, connectionId, enabled);

    await expect(mockUseFetchState.mock.calls[0][0]({})).resolves.toEqual([]);
    expect(mockGetConnectionAssets).not.toHaveBeenCalled();
  });
});
