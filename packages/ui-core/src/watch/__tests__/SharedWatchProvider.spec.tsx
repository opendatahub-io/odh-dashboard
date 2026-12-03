import * as React from 'react';
import { act, render } from '@testing-library/react';
import {
  useK8sWatchResource,
  type K8sModelCommon,
  type WatchK8sResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import useK8sWatchResourceList, {
  K8sListWatchContext,
  type K8sListWatchAdapter,
  type K8sWatchOptions,
} from '../../hooks/useK8sWatchResourceList';
import { SharedWatchProvider as PublicSharedWatchProvider } from '..';
import { RetainedWatchProvider as SharedWatchProvider } from '../SharedWatchProvider';
import { WatchLeaseContext, WatchLeaseRegistry } from '../watchLeaseRegistry';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  useK8sModel: (reference: WatchK8sResource['groupVersionKind'] | string) => [
    typeof reference === 'object' && reference.kind === model.kind ? model : undefined,
    false,
  ],
  useK8sWatchResource: jest.fn(),
}));

const mockSdkWatch = jest.mocked(useK8sWatchResource);
const activeWatchRefs = new Set<symbol>();
const sdkWatches = new Map<
  string,
  {
    refs: number;
    options?: K8sWatchOptions;
    partialMetadata?: boolean;
    plural?: string;
    verbs?: K8sModelCommon['verbs'];
  }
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
  watchModel?: K8sModelCommon | null;
  options?: K8sWatchOptions;
}> = ({ watchResource = resource, watchModel = model, options }) => {
  useK8sWatchResourceList(watchResource, watchModel ?? undefined, options);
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
      const resolvedModel =
        watchModel ?? (watchResource?.groupVersionKind?.kind === model.kind ? model : undefined);
      const key =
        watchResource &&
        JSON.stringify([
          resolvedModel?.apiGroup,
          resolvedModel?.apiVersion,
          resolvedModel?.kind,
          watchResource.namespace,
          watchResource.name,
          watchResource.fieldSelector,
          watchResource.limit,
          watchResource.selector,
        ]);
      React.useEffect(() => {
        if (!key) {
          return undefined;
        }
        const ref = Symbol('SDK watch reference');
        activeWatchRefs.add(ref);
        // The SDK keeps the first subscriber's options and metadata mode.
        const watch = sdkWatches.get(key) ?? {
          refs: 0,
          options,
          partialMetadata,
          plural: resolvedModel?.plural,
          verbs: resolvedModel?.verbs,
        };
        watch.refs += 1;
        sdkWatches.set(key, watch);
        return () => {
          activeWatchRefs.delete(ref);
          watch.refs -= 1;
          if (watch.refs === 0) {
            sdkWatches.delete(key);
          }
        };
      }, [key, resolvedModel, options, partialMetadata]);
      return [undefined as T, false, undefined];
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should release the last SDK reference immediately while retention is disabled', () => {
    const { rerender } = render(
      <PublicSharedWatchProvider gracePeriodMs={1000}>
        <LeaseConsumer />
      </PublicSharedWatchProvider>,
    );
    expect(activeWatchRefs.size).toBe(1);

    rerender(<PublicSharedWatchProvider gracePeriodMs={1000}>{null}</PublicSharedWatchProvider>);

    expect(activeWatchRefs.size).toBe(0);
    expect(sdkWatches.size).toBe(0);
  });

  it('should keep SDK leases active alongside a host watch with transport options', () => {
    const hostResource = { ...resource, namespace: 'host-project' };
    const { signal } = new AbortController();
    const watch = jest.fn().mockResolvedValue(undefined);
    const adapter: K8sListWatchAdapter = {
      supports: (_model, watchResource) => watchResource.namespace === hostResource.namespace,
      watch,
    };

    render(
      <K8sListWatchContext.Provider value={adapter}>
        <SharedWatchProvider>
          <LeaseConsumer />
          <LeaseConsumer watchResource={hostResource} options={{ signal }} />
        </SharedWatchProvider>
      </K8sListWatchContext.Provider>,
    );

    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledWith(
      model,
      hostResource,
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(sdkWatches.size).toBe(1);
    expect(activeWatchRefs.size).toBe(2);
  });

  it('should switch from the host adapter to the SDK when custom watch options are supplied', () => {
    const { signal } = new AbortController();
    const watch = jest.fn<Promise<void>, Parameters<K8sListWatchAdapter['watch']>>();
    const adapter: K8sListWatchAdapter = {
      supports: () => true,
      watch: watch.mockResolvedValue(undefined),
    };
    const renderWatch = (options: K8sWatchOptions) => (
      <K8sListWatchContext.Provider value={adapter}>
        <LeaseConsumer options={options} />
      </K8sListWatchContext.Provider>
    );
    const { rerender } = render(renderWatch({ signal }));
    expect(watch).toHaveBeenCalledTimes(1);
    const hostSignal = watch.mock.calls[0][2];
    expect(hostSignal.aborted).toBe(false);

    const sdkOptions = { pathPrefix: '/custom', headers: { Accept: 'application/json' }, signal };
    rerender(renderWatch(sdkOptions));
    expect(hostSignal.aborted).toBe(true);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(mockSdkWatch).toHaveBeenLastCalledWith(resource, model, sdkOptions);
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
      expect([...sdkWatches.values()]).toEqual([{ refs: 1, options, plural: model.plural }]);

      controller.abort();
      const nextController = new AbortController();
      const nextOptions = { headers: { 'X-Watch': 'new' }, signal: nextController.signal };
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer options={nextOptions} />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()]).toEqual([
        { refs: 1, options: nextOptions, plural: model.plural },
      ]);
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

      expect([...sdkWatches.values()]).toMatchObject([{ refs: 2, options }]);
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

      expect([...sdkWatches.values()]).toMatchObject([
        { refs: 1, partialMetadata: !partialMetadata },
      ]);
    },
  );

  it.each([false, true])(
    'should honor an override after a model discovery fallback (retained watch used discovery: %s)',
    (retainedWatchUsedDiscovery) => {
      const fallbackResource = {
        ...resource,
        groupVersionKind: { group: 'other.example.com', version: 'v1', kind: model.kind },
      };
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer
            watchResource={retainedWatchUsedDiscovery ? fallbackResource : resource}
            watchModel={retainedWatchUsedDiscovery ? null : model}
          />
        </SharedWatchProvider>,
      );
      rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
      expect(activeWatchRefs.size).toBe(1);

      const options = { headers: { 'X-Watch': 'override' } };
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer
            watchResource={retainedWatchUsedDiscovery ? resource : fallbackResource}
            watchModel={retainedWatchUsedDiscovery ? model : null}
            options={options}
          />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()]).toMatchObject([{ refs: 1, options }]);
    },
  );

  it('should keep active watches and their transport when a sibling requests an override', () => {
    const otherResource = { ...resource, namespace: 'other-project' };
    const { rerender } = render(
      <SharedWatchProvider>
        <LeaseConsumer key="first" />
        <LeaseConsumer key="unrelated" watchResource={otherResource} />
      </SharedWatchProvider>,
    );
    const [firstWatch, unrelatedWatch] = [...sdkWatches.values()];
    const options = { headers: { 'X-Watch': 'later' } };

    rerender(
      <SharedWatchProvider>
        <LeaseConsumer key="override" options={options} />
        <LeaseConsumer key="first" />
        <LeaseConsumer key="unrelated" watchResource={otherResource} />
      </SharedWatchProvider>,
    );

    const [currentFirstWatch, currentUnrelatedWatch] = [...sdkWatches.values()];
    expect(currentFirstWatch).toBe(firstWatch);
    expect(currentFirstWatch.refs).toBe(2);
    expect(currentFirstWatch.options).toBeUndefined();
    expect(currentUnrelatedWatch).toBe(unrelatedWatch);
    expect(currentUnrelatedWatch.refs).toBe(1);
  });

  it.each([false, true])(
    'should use the new plural after a model change (remount: %s)',
    (remount) => {
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer />
        </SharedWatchProvider>,
      );
      if (remount) {
        rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
      }
      const nextModel = { ...model, plural: 'newllminferenceservices' };
      rerender(
        <SharedWatchProvider>
          <LeaseConsumer watchModel={nextModel} />
        </SharedWatchProvider>,
      );
      expect([...sdkWatches.values()]).toMatchObject([{ refs: 1, plural: nextModel.plural }]);
    },
  );

  it.each([false, true])(
    'should restart when the model changes watch support (previously supported: %s)',
    (previouslySupported) => {
      const previousModel: K8sModelCommon = {
        ...model,
        verbs: previouslySupported ? ['watch'] : ['list'],
      };
      const nextModel: K8sModelCommon = {
        ...model,
        verbs: previouslySupported ? ['list'] : ['watch'],
      };
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer watchModel={previousModel} />
        </SharedWatchProvider>,
      );

      rerender(
        <SharedWatchProvider>
          <LeaseConsumer watchModel={nextModel} />
        </SharedWatchProvider>,
      );

      expect([...sdkWatches.values()]).toMatchObject([{ refs: 1, verbs: nextModel.verbs }]);
    },
  );

  it.each([false, true])(
    'should use the new plural after switching model sources (retained watch used discovery: %s)',
    (retainedWatchUsedDiscovery) => {
      const explicitModel = { ...model, plural: 'explicitllminferenceservices' };
      const { rerender } = render(
        <SharedWatchProvider>
          <LeaseConsumer watchModel={retainedWatchUsedDiscovery ? null : explicitModel} />
        </SharedWatchProvider>,
      );
      rerender(<SharedWatchProvider>{null}</SharedWatchProvider>);
      expect(activeWatchRefs.size).toBe(1);

      rerender(
        <SharedWatchProvider>
          <LeaseConsumer watchModel={retainedWatchUsedDiscovery ? explicitModel : null} />
        </SharedWatchProvider>,
      );

      const expectedModel = retainedWatchUsedDiscovery ? explicitModel : model;
      expect([...sdkWatches.values()]).toMatchObject([{ refs: 1, plural: expectedModel.plural }]);
    },
  );

  it.each([false, true])('should preserve selector order (explicit options: %s)', (withOptions) => {
    const first = { ...resource, selector: { matchLabels: { z: 'last', a: 'first' } } };
    const second = { ...resource, selector: { matchLabels: { a: 'first', z: 'last' } } };
    const firstOptions = withOptions ? { headers: { 'X-Watch': 'first' } } : undefined;
    const secondOptions = withOptions ? { headers: { 'X-Watch': 'second' } } : undefined;

    render(
      <SharedWatchProvider>
        <LeaseConsumer watchResource={first} options={firstOptions} />
        <LeaseConsumer watchResource={second} options={secondOptions} />
      </SharedWatchProvider>,
    );

    expect([...sdkWatches.values()].map((watch) => watch.options)).toEqual([
      firstOptions,
      secondOptions,
    ]);
    expect(activeWatchRefs.size).toBe(withOptions ? 2 : 4);
  });

  it('should preserve distinct SDK watch identities for different expression key orders', () => {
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

    expect(sdkWatches.size).toBe(2);
    expect(activeWatchRefs.size).toBe(4);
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
