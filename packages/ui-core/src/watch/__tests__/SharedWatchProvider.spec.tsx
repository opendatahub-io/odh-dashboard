import * as React from 'react';
import { act, render } from '@testing-library/react';
import {
  useK8sWatchResource,
  type K8sModelCommon,
  type WatchK8sResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import useK8sWatchResourceList, { type K8sWatchOptions } from '../../hooks/useK8sWatchResourceList';
import { SharedWatchProvider } from '../SharedWatchProvider';
import { WatchLeaseContext, WatchLeaseRegistry } from '../watchLeaseRegistry';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  useK8sWatchResource: jest.fn(),
}));

const mockSdkWatch = jest.mocked(useK8sWatchResource);
const activeWatchRefs = new Set<symbol>();
const sdkWatches = new Map<
  string,
  { refs: number; options?: K8sWatchOptions; partialMetadata?: boolean }
>();

const model: K8sModelCommon = {
  apiGroup: 'serving.kserve.io',
  apiVersion: 'v1alpha2',
  kind: 'LLMInferenceService',
  plural: 'llminferenceservices',
};
const resource: WatchK8sResource = {
  isList: true,
  groupVersionKind: {
    group: 'serving.kserve.io',
    version: 'v1alpha2',
    kind: 'LLMInferenceService',
  },
  namespace: 'test-project',
};

const LeaseConsumer: React.FC<{
  watchResource?: WatchK8sResource;
  options?: K8sWatchOptions;
}> = ({ watchResource = resource, options }) => {
  useK8sWatchResourceList(watchResource, model, options);
  return null;
};

describe('SharedWatchProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSdkWatch.mockClear();
    mockSdkWatch.mockImplementation(function useMockSdkWatch<T>(
      watchResource: Parameters<typeof useK8sWatchResource>[0],
      watchModel?: K8sModelCommon,
      options?: K8sWatchOptions,
    ) {
      const partialMetadata = watchResource?.partialMetadata;
      const key =
        watchResource &&
        JSON.stringify([watchModel, { ...watchResource, partialMetadata: undefined }]);
      React.useEffect(() => {
        if (!key) {
          return undefined;
        }
        const ref = Symbol('SDK watch reference');
        activeWatchRefs.add(ref);
        // The SDK keeps the first subscriber's options and metadata mode.
        const watch = sdkWatches.get(key) ?? { refs: 0, options, partialMetadata };
        watch.refs += 1;
        sdkWatches.set(key, watch);
        return () => {
          activeWatchRefs.delete(ref);
          watch.refs -= 1;
          if (watch.refs === 0) {
            sdkWatches.delete(key);
          }
        };
      }, [key, options, partialMetadata]);
      return [undefined as T, false, undefined];
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders no watch entries initially and exposes the registry', () => {
    let seen: WatchLeaseRegistry | null = null;
    const Probe: React.FC = () => {
      seen = React.useContext(WatchLeaseContext);
      return null;
    };
    const { container } = render(
      <SharedWatchProvider gracePeriodMs={1000}>
        <Probe />
        <div>content</div>
      </SharedWatchProvider>,
    );
    expect(container.textContent).toBe('content');
    expect(seen).toBeInstanceOf(WatchLeaseRegistry);
    expect(activeWatchRefs.size).toBe(0);
  });

  it('mounts one watch entry per lease and keeps it across consumer unmount within the grace period', () => {
    const { rerender } = render(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(activeWatchRefs.size).toBe(2);

    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    expect(activeWatchRefs.size).toBe(1);
    const [retainedWatchRef] = activeWatchRefs;

    rerender(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(activeWatchRefs.size).toBe(2);
    expect(activeWatchRefs.has(retainedWatchRef)).toBe(true);
  });

  it('unmounts the watch entry after the grace period once the last consumer is gone', () => {
    const { rerender, unmount } = render(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(activeWatchRefs.size).toBe(2);

    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(activeWatchRefs.size).toBe(0);

    rerender(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(activeWatchRefs.size).toBe(2);

    unmount();
  });

  it.each([false, true])(
    'should release retained transport before subscribing with overrides (remount: %s)',
    (remount) => {
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer />
        </SharedWatchProvider>,
      );
      expect(activeWatchRefs.size).toBe(2);
      if (remount) {
        rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
        expect(activeWatchRefs.size).toBe(1);
      }

      const controller = new AbortController();
      const options = { pathPrefix: '/alternate', signal: controller.signal };
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer options={options} />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()]).toEqual([{ refs: 1, options }]);

      controller.abort();
      const nextController = new AbortController();
      const nextOptions = { headers: { 'X-Watch': 'new' }, signal: nextController.signal };
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer options={nextOptions} />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()]).toEqual([{ refs: 1, options: nextOptions }]);
      expect([...sdkWatches.values()][0].options?.signal).toBe(nextController.signal);

      rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
      expect(sdkWatches.size).toBe(0);
    },
  );

  it.each(['none', 'unrelated', 'matching'])(
    'should preserve first-subscriber transport with a %s retained lease',
    (retainedLease) => {
      const options = { headers: { 'X-Watch': 'explicit' } };
      const otherResource = { ...resource, namespace: 'other-project' };
      const { rerender } = render(
        <SharedWatchProvider>
          {retainedLease !== 'none' && (
            <LeaseConsumer
              watchResource={retainedLease === 'matching' ? resource : otherResource}
            />
          )}
        </SharedWatchProvider>,
      );
      rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
      expect(activeWatchRefs.size).toBe(retainedLease === 'none' ? 0 : 1);
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer options={options} />
          <LeaseConsumer />
        </SharedWatchProvider>,
      );

      expect([...sdkWatches.values()]).toEqual([{ refs: 2, options }]);
    },
  );

  it.each([true, false])(
    'should restart the SDK watch when partialMetadata changes from %s',
    (partialMetadata) => {
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer watchResource={{ ...resource, partialMetadata }} />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()][0].partialMetadata).toBe(partialMetadata);

      rerender(
        <SharedWatchProvider>
          <LeaseConsumer watchResource={{ ...resource, partialMetadata: !partialMetadata }} />
        </SharedWatchProvider>,
      );

      expect([...sdkWatches.values()]).toEqual([{ refs: 1, partialMetadata: !partialMetadata }]);
    },
  );

  it('should share one SDK watch identity across different matchLabels key orders', () => {
    const first = { ...resource, selector: { matchLabels: { z: 'last', a: 'first' } } };
    const second = { ...resource, selector: { matchLabels: { a: 'first', z: 'last' } } };

    render(
      <SharedWatchProvider>
        <LeaseConsumer watchResource={first} />
        <LeaseConsumer watchResource={second} />
      </SharedWatchProvider>,
    );

    expect(activeWatchRefs.size).toBe(3);
    expect(mockSdkWatch.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [sdkResource] of mockSdkWatch.mock.calls) {
      expect(JSON.stringify(sdkResource?.selector?.matchLabels)).toBe('{"a":"first","z":"last"}');
    }
  });

  it('should share one SDK watch identity across different expression key orders', () => {
    const first = {
      ...resource,
      selector: {
        matchExpressions: [
          { values: ['z', 'a'], operator: 'In', key: 'z' },
          { operator: 'Exists', key: 'a' },
        ],
      },
    };
    const second = {
      ...resource,
      selector: {
        matchExpressions: [
          { key: 'z', operator: 'In', values: ['z', 'a'] },
          { key: 'a', operator: 'Exists' },
        ],
      },
    };
    render(
      <SharedWatchProvider>
        <LeaseConsumer watchResource={first} />
        <LeaseConsumer watchResource={second} />
      </SharedWatchProvider>,
    );

    expect(activeWatchRefs.size).toBe(3);
    for (const [sdkResource] of mockSdkWatch.mock.calls) {
      expect(JSON.stringify(sdkResource?.selector)).toBe(JSON.stringify(second.selector));
    }
  });

  it('should preserve the selector passed to the SDK outside the provider', () => {
    const watchResource = {
      ...resource,
      selector: { matchExpressions: [{ operator: 'Exists', key: 'feature' }] },
    };
    render(<LeaseConsumer watchResource={watchResource} />);

    expect(mockSdkWatch.mock.calls[0][0]?.selector).toBe(watchResource.selector);
  });
});
