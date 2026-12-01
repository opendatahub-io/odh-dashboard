import * as React from 'react';
import { act, render } from '@testing-library/react';
import {
  useK8sWatchResource,
  type K8sModelCommon,
  type WatchK8sResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import useK8sWatchResourceList from '../../hooks/useK8sWatchResourceList';
import { SharedWatchProvider } from '../SharedWatchProvider';
import { WatchLeaseContext, WatchLeaseRegistry } from '../watchLeaseRegistry';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  useK8sWatchResource: jest.fn(),
}));

const mockSdkWatch = jest.mocked(useK8sWatchResource);
const activeWatchRefs = new Set<symbol>();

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

const LeaseConsumer: React.FC<{ watchResource?: WatchK8sResource }> = ({
  watchResource = resource,
}) => {
  useK8sWatchResourceList(watchResource, model);
  return null;
};

describe('SharedWatchProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSdkWatch.mockClear();
    mockSdkWatch.mockImplementation(function useMockSdkWatch<T>() {
      React.useEffect(() => {
        const ref = Symbol('SDK watch reference');
        activeWatchRefs.add(ref);
        return () => {
          activeWatchRefs.delete(ref);
        };
      }, []);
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

    // Consumer unmounts (navigation transition); the entry must stay mounted.
    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    expect(activeWatchRefs.size).toBe(1);
    const [retainedWatchRef] = activeWatchRefs;

    // A new consumer remounts before the grace period; still exactly one entry.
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
    // The provider re-rendered without the entry.
    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    expect(activeWatchRefs.size).toBe(0);

    // A late consumer mounts a fresh entry.
    rerender(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(activeWatchRefs.size).toBe(2);

    unmount();
  });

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
