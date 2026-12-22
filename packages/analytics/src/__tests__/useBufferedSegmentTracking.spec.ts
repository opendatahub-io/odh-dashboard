import { act, renderHook } from '@testing-library/react';
import { useBufferedSegmentTracking } from '../useBufferedSegmentTracking';

describe('useBufferedSegmentTracking', () => {
  it('should discard buffered events when a new session replaces a pending session', async () => {
    const page = { path: '/', url: '/', title: 'Dashboard', referrer: '', search: '' };
    const getPageContext = () => page;
    const options = {
      metadata: { clusterID: null, devMode: false, version: '' },
      getPageContext,
      defaultTrackPageContextPolicy: getPageContext,
    };
    let finishFirstSession: (ready: boolean) => void = () => undefined;
    const pending = new Promise<boolean>((resolve) => {
      finishFirstSession = resolve;
    });
    const firstSession = jest.fn<Promise<boolean>, [AbortSignal]>(() => pending);
    const secondSession = jest.fn<Promise<boolean>, [AbortSignal]>(async () => true);
    const track = jest.fn();
    const originalAnalytics = window.analytics;
    window.analytics = { track };

    try {
      const { result, rerender } = renderHook(useBufferedSegmentTracking, {
        initialProps: { ...options, initialize: firstSession },
      });
      result.current.trackEvent('First session event', {});
      rerender({ ...options, initialize: secondSession });
      result.current.trackEvent('Second session event', {});
      await act(async () => finishFirstSession(true));

      expect(firstSession.mock.calls[0][0].aborted).toBe(true);
      expect(track).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith(
        'Second session event',
        {},
        { app: { version: '' }, page },
      );
    } finally {
      window.analytics = originalAnalytics;
    }
  });
});
