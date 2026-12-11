import { act, renderHook } from '@testing-library/react';
import { useAfterCatalogQuery } from '~/app/pages/modelCatalog/hooks/useAfterCatalogQuery';
import {
  MODEL_CATALOG_EVENTS,
  PendingSearchTracking,
  appendOrClearPending,
  removePendingByActionIds,
} from '~/app/pages/modelCatalog/tracking';

describe('useAfterCatalogQuery', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should call onReady after a successful loading cycle', () => {
    const onReady = jest.fn();
    const onSkip = jest.fn();
    const { rerender } = renderHook(
      ({ pending, loaded, loadError }) =>
        useAfterCatalogQuery(pending, loaded, loadError, onReady, onSkip, []),
      {
        initialProps: {
          pending: 'id1',
          loaded: false,
          loadError: undefined as Error | undefined,
        },
      },
    );

    rerender({ pending: 'id1', loaded: true, loadError: undefined });
    act(() => {
      jest.runAllTimers();
    });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('should call onSkip when the query fails after loading started', () => {
    const onReady = jest.fn();
    const onSkip = jest.fn();
    const { rerender } = renderHook(
      ({ pending, loaded, loadError }) =>
        useAfterCatalogQuery(pending, loaded, loadError, onReady, onSkip, []),
      {
        initialProps: {
          pending: 'id1',
          loaded: false,
          loadError: undefined as Error | undefined,
        },
      },
    );

    rerender({
      pending: 'id1',
      loaded: true,
      loadError: new Error('catalog query failed'),
    });

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('should settle without a loading cycle when settleWithoutLoadingKey bumps while loaded', () => {
    const onReady = jest.fn();
    const onSkip = jest.fn();
    const { rerender } = renderHook(
      ({ pending, loaded, settleKey }) =>
        useAfterCatalogQuery(pending, loaded, undefined, onReady, onSkip, [], settleKey),
      {
        initialProps: { pending: '', loaded: true, settleKey: 0 },
      },
    );

    rerender({ pending: 'id1', loaded: true, settleKey: 1 });
    act(() => {
      jest.runAllTimers();
    });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('should settle once after load when pending grows during an in-flight request', () => {
    const onReady = jest.fn();
    const onSkip = jest.fn();
    const { rerender } = renderHook(
      ({ pending, loaded }) =>
        useAfterCatalogQuery(pending, loaded, undefined, onReady, onSkip, []),
      {
        initialProps: { pending: 'id1', loaded: false },
      },
    );

    rerender({ pending: 'id1|id2', loaded: false });
    expect(onReady).not.toHaveBeenCalled();

    rerender({ pending: 'id1|id2', loaded: true });
    act(() => {
      jest.runAllTimers();
    });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('should not call onReady before a loading cycle has been observed', () => {
    const onReady = jest.fn();
    const onSkip = jest.fn();

    renderHook(() => useAfterCatalogQuery('id1', true, undefined, onReady, onSkip, []));

    act(() => {
      jest.runAllTimers();
    });

    expect(onReady).not.toHaveBeenCalled();
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('should emit one SEARCH_SUBMITTED per queued search after a delayed successful query', () => {
    const trackSimpleEvent = jest.fn();
    const onSearchTrackingSettled = jest.fn();
    let pendingItems: PendingSearchTracking[] = appendOrClearPending([], { kind: 'search' });
    const pendingRef = { current: pendingItems };
    const properties = {
      hasResults: true,
      resultCount: 4,
      hasActiveFilters: false,
      countActiveFilters: 0,
    };

    const settleSearch = () => {
      const items = pendingRef.current;
      if (items.length === 0) {
        return;
      }
      items.forEach(() => {
        trackSimpleEvent(MODEL_CATALOG_EVENTS.SEARCH_SUBMITTED, properties);
      });
      onSearchTrackingSettled(items.map((item) => item.actionId));
      pendingRef.current = removePendingByActionIds(
        pendingRef.current,
        items.map((item) => item.actionId),
      );
    };

    const discardSearch = () => {
      onSearchTrackingSettled(pendingRef.current.map((item) => item.actionId));
      pendingRef.current = [];
    };

    const { rerender } = renderHook(
      ({ pending, loaded, loadError }) =>
        useAfterCatalogQuery(pending, loaded, loadError, settleSearch, discardSearch, []),
      {
        initialProps: {
          pending: pendingItems.map((item) => item.actionId).join('|'),
          loaded: false,
          loadError: undefined as Error | undefined,
        },
      },
    );

    pendingItems = appendOrClearPending(pendingItems, { kind: 'search' });
    pendingRef.current = pendingItems;
    rerender({
      pending: pendingItems.map((item) => item.actionId).join('|'),
      loaded: false,
      loadError: undefined,
    });
    expect(trackSimpleEvent).not.toHaveBeenCalled();

    rerender({
      pending: pendingItems.map((item) => item.actionId).join('|'),
      loaded: true,
      loadError: undefined,
    });
    act(() => {
      jest.runAllTimers();
    });

    expect(trackSimpleEvent).toHaveBeenCalledTimes(2);
    expect(trackSimpleEvent).toHaveBeenNthCalledWith(
      1,
      MODEL_CATALOG_EVENTS.SEARCH_SUBMITTED,
      properties,
    );
    expect(trackSimpleEvent).toHaveBeenNthCalledWith(
      2,
      MODEL_CATALOG_EVENTS.SEARCH_SUBMITTED,
      properties,
    );
    expect(onSearchTrackingSettled).toHaveBeenCalledWith([
      pendingItems[0].actionId,
      pendingItems[1].actionId,
    ]);
    expect(pendingRef.current).toEqual([]);
  });

  it('should discard pending search actions when the delayed query fails', () => {
    const trackSimpleEvent = jest.fn();
    const onSearchTrackingSettled = jest.fn();
    let pendingItems: PendingSearchTracking[] = appendOrClearPending([], { kind: 'search' });
    pendingItems = appendOrClearPending(pendingItems, { kind: 'search' });
    const pendingRef = { current: pendingItems };

    const settleSearch = () => {
      pendingRef.current.forEach(() => {
        trackSimpleEvent(MODEL_CATALOG_EVENTS.SEARCH_SUBMITTED, {
          hasResults: false,
          resultCount: 0,
          hasActiveFilters: false,
          countActiveFilters: 0,
        });
      });
    };

    const discardSearch = () => {
      onSearchTrackingSettled(pendingRef.current.map((item) => item.actionId));
      pendingRef.current = [];
    };

    const { rerender } = renderHook(
      ({ pending, loaded, loadError }) =>
        useAfterCatalogQuery(pending, loaded, loadError, settleSearch, discardSearch, []),
      {
        initialProps: {
          pending: pendingItems.map((item) => item.actionId).join('|'),
          loaded: false,
          loadError: undefined as Error | undefined,
        },
      },
    );

    rerender({
      pending: pendingItems.map((item) => item.actionId).join('|'),
      loaded: true,
      loadError: new Error('catalog query failed'),
    });

    expect(trackSimpleEvent).not.toHaveBeenCalled();
    expect(onSearchTrackingSettled).toHaveBeenCalledWith([
      pendingItems[0].actionId,
      pendingItems[1].actionId,
    ]);
    expect(pendingRef.current).toEqual([]);
  });
});
