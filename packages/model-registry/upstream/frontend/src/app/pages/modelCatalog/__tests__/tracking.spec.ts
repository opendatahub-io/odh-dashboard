import { ModelCatalogFilterStates } from '~/app/modelCatalogTypes';
import {
  ModelCatalogNumberFilterKey,
  ModelCatalogProvider,
  ModelCatalogSortOption,
  ModelCatalogStringFilterKey,
  ModelCatalogTask,
  UseCaseOptionValue,
} from '~/concepts/modelCatalog/const';
import {
  appendOrClearPending,
  buildModelCatalogDetailsNavigationState,
  claimDetailsViewedTracking,
  countActiveFilters,
  getToggledFilterValue,
  isModelCatalogDetailsNavigationState,
  removePendingByActionIds,
  resetDetailsViewedTracking,
  toFilterAppliedType,
  toSortChangedOption,
} from '~/app/pages/modelCatalog/tracking';

const emptyFilters = (): ModelCatalogFilterStates => ({
  [ModelCatalogStringFilterKey.TASK]: [],
  [ModelCatalogStringFilterKey.PROVIDER]: [],
  [ModelCatalogStringFilterKey.LICENSE]: [],
  [ModelCatalogStringFilterKey.LANGUAGE]: [],
  [ModelCatalogStringFilterKey.HARDWARE_TYPE]: [],
  [ModelCatalogStringFilterKey.HARDWARE_CONFIGURATION]: [],
  [ModelCatalogStringFilterKey.USE_CASE]: [],
  [ModelCatalogNumberFilterKey.MAX_RPS]: undefined,
  [ModelCatalogNumberFilterKey.COLD_START_LOAD_TIME]: undefined,
  [ModelCatalogNumberFilterKey.MIN_VRAM]: undefined,
  [ModelCatalogNumberFilterKey.IMAGE_SIZE]: undefined,
  [ModelCatalogStringFilterKey.TENSOR_TYPE]: [],
  [ModelCatalogStringFilterKey.VALIDATED_CONFIGURATION]: [],
});

const noDefaults = () => undefined;

describe('countActiveFilters', () => {
  it('should return 0 when no filters are selected', () => {
    expect(
      countActiveFilters(emptyFilters(), {
        performanceViewEnabled: false,
        getPerformanceFilterDefaultValue: noDefaults,
      }),
    ).toBe(0);
  });

  it('should count each selected basic filter value', () => {
    const filters = emptyFilters();
    filters[ModelCatalogStringFilterKey.PROVIDER] = [
      ModelCatalogProvider.META,
      ModelCatalogProvider.IBM,
    ];
    filters[ModelCatalogStringFilterKey.TASK] = [ModelCatalogTask.TEXT_GENERATION];

    expect(
      countActiveFilters(filters, {
        performanceViewEnabled: false,
        getPerformanceFilterDefaultValue: noDefaults,
      }),
    ).toBe(3);
  });

  it('should ignore performance defaults when performance view is enabled', () => {
    const filters = emptyFilters();
    filters[ModelCatalogStringFilterKey.USE_CASE] = [UseCaseOptionValue.CHATBOT];
    filters[ModelCatalogNumberFilterKey.MAX_RPS] = 10;

    expect(
      countActiveFilters(filters, {
        performanceViewEnabled: true,
        getPerformanceFilterDefaultValue: (key) =>
          key === ModelCatalogStringFilterKey.USE_CASE ? [UseCaseOptionValue.CHATBOT] : undefined,
      }),
    ).toBe(1);
  });
});

describe('toFilterAppliedType', () => {
  it('should map catalog filter keys to analytics filter types', () => {
    expect(toFilterAppliedType(ModelCatalogStringFilterKey.PROVIDER)).toBe('provider');
    expect(toFilterAppliedType(ModelCatalogNumberFilterKey.IMAGE_SIZE)).toBe('containerSize');
    expect(toFilterAppliedType(ModelCatalogStringFilterKey.LANGUAGE)).toBeUndefined();
  });
});

describe('toSortChangedOption', () => {
  it('should map sort options to analytics values', () => {
    expect(toSortChangedOption(ModelCatalogSortOption.LOWEST_LATENCY)).toBe('latency');
    expect(toSortChangedOption(ModelCatalogSortOption.LOWEST_COLD_START)).toBe('coldStart');
    expect(toSortChangedOption(ModelCatalogSortOption.RECENT_PUBLISH)).toBe('updated');
  });
});

describe('getToggledFilterValue', () => {
  it('should return the added value when selecting a filter', () => {
    expect(
      getToggledFilterValue(
        [ModelCatalogProvider.META],
        [ModelCatalogProvider.META, ModelCatalogProvider.IBM],
      ),
    ).toBe(ModelCatalogProvider.IBM);
  });

  it('should return the removed value when deselecting a filter', () => {
    expect(
      getToggledFilterValue(
        [ModelCatalogProvider.META, ModelCatalogProvider.IBM],
        [ModelCatalogProvider.META],
      ),
    ).toBe(ModelCatalogProvider.IBM);
  });

  it('should treat undefined previous values as an empty selection', () => {
    expect(getToggledFilterValue(undefined, [ModelCatalogProvider.META])).toBe(
      ModelCatalogProvider.META,
    );
  });

  it('should return undefined when the selection did not change', () => {
    expect(
      getToggledFilterValue([ModelCatalogProvider.META], [ModelCatalogProvider.META]),
    ).toBeUndefined();
  });
});

describe('buildModelCatalogDetailsNavigationState', () => {
  it('should preserve card entry source and active filter state', () => {
    const filters = emptyFilters();
    filters[ModelCatalogStringFilterKey.PROVIDER] = [ModelCatalogProvider.META];

    expect(
      buildModelCatalogDetailsNavigationState('cardName', filters, {
        performanceViewEnabled: true,
        getPerformanceFilterDefaultValue: noDefaults,
      }),
    ).toEqual({
      entrySource: 'cardName',
      hasActiveFilters: true,
      isPerformanceView: true,
    });
  });
});

describe('isModelCatalogDetailsNavigationState', () => {
  it('should accept known catalog entry sources only', () => {
    expect(isModelCatalogDetailsNavigationState({ entrySource: 'cardName' })).toBe(true);
    expect(isModelCatalogDetailsNavigationState({ entrySource: 'benchmarksLink' })).toBe(true);
    expect(isModelCatalogDetailsNavigationState({ entrySource: 'directUrl' })).toBe(false);
    expect(isModelCatalogDetailsNavigationState(null)).toBe(false);
  });
});

describe('claimDetailsViewedTracking', () => {
  beforeEach(() => {
    resetDetailsViewedTracking();
  });

  it('should claim a model key once until reset', () => {
    expect(claimDetailsViewedTracking('source/model-a')).toBe(true);
    expect(claimDetailsViewedTracking('source/model-a')).toBe(false);
    expect(claimDetailsViewedTracking('source/model-b')).toBe(true);

    resetDetailsViewedTracking();
    expect(claimDetailsViewedTracking('source/model-a')).toBe(true);
  });
});

describe('appendOrClearPending', () => {
  it('should clear the queue when pending is null', () => {
    const prev = appendOrClearPending([], {
      filterType: 'provider' as const,
      filterValue: 'Meta',
      isSelected: true,
    });
    expect(appendOrClearPending(prev, null)).toEqual([]);
  });

  it('should append actions without overwriting earlier ones', () => {
    const withFirst = appendOrClearPending([], {
      filterType: 'provider' as const,
      filterValue: 'Meta',
      isSelected: true,
    });
    const withBoth = appendOrClearPending(withFirst, {
      filterType: 'provider' as const,
      filterValue: 'IBM',
      isSelected: true,
    });

    expect(withBoth.map((item) => item.filterValue)).toEqual(['Meta', 'IBM']);
    expect(withBoth[0].actionId).toBeTruthy();
    expect(withBoth[1].actionId).toBeTruthy();
    expect(withBoth[0].actionId).not.toBe(withBoth[1].actionId);
  });

  it('should append search pending actions without overwriting earlier ones', () => {
    const withFirst = appendOrClearPending([], { kind: 'search' as const });
    const withBoth = appendOrClearPending(withFirst, { kind: 'search' as const });

    expect(withBoth).toHaveLength(2);
    expect(withBoth[0].kind).toBe('search');
    expect(withBoth[1].kind).toBe('search');
    expect(withBoth[0].actionId).not.toBe(withBoth[1].actionId);
  });
});

describe('removePendingByActionIds', () => {
  it('should remove only settled actionIds and keep later enqueues', () => {
    const first = appendOrClearPending([], {
      filterType: 'provider' as const,
      filterValue: 'Meta',
      isSelected: false,
    });
    const withSecond = appendOrClearPending(first, {
      filterType: 'provider' as const,
      filterValue: 'IBM',
      isSelected: false,
    });
    const withThird = appendOrClearPending(withSecond, {
      filterType: 'provider' as const,
      filterValue: 'Google',
      isSelected: false,
    });

    const remaining = removePendingByActionIds(withThird, [
      withThird[0].actionId,
      withThird[1].actionId,
    ]);
    expect(remaining.map((item) => item.filterValue)).toEqual(['Google']);
  });
});
