import { createSegmentTracking, type SegmentTrackingOptions } from '../createSegmentTracking';

describe('createSegmentTracking', () => {
  const track = jest.fn();
  const page = jest.fn();
  const originalAnalytics = Object.getOwnPropertyDescriptor(window, 'analytics');
  let options: SegmentTrackingOptions;

  beforeEach(() => {
    jest.clearAllMocks();
    window.analytics = { track, page };
    options = { clusterID: 'cluster-1', devMode: false, version: '1.0.0' };
  });

  afterEach(() => {
    if (originalAnalytics) {
      Object.defineProperty(window, 'analytics', originalAnalytics);
    } else {
      Reflect.deleteProperty(window, 'analytics');
    }
  });

  it('should bind both operations without reading host settings or emitting on creation', () => {
    const getOptions = jest.fn(() => options);
    const tracking = createSegmentTracking(getOptions);

    expect(getOptions).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();

    tracking.trackEvent('custom-event', { success: false, count: 0 });
    tracking.trackPageEvent();

    expect(track.mock.calls).toStrictEqual([
      [
        'custom-event',
        { success: false, count: 0, clusterID: 'cluster-1' },
        { app: { version: '1.0.0' } },
      ],
    ]);
    expect(page.mock.calls).toStrictEqual([
      [undefined, { clusterID: 'cluster-1' }, { app: { version: '1.0.0' } }],
    ]);
    expect(getOptions).toHaveBeenCalledTimes(2);
  });

  it('should read current metadata and enablement without replacing callbacks', () => {
    const tracking = createSegmentTracking(() => options);
    tracking.trackEvent('before', {});

    options = { clusterID: 'cluster-2', devMode: false, version: '2.0.0', enabled: false };
    tracking.trackEvent('disabled', {});
    tracking.trackPageEvent();
    expect(track).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();

    options.enabled = true;
    tracking.trackEvent('after', {});
    tracking.trackPageEvent();
    expect(track.mock.calls).toStrictEqual([
      ['before', { clusterID: 'cluster-1' }, { app: { version: '1.0.0' } }],
      ['after', { clusterID: 'cluster-2' }, { app: { version: '2.0.0' } }],
    ]);
    expect(page.mock.calls).toStrictEqual([
      [undefined, { clusterID: 'cluster-2' }, { app: { version: '2.0.0' } }],
    ]);
  });

  it('should omit cluster metadata when the host explicitly passes null', () => {
    options.clusterID = null;
    const tracking = createSegmentTracking(() => options);
    tracking.trackEvent('custom-event', { count: 1 });
    tracking.trackPageEvent();

    expect(track.mock.calls).toStrictEqual([
      ['custom-event', { count: 1 }, { app: { version: '1.0.0' } }],
    ]);
    expect(page.mock.calls).toStrictEqual([[undefined, {}, { app: { version: '1.0.0' } }]]);
  });

  it('should preserve null, undefined, and readonly arrays through the shared contract', () => {
    const documentFileTypes: readonly string[] = Object.freeze(['text/plain']);
    const properties = { error: null, documentFileTypes, omitted: undefined };
    const tracking = createSegmentTracking(() => options);
    tracking.trackEvent('Playground Document Attached', properties);
    expect(track).toHaveBeenCalledWith(
      'Playground Document Attached',
      { ...properties, clusterID: 'cluster-1' },
      { app: { version: '1.0.0' } },
    );
    expect(track.mock.calls[0][1].documentFileTypes).toBe(documentFileTypes);
  });

  it('should safely ignore both operations when the SDK is absent', () => {
    Reflect.deleteProperty(window, 'analytics');
    const tracking = createSegmentTracking(() => options);

    expect(() => tracking.trackEvent('custom-event', {})).not.toThrow();
    expect(() => tracking.trackPageEvent()).not.toThrow();
  });

  it.each(['trackEvent', 'trackPageEvent'] as const)(
    'should contain synchronous SDK failures from %s and allow later delivery',
    (operation) => {
      const delivery = operation === 'trackEvent' ? track : page;
      delivery.mockImplementationOnce(() => {
        throw new Error('SDK delivery failed');
      });
      const tracking = createSegmentTracking(() => options);
      const send = () =>
        operation === 'trackEvent'
          ? tracking.trackEvent('custom-event', { success: true })
          : tracking.trackPageEvent();

      expect(send).not.toThrow();
      expect(send).not.toThrow();
      expect(delivery).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['trackEvent', 'trackPageEvent'] as const)(
    'should handle rejected SDK delivery from %s without blocking later delivery',
    async (operation) => {
      const delivery = operation === 'trackEvent' ? track : page;
      delivery.mockRejectedValueOnce(new Error('SDK delivery failed'));
      const tracking = createSegmentTracking(() => options);
      const send = () =>
        operation === 'trackEvent'
          ? tracking.trackEvent('custom-event', { success: true })
          : tracking.trackPageEvent();

      expect(send()).toBe(operation === 'trackEvent' ? true : undefined);
      // Let the adapter handle the rejected delivery without returning a promise to its caller.
      await Promise.resolve();
      expect(send).not.toThrow();
      expect(delivery).toHaveBeenCalledTimes(2);
    },
  );
});
