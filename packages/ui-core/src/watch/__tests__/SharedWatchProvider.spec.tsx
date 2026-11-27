import * as React from 'react';
import { act, render } from '@testing-library/react';
import type { K8sModelCommon, WatchK8sResource } from '@openshift/dynamic-plugin-sdk-utils';
import { SharedWatchProvider } from '../SharedWatchProvider';
import { WatchLeaseContext, WatchLeaseRegistry } from '../watchLeaseRegistry';

// The provider's watch entries call the raw (non-leasing) watch hook; mock it with a
// mount-tracking effect so entry mounts/unmounts are observable without a transport.
jest.mock('../../hooks/useK8sWatchResourceList', () => {
  const actualReact = jest.requireActual('react');
  const mounts: number[] = [];
  const mockUseRaw = jest.fn(() => {
    actualReact.useEffect(() => {
      mounts.push(1);
      return () => {
        mounts.pop();
      };
    }, []);
    return [[], false, undefined];
  });
  return { __esModule: true, useK8sWatchResourceListRaw: mockUseRaw, __mounts: mounts };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const mockedModule = jest.requireMock('../../hooks/useK8sWatchResourceList') as {
  useK8sWatchResourceListRaw: jest.Mock;
  __mounts: number[];
};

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

/** Simulates a watch consumer: acquires a lease while mounted. */
const LeaseConsumer: React.FC = () => {
  const registry = React.useContext(WatchLeaseContext);
  React.useEffect(() => {
    registry?.acquire('test-key', { resource, model });
    return () => registry?.release('test-key');
  }, [registry]);
  return null;
};

const mountedEntryCount = (): number => mockedModule.__mounts.length;

describe('SharedWatchProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockedModule.useK8sWatchResourceListRaw.mockClear();
    mockedModule.__mounts.length = 0;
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
    expect(mountedEntryCount()).toBe(0);
  });

  it('mounts one watch entry per lease and keeps it across consumer unmount within the grace period', () => {
    const { rerender } = render(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(mountedEntryCount()).toBe(1);

    // Consumer unmounts (navigation transition); the entry must stay mounted.
    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    expect(mountedEntryCount()).toBe(1);

    // A new consumer remounts before the grace period; still exactly one entry.
    rerender(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(mountedEntryCount()).toBe(1);
  });

  it('unmounts the watch entry after the grace period once the last consumer is gone', () => {
    const { rerender, unmount } = render(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(mountedEntryCount()).toBe(1);

    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    // The provider re-rendered without the entry.
    rerender(<SharedWatchProvider gracePeriodMs={1000}>{null}</SharedWatchProvider>);
    expect(mountedEntryCount()).toBe(0);

    // A late consumer mounts a fresh entry.
    rerender(
      <SharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </SharedWatchProvider>,
    );
    expect(mountedEntryCount()).toBe(1);

    unmount();
  });
});
