/* eslint-disable camelcase */
import * as React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  Content,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  Flex,
  FlexItem,
  Gallery,
  GalleryItem,
  Label,
  LabelGroup,
  MenuToggle,
  Pagination,
  SearchInput,
  Select,
  SelectList,
  SelectOption,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarFilter,
  ToolbarGroup,
  ToolbarItem,
  ToolbarToggleGroup,
} from '@patternfly/react-core';
import { ExclamationCircleIcon, FilterIcon, SearchIcon } from '@patternfly/react-icons';
import { mockCuratedBenchmarkSuiteCollections } from '~/app/mockBenchmarkSuiteCollections';
import { useCollectionsQuery, useDeleteCollectionMutation } from '~/app/hooks/collections';
import { useNotification } from '~/app/hooks/useNotification';
import useSearchInputTracking from '~/app/hooks/useSearchInputTracking';
import { getCuratedCollectionConfig } from '~/app/curatedSuiteConfig';
import BenchmarkSuiteCard, { isPopularCollection } from '~/app/components/BenchmarkSuiteCard';
import BenchmarkSuiteCardSkeleton from '~/app/components/BenchmarkSuiteCardSkeleton';
import type { BenchmarkSuiteCardAction } from '~/app/components/BenchmarkSuiteCard';
import DeleteConfirmationModal from '~/app/components/DeleteConfirmationModal';
import SearchableMultiSelectFilter from '~/app/components/SearchableMultiSelectFilter';
import type { Collection, CollectionFilterParams, CollectionScope } from '~/app/types';
import {
  formatCategory,
  getBenchmarkDisplayName,
  getMetricDisplayName,
} from '~/app/components/benchmarkUtils';
import type { BenchmarkNameMap } from '~/app/components/benchmarkUtils';
import { CollectionSortOption, collectionSortLabels } from '~/app/pages/const';
import { isCollectionSortOption, sortCollections } from '~/app/utilities/collectionListFilters';
import { useEvalHubTracking } from '~/app/tracking/useEvalHubTracking';
import type {
  BenchmarkCollectionFilterType,
  EvalHubCollectionSurface,
} from '~/app/tracking/evalhubTrackingConstants';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import './BenchmarkSuitesGallery.scss';

// TODO: Remove this curated mock fallback once the curated collections API is available.
const DEFAULT_PAGE_SIZE = 8;
const PAGE_SIZE_OPTIONS = [8, 16, 32];
const GALLERY_LOADING_CARD_COUNT = 6;

type SelectedFilterGroupProps = {
  categoryName: string;
  formatLabel?: (value: string) => string;
  onClearAll: () => void;
  onRemove: (value: string) => void;
  selected: string[];
  testId: string;
};

const SelectedFilterGroup: React.FC<SelectedFilterGroupProps> = ({
  categoryName,
  formatLabel = (value) => value,
  onClearAll,
  onRemove,
  selected,
  testId,
}) => {
  if (selected.length === 0) {
    return null;
  }

  return (
    <ToolbarItem variant="label-group">
      <LabelGroup categoryName={categoryName} isClosable onClick={onClearAll} data-testid={testId}>
        {selected.map((value) => (
          <Label
            key={value}
            variant="outline"
            onClose={(event) => {
              event.stopPropagation();
              onRemove(value);
            }}
            data-testid={`${testId}-tag-${value}`}
          >
            {formatLabel(value)}
          </Label>
        ))}
      </LabelGroup>
    </ToolbarItem>
  );
};

// These are the collection fields or derived values that can provide options for filter dropdowns.
type CollectionFilterField =
  | 'domains'
  | 'evaluation_targets'
  | 'industries'
  | 'tags'
  | 'tasks'
  | 'modalities'
  | 'metrics'
  | 'benchmarks';

type CollectionFilterOptions = {
  domains: string[];
  evaluatesTypes: string[];
  industries: string[];
  tags: string[];
  tasks: string[];
  modalities: string[];
  metrics: string[];
  benchmarks: string[];
};

const EMPTY_COLLECTION_FILTER_OPTIONS: CollectionFilterOptions = {
  domains: [],
  evaluatesTypes: [],
  industries: [],
  tags: [],
  tasks: [],
  modalities: [],
  metrics: [],
  benchmarks: [],
};

const mergeFilterOptions = (previous: string[], next: string[]): string[] =>
  [...new Set([...previous, ...next])].toSorted();

const sortFilterOptionsByLabel = (
  options: string[],
  formatLabel: (value: string) => string,
): string[] =>
  [...options].toSorted((first, second) => {
    const labelComparison = formatLabel(first).localeCompare(formatLabel(second), undefined, {
      sensitivity: 'base',
    });
    return labelComparison || first.localeCompare(second, undefined, { sensitivity: 'base' });
  });

const sortCollectionsByName = (collections: Collection[]): Collection[] =>
  [...collections].toSorted((first, second) => {
    const nameComparison = first.name.localeCompare(second.name, undefined, {
      sensitivity: 'base',
    });
    return nameComparison || first.resource.id.localeCompare(second.resource.id);
  });

const areStringArraysEqual = (first: string[], second: string[]): boolean =>
  first.length === second.length && first.every((value, index) => value === second[index]);

const toggleFilterValue = (selected: string[], value: string): string[] =>
  selected.includes(value)
    ? selected.filter((selectedValue) => selectedValue !== value)
    : [...selected, value];

/** Reads the values for a filter from one collection. */
const getCollectionFieldValues = (
  collection: Collection,
  field: CollectionFilterField,
): string[] => {
  if (field === 'benchmarks') {
    return [...new Set((collection.benchmarks ?? []).map((benchmark) => benchmark.id))];
  }

  if (field === 'metrics') {
    return [
      ...new Set(
        (collection.benchmarks ?? [])
          .map((benchmark) => benchmark.primary_score?.metric)
          .filter((metric): metric is string => Boolean(metric)),
      ),
    ];
  }

  return collection[field] ?? [];
};

/**
 * Builds a dropdown's options from all values returned by the collections. Set removes duplicates,
 * and sorting keeps the menu order stable between renders.
 */
const getAvailableFilterOptions = (
  collections: Collection[],
  field: CollectionFilterField,
): string[] =>
  [
    ...new Set(collections.flatMap((collection) => getCollectionFieldValues(collection, field))),
  ].toSorted();

export const hasCuratedIndex = (collection: Collection): boolean =>
  typeof collection.curation_order === 'number' &&
  Number.isFinite(collection.curation_order) &&
  collection.curation_order > 0;

type BenchmarkSuitesGalleryProps = {
  namespace: string;
  benchmarkNameMap?: BenchmarkNameMap;
  showFilters?: boolean;
  showSort?: boolean;
  showEvaluatesFilter?: boolean;
  showPagination?: boolean;
  showPaginationControls?: boolean;
  showContextualActions?: boolean;
  scope?: CollectionScope;
  trackingSurface?: EvalHubCollectionSurface;
  queryFilters?: CollectionFilterParams;
  // System collections without a curation order are not part of the curated gallery.
  requireCuratedIndex?: boolean;
  primaryActionLabel?: string;
  primaryActionRoute?: (collection: Collection) => string;
  primaryActionState?: unknown;
  primaryActionVariant?: 'primary' | 'secondary' | 'tertiary';
  dropdownActionLabel?: string;
  dropdownActionRoute?: (collection: Collection) => string;
  dropdownActionState?: unknown;
  // TODO: Remove this temporary switch once curated collections use the API.
  useMockFallback?: boolean;
  /** Replaces the default unfiltered empty state (filter-empty messaging is unchanged). */
  emptyState?: React.ReactNode;
  onPrimaryAction: (collection: Collection) => void;
  onDropdownAction?: (collection: Collection) => void;
  onEditCollection?: (collection: Collection) => void;
  onDuplicateCollection: (collection: Collection) => void;
  onSelectCollection: (collection: Collection) => boolean | void;
};

const BenchmarkSuitesGallery: React.FC<BenchmarkSuitesGalleryProps> = ({
  namespace,
  benchmarkNameMap,
  showFilters = false,
  showSort = false,
  showEvaluatesFilter = true,
  showPagination = false,
  showPaginationControls = true,
  showContextualActions = true,
  scope = 'tenant',
  trackingSurface = 'collection_gallery',
  queryFilters,
  requireCuratedIndex = false,
  primaryActionLabel = 'Run',
  primaryActionRoute,
  primaryActionState,
  primaryActionVariant = 'secondary',
  dropdownActionLabel,
  dropdownActionRoute,
  dropdownActionState,
  useMockFallback = false,
  emptyState,
  onPrimaryAction,
  onDropdownAction,
  onEditCollection,
  onDuplicateCollection,
  onSelectCollection,
}) => {
  const { createEvalHubTrackingScope, trackEvalHubEvent } = useEvalHubTracking();

  const [nameFilter, setNameFilter] = React.useState('');
  const [domainFilter, setDomainFilter] = React.useState<string[]>([]);
  const [evaluatesFilter, setEvaluatesFilter] = React.useState<string[]>([]);
  const [industryFilter, setIndustryFilter] = React.useState<string[]>([]);
  const [tagFilter, setTagFilter] = React.useState<string[]>([]);
  const [taskFilter, setTaskFilter] = React.useState<string[]>([]);
  const [modalityFilter, setModalityFilter] = React.useState<string[]>([]);
  const [metricFilter, setMetricFilter] = React.useState<string[]>([]);
  const [benchmarkFilter, setBenchmarkFilter] = React.useState<string[]>([]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(DEFAULT_PAGE_SIZE);
  const [collectionToDelete, setCollectionToDelete] = React.useState<Collection | null>(null);
  const [showMoreFilters, setShowMoreFilters] = React.useState(false);
  const [sortOption, setSortOption] = React.useState(CollectionSortOption.DATE_CREATED_DESC);
  const [isSortOpen, setIsSortOpen] = React.useState(false);
  const trackingScope = React.useRef(createEvalHubTrackingScope()).current;
  const loadingCardCount = GALLERY_LOADING_CARD_COUNT;
  const notification = useNotification();

  const trackCollectionFilterApplied = React.useCallback(
    (filterType: BenchmarkCollectionFilterType, selectedValues: string[]) => {
      const normalizedSelectedValues = [
        ...new Set(selectedValues.map((value) => value.trim()).filter(Boolean)),
      ].toSorted((first, second) =>
        first.localeCompare(second, undefined, { sensitivity: 'base' }),
      );

      if (normalizedSelectedValues.length === 0) {
        return;
      }

      trackEvalHubEvent(
        EVAL_HUB_EVENTS.BENCHMARK_COLLECTION_FILTER_APPLIED,
        {
          filterType,
          value: normalizedSelectedValues.join(', '),
          surface: trackingSurface,
        },
        { collectionType: scope === 'system' ? 'system' : 'custom' },
      );
    },
    [trackEvalHubEvent, scope, trackingSurface],
  );

  const handleToggleCollectionFilter = React.useCallback(
    (
      filterType: BenchmarkCollectionFilterType,
      selectedValues: string[],
      value: string,
      setSelectedValues: React.Dispatch<React.SetStateAction<string[]>>,
    ) => {
      const nextSelectedValues = toggleFilterValue(selectedValues, value);
      setSelectedValues(nextSelectedValues);
      trackCollectionFilterApplied(filterType, nextSelectedValues);
    },
    [trackCollectionFilterApplied],
  );

  const handleSearchCommit = React.useCallback(
    (trimmedLength: number) => {
      trackCollectionFilterApplied('search', [String(trimmedLength)]);
    },
    [trackCollectionFilterApplied],
  );
  const searchInputTrackingProps = useSearchInputTracking(handleSearchCommit, nameFilter);
  const resetSearchInputTracking = searchInputTrackingProps.reset;

  const clearFilters = React.useCallback(() => {
    setNameFilter('');
    setDomainFilter([]);
    setEvaluatesFilter([]);
    setIndustryFilter([]);
    setTagFilter([]);
    setTaskFilter([]);
    setModalityFilter([]);
    setMetricFilter([]);
    setBenchmarkFilter([]);
    resetSearchInputTracking();
  }, [resetSearchInputTracking]);
  const queryFiltersKey = React.useMemo(
    () =>
      [
        queryFilters?.domains?.join(',') ?? '',
        queryFilters?.industries?.join(',') ?? '',
        queryFilters?.evaluationTargets?.join(',') ?? '',
      ].join('|'),
    [queryFilters],
  );
  const [filterOptions, setFilterOptions] = React.useState(EMPTY_COLLECTION_FILTER_OPTIONS);
  const filterOptionsKey = `${namespace}|${scope}|${queryFiltersKey}`;
  const previousFilterOptionsKey = React.useRef(filterOptionsKey);
  const isClientSideFiltering =
    showPagination &&
    Boolean(
      nameFilter.trim() ||
      domainFilter.length > 0 ||
      evaluatesFilter.length > 0 ||
      industryFilter.length > 0 ||
      tagFilter.length > 0 ||
      taskFilter.length > 0 ||
      modalityFilter.length > 0 ||
      metricFilter.length > 0 ||
      benchmarkFilter.length > 0,
    );
  const queryLimit =
    showPagination &&
    showPaginationControls &&
    !requireCuratedIndex &&
    !isClientSideFiltering &&
    !showSort
      ? pageSize
      : undefined;
  const queryOffset =
    showPaginationControls &&
    showPagination &&
    !isClientSideFiltering &&
    !requireCuratedIndex &&
    !showSort
      ? (page - 1) * pageSize
      : undefined;
  // Keep route-level filters such as the curated agent/model selection on the API request.
  // User-selected gallery filters and sorting are applied locally against the fetched collection
  // set. When a filter or sort is active, that set is the BFF fetch-all aggregate (no
  // limit/offset) rather than an API page, until filtering and ordering move fully to the API.
  // TODO: Use API-side filtering and ordering here; the fetch-all aggregate is only a temporary
  // approximation and can miss collections beyond the BFF item cap.
  const { data, isLoading, isFetching, error, refetch } = useCollectionsQuery(
    namespace,
    scope,
    queryLimit,
    requireCuratedIndex ? 'curation_order' : undefined,
    queryFilters,
    queryOffset,
  );
  const {
    isPending: isDeleting,
    mutateAsync: deleteCollection,
    reset: resetDeleteMutation,
  } = useDeleteCollectionMutation(namespace);
  const apiItems = data?.items;
  const apiCollections = React.useMemo(() => apiItems ?? [], [apiItems]);
  const hasApiCollections = apiCollections.length > 0;
  const mockEvaluationTarget = queryFilters?.evaluationTargets?.[0];
  const mockCollections = React.useMemo(
    () =>
      requireCuratedIndex
        ? mockCuratedBenchmarkSuiteCollections(
            mockEvaluationTarget === 'agent' || mockEvaluationTarget === 'model'
              ? mockEvaluationTarget
              : undefined,
          )
        : [],
    [mockEvaluationTarget, requireCuratedIndex],
  );
  // When mock fallback is enabled, keep the gallery usable while the backing API is unavailable.
  // Real-API entry points disable this fallback so they still show the error state.
  const shouldShowLoadError = Boolean(error) && !useMockFallback;
  // TODO: Remove the mock fallback and this switch once the collections API is the source of
  // truth for every benchmark suite gallery.
  const isUsingMockCollections = useMockFallback && !isLoading && Boolean(error);
  React.useEffect(() => () => trackingScope.clear(), [trackingScope]);

  React.useEffect(() => {
    if (isLoading || isFetching || shouldShowLoadError) {
      return;
    }

    trackingScope.trackEventOnce(
      EVAL_HUB_EVENTS.COLLECTION_GALLERY_VIEWED,
      `${namespace}:${scope}:${queryFilters?.evaluationTargets?.join(',') ?? 'all'}`,
      { surface: trackingSurface },
      { collectionType: scope === 'system' ? 'system' : 'custom' },
    );
  }, [
    isFetching,
    isLoading,
    namespace,
    queryFilters?.evaluationTargets,
    scope,
    shouldShowLoadError,
    trackingScope,
    trackingSurface,
  ]);
  const collections = React.useMemo(() => {
    if (shouldShowLoadError || isLoading) {
      return [];
    }
    const availableCollections = isUsingMockCollections ? mockCollections : apiCollections;
    return requireCuratedIndex
      ? availableCollections.filter(hasCuratedIndex)
      : availableCollections;
  }, [
    apiCollections,
    isLoading,
    isUsingMockCollections,
    mockCollections,
    requireCuratedIndex,
    shouldShowLoadError,
  ]);
  const sourceCollections = React.useMemo(
    () => (scope === 'tenant' && !showSort ? sortCollectionsByName(collections) : collections),
    [collections, scope, showSort],
  );
  const benchmarkLabels = React.useMemo(() => {
    const labels = new Map<string, string>();
    sourceCollections.forEach((collection) => {
      (collection.benchmarks ?? []).forEach((benchmark) => {
        if (!labels.has(benchmark.id)) {
          labels.set(benchmark.id, getBenchmarkDisplayName(benchmark, benchmarkNameMap));
        }
      });
    });
    return labels;
  }, [benchmarkNameMap, sourceCollections]);
  const formatBenchmarkLabel = React.useCallback(
    (benchmarkId: string) => benchmarkLabels.get(benchmarkId) ?? benchmarkId,
    [benchmarkLabels],
  );
  const totalCount = hasApiCollections
    ? (data?.total_count ?? collections.length)
    : collections.length;
  // Fetch-all mode only: the BFF aggregate hit its item cap, so the fetched set is not the
  // complete list and client-side search, filters, and sorting only cover the loaded part.
  const isListTruncated = data?.truncated === true;

  // All filter dropdowns use the same helper so their options stay in sync with the collection
  // fields returned by the API or the temporary mock fallback.
  const availableDomains = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'domains'),
    [sourceCollections],
  );
  const availableEvaluatesTypes = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'evaluation_targets'),
    [sourceCollections],
  );
  const availableIndustries = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'industries'),
    [sourceCollections],
  );
  const availableTags = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'tags'),
    [sourceCollections],
  );
  const availableTasks = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'tasks'),
    [sourceCollections],
  );
  const availableModalities = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'modalities'),
    [sourceCollections],
  );
  const availableMetrics = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'metrics'),
    [sourceCollections],
  );
  const availableBenchmarks = React.useMemo(
    () => getAvailableFilterOptions(sourceCollections, 'benchmarks'),
    [sourceCollections],
  );
  React.useEffect(() => {
    setFilterOptions((previous) => {
      const next = {
        domains: mergeFilterOptions(previous.domains, availableDomains),
        evaluatesTypes: mergeFilterOptions(previous.evaluatesTypes, availableEvaluatesTypes),
        industries: mergeFilterOptions(previous.industries, availableIndustries),
        tags: mergeFilterOptions(previous.tags, availableTags),
        tasks: mergeFilterOptions(previous.tasks, availableTasks),
        modalities: mergeFilterOptions(previous.modalities, availableModalities),
        metrics: mergeFilterOptions(previous.metrics, availableMetrics),
        benchmarks: mergeFilterOptions(previous.benchmarks, availableBenchmarks),
      };

      if (
        areStringArraysEqual(previous.domains, next.domains) &&
        areStringArraysEqual(previous.evaluatesTypes, next.evaluatesTypes) &&
        areStringArraysEqual(previous.industries, next.industries) &&
        areStringArraysEqual(previous.tags, next.tags) &&
        areStringArraysEqual(previous.tasks, next.tasks) &&
        areStringArraysEqual(previous.modalities, next.modalities) &&
        areStringArraysEqual(previous.metrics, next.metrics) &&
        areStringArraysEqual(previous.benchmarks, next.benchmarks)
      ) {
        return previous;
      }

      return next;
    });
  }, [
    availableDomains,
    availableEvaluatesTypes,
    availableIndustries,
    availableMetrics,
    availableModalities,
    availableBenchmarks,
    availableTags,
    availableTasks,
  ]);

  React.useEffect(() => {
    if (previousFilterOptionsKey.current === filterOptionsKey) {
      return;
    }
    previousFilterOptionsKey.current = filterOptionsKey;
    setFilterOptions(EMPTY_COLLECTION_FILTER_OPTIONS);
  }, [filterOptionsKey]);

  const evaluatesOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.evaluatesTypes, availableEvaluatesTypes),
    [availableEvaluatesTypes, filterOptions.evaluatesTypes],
  );
  const industryOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.industries, availableIndustries),
    [availableIndustries, filterOptions.industries],
  );
  const domainOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.domains, availableDomains),
    [availableDomains, filterOptions.domains],
  );
  const tagOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.tags, availableTags),
    [availableTags, filterOptions.tags],
  );
  const taskOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.tasks, availableTasks),
    [availableTasks, filterOptions.tasks],
  );
  const modalityOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.modalities, availableModalities),
    [availableModalities, filterOptions.modalities],
  );
  const metricOptions = React.useMemo(
    () => mergeFilterOptions(filterOptions.metrics, availableMetrics),
    [availableMetrics, filterOptions.metrics],
  );
  const benchmarkOptions = React.useMemo(
    () =>
      sortFilterOptionsByLabel(
        mergeFilterOptions(filterOptions.benchmarks, availableBenchmarks),
        formatBenchmarkLabel,
      ),
    [availableBenchmarks, filterOptions.benchmarks, formatBenchmarkLabel],
  );

  const filteredCollections = React.useMemo(() => {
    const normalizedNameFilter = nameFilter.trim().toLowerCase();

    return sourceCollections.filter((collection) => {
      if (normalizedNameFilter && !collection.name.toLowerCase().includes(normalizedNameFilter)) {
        return false;
      }
      if (
        domainFilter.length > 0 &&
        !domainFilter.some((value) =>
          getCollectionFieldValues(collection, 'domains').includes(value),
        )
      ) {
        return false;
      }
      if (
        evaluatesFilter.length > 0 &&
        !evaluatesFilter.some((value) =>
          getCollectionFieldValues(collection, 'evaluation_targets').includes(value),
        )
      ) {
        return false;
      }
      if (
        industryFilter.length > 0 &&
        !industryFilter.some((value) =>
          getCollectionFieldValues(collection, 'industries').includes(value),
        )
      ) {
        return false;
      }
      if (
        tagFilter.length > 0 &&
        !tagFilter.some((value) => getCollectionFieldValues(collection, 'tags').includes(value))
      ) {
        return false;
      }
      if (
        taskFilter.length > 0 &&
        !taskFilter.some((value) => getCollectionFieldValues(collection, 'tasks').includes(value))
      ) {
        return false;
      }
      if (
        modalityFilter.length > 0 &&
        !modalityFilter.some((value) =>
          getCollectionFieldValues(collection, 'modalities').includes(value),
        )
      ) {
        return false;
      }
      if (
        metricFilter.length > 0 &&
        !metricFilter.some((value) =>
          getCollectionFieldValues(collection, 'metrics').includes(value),
        )
      ) {
        return false;
      }
      if (
        benchmarkFilter.length > 0 &&
        !benchmarkFilter.some((value) =>
          getCollectionFieldValues(collection, 'benchmarks').includes(value),
        )
      ) {
        return false;
      }
      return true;
    });
  }, [
    domainFilter,
    evaluatesFilter,
    industryFilter,
    metricFilter,
    modalityFilter,
    nameFilter,
    sourceCollections,
    tagFilter,
    taskFilter,
    benchmarkFilter,
  ]);

  // Sorting is applied locally, so the whole fetched result set is ordered before it is sliced
  // into pages. The fetched set is the BFF fetch-all aggregate (no limit/offset).
  const sortedCollections = React.useMemo(
    () => (showSort ? sortCollections(filteredCollections, sortOption) : filteredCollections),
    [filteredCollections, showSort, sortOption],
  );

  // Mock data, client-side-filtered results, and sorted results need local slicing.
  const shouldUseClientSidePagination =
    isUsingMockCollections || isClientSideFiltering || requireCuratedIndex || showSort;
  // TODO: Remove the mock count branch when mock collections are no longer needed and always use
  // the API total_count for pagination.
  const filteredCollectionCount =
    showPagination && showPaginationControls
      ? shouldUseClientSidePagination
        ? sortedCollections.length
        : (data?.total_count ?? sortedCollections.length)
      : totalCount;
  // A server-side count drop (for example, deleting the last suite on the last page) can leave
  // the page state beyond the last valid page. Render the clamped page; the effect below corrects
  // the state itself so the next server-side query offset is clamped too.
  const maxPage = Math.max(1, Math.ceil(filteredCollectionCount / pageSize));
  const currentPage = Math.min(page, maxPage);
  const visibleCollections = showPagination
    ? showPaginationControls
      ? shouldUseClientSidePagination
        ? sortedCollections.slice((currentPage - 1) * pageSize, currentPage * pageSize)
        : sortedCollections.slice(0, pageSize)
      : sortedCollections
    : showSort
      ? sortedCollections
      : sourceCollections;
  const hasPopularCollections = visibleCollections.some(isPopularCollection);
  const hasActiveFilters = Boolean(
    nameFilter ||
    domainFilter.length > 0 ||
    evaluatesFilter.length > 0 ||
    industryFilter.length > 0 ||
    tagFilter.length > 0 ||
    taskFilter.length > 0 ||
    modalityFilter.length > 0 ||
    metricFilter.length > 0 ||
    benchmarkFilter.length > 0,
  );
  const isCollectionListEmpty = !isLoading && sourceCollections.length === 0 && !hasActiveFilters;
  const areFiltersDisabled = shouldShowLoadError || isCollectionListEmpty;
  const isRefreshing = isFetching && !isLoading;
  const hasMoreFilterOptions = Boolean(
    (showEvaluatesFilter && evaluatesOptions.length > 0) ||
    industryOptions.length > 0 ||
    modalityOptions.length > 0 ||
    tagOptions.length > 0 ||
    taskOptions.length > 0,
  );
  React.useEffect(() => {
    if (page > maxPage) {
      setPage(maxPage);
    }
  }, [page, maxPage]);

  React.useEffect(() => {
    setPage(1);
  }, [
    domainFilter,
    evaluatesFilter,
    industryFilter,
    metricFilter,
    modalityFilter,
    nameFilter,
    namespace,
    sortOption,
    tagFilter,
    taskFilter,
    benchmarkFilter,
  ]);

  React.useEffect(() => {
    setPage(1);
    setSortOption(CollectionSortOption.DATE_CREATED_DESC);
    setNameFilter('');
    setDomainFilter([]);
    setEvaluatesFilter([]);
    setIndustryFilter([]);
    setTagFilter([]);
    setTaskFilter([]);
    setModalityFilter([]);
    setMetricFilter([]);
    setBenchmarkFilter([]);
    resetSearchInputTracking();
  }, [queryFiltersKey, scope, resetSearchInputTracking]);

  const handleDeleteSelect = React.useCallback(
    (collection: Collection) => {
      resetDeleteMutation();
      setCollectionToDelete(collection);
    },
    [resetDeleteMutation],
  );

  const handleDeleteConfirm = React.useCallback(async () => {
    if (!collectionToDelete) {
      return;
    }
    try {
      await deleteCollection(collectionToDelete.resource.id);
      trackEvalHubEvent(
        EVAL_HUB_EVENTS.COLLECTION_DELETED,
        {
          collectionName: collectionToDelete.name,
          outcome: 'success',
        },
        {
          collectionType: collectionToDelete.resource.read_only ? 'system' : 'custom',
          providerType: collectionToDelete.benchmarks?.[0]?.provider_id,
        },
      );
      notification.success('Collection deleted', `"${collectionToDelete.name}" has been deleted.`);
      setCollectionToDelete(null);
    } catch (deleteError) {
      const message =
        deleteError instanceof Error ? deleteError.message : 'Unable to delete collection.';
      trackEvalHubEvent(
        EVAL_HUB_EVENTS.COLLECTION_DELETED,
        {
          collectionName: collectionToDelete.name,
          outcome: 'error',
          error_category: deleteError instanceof Error ? deleteError.name : 'unknown_error',
        },
        {
          collectionType: collectionToDelete.resource.read_only ? 'system' : 'custom',
          providerType: collectionToDelete.benchmarks?.[0]?.provider_id,
        },
      );
      notification.error('Unable to delete collection', message);
      setCollectionToDelete(null);
    }
  }, [trackEvalHubEvent, collectionToDelete, deleteCollection, notification]);

  const handleDeleteClose = React.useCallback(() => {
    resetDeleteMutation();
    setCollectionToDelete(null);
  }, [resetDeleteMutation]);

  const getContextualActions = React.useCallback(
    (collection: Collection): BenchmarkSuiteCardAction[] => [
      ...(onEditCollection
        ? [
            {
              id: 'edit',
              label: 'Edit',
              isDisabled: (collection.status?.run_count ?? 0) > 0,
              onSelect: onEditCollection,
            },
          ]
        : []),
      {
        id: 'duplicate',
        label: 'Duplicate',
        onSelect: onDuplicateCollection,
      },
      {
        id: 'delete',
        label: 'Delete',
        isDanger: true,
        onSelect: handleDeleteSelect,
      },
    ],
    [handleDeleteSelect, onDuplicateCollection, onEditCollection],
  );

  return (
    <>
      {showFilters && !isCollectionListEmpty && (
        <Toolbar
          className="evalhub-benchmark-suite-gallery__toolbar"
          clearAllFilters={clearFilters}
          data-testid="benchmark-suites-filter-toolbar"
        >
          <ToolbarContent data-testid="benchmark-suites-filter-content">
            <ToolbarToggleGroup breakpoint="md" toggleIcon={<FilterIcon />}>
              <ToolbarGroup
                variant="filter-group"
                rowWrap={{ default: 'wrap' }}
                data-testid="benchmark-suites-filter-group"
              >
                <ToolbarFilter
                  labels={[]}
                  deleteLabel={() => {
                    setNameFilter('');
                    resetSearchInputTracking();
                  }}
                  categoryName="Search"
                >
                  <SearchInput
                    className="evalhub-benchmark-suite-gallery__search-input"
                    aria-label="Search collections"
                    placeholder="Search collections"
                    value={nameFilter}
                    isDisabled={areFiltersDisabled}
                    onChange={(_event, value) => setNameFilter(value)}
                    inputProps={searchInputTrackingProps.inputProps}
                    onClear={() => {
                      setNameFilter('');
                      resetSearchInputTracking();
                    }}
                    data-testid="benchmark-suites-name-filter"
                  />
                </ToolbarFilter>
                {domainOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Category"
                    emptyLabel="All categories"
                    options={domainOptions}
                    selected={domainFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter('category', domainFilter, value, setDomainFilter)
                    }
                    onClearAll={() => {
                      setDomainFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-category"
                    testId="benchmark-suites-category-filter"
                  />
                )}
                {benchmarkOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Benchmarks"
                    emptyLabel="All benchmarks"
                    options={benchmarkOptions}
                    selected={benchmarkFilter}
                    showSelectedLabels={false}
                    formatLabel={formatBenchmarkLabel}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter(
                        'benchmark',
                        benchmarkFilter,
                        value,
                        setBenchmarkFilter,
                      )
                    }
                    onClearAll={() => {
                      setBenchmarkFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-benchmarks"
                    testId="benchmark-suites-benchmarks-filter"
                  />
                )}
                {metricOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Metrics"
                    emptyLabel="All metrics"
                    options={metricOptions}
                    selected={metricFilter}
                    showSelectedLabels={false}
                    formatLabel={getMetricDisplayName}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter('metric', metricFilter, value, setMetricFilter)
                    }
                    onClearAll={() => {
                      setMetricFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-metrics"
                    testId="benchmark-suites-metrics-filter"
                  />
                )}
                {showMoreFilters && showEvaluatesFilter && evaluatesOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Evaluates"
                    emptyLabel="All evaluates"
                    options={evaluatesOptions}
                    selected={evaluatesFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter(
                        'evaluates',
                        evaluatesFilter,
                        value,
                        setEvaluatesFilter,
                      )
                    }
                    onClearAll={() => {
                      setEvaluatesFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-evaluates"
                    testId="benchmark-suites-evaluates-filter"
                  />
                )}
                {showMoreFilters && modalityOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Modalities"
                    emptyLabel="All modalities"
                    options={modalityOptions}
                    selected={modalityFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter(
                        'modality',
                        modalityFilter,
                        value,
                        setModalityFilter,
                      )
                    }
                    onClearAll={() => {
                      setModalityFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-modality"
                    testId="benchmark-suites-modality-filter"
                  />
                )}
                {showMoreFilters && taskOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Tasks"
                    emptyLabel="All tasks"
                    options={taskOptions}
                    selected={taskFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter('task', taskFilter, value, setTaskFilter)
                    }
                    onClearAll={() => {
                      setTaskFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-task"
                    testId="benchmark-suites-task-filter"
                  />
                )}
                {showMoreFilters && industryOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Industry"
                    emptyLabel="All industries"
                    options={industryOptions}
                    selected={industryFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter(
                        'industry',
                        industryFilter,
                        value,
                        setIndustryFilter,
                      )
                    }
                    onClearAll={() => {
                      setIndustryFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-industry"
                    testId="benchmark-suites-industry-filter"
                  />
                )}
                {showMoreFilters && tagOptions.length > 0 && (
                  <SearchableMultiSelectFilter
                    categoryName="Tags"
                    emptyLabel="All tags"
                    options={tagOptions}
                    selected={tagFilter}
                    showSelectedLabels={false}
                    formatLabel={formatCategory}
                    onToggleOption={(value) =>
                      handleToggleCollectionFilter('tag', tagFilter, value, setTagFilter)
                    }
                    onClearAll={() => {
                      setTagFilter([]);
                    }}
                    isDisabled={areFiltersDisabled}
                    testIdPrefix="benchmark-suites-tags"
                    testId="benchmark-suites-tags-filter"
                  />
                )}
                {hasMoreFilterOptions && (
                  <ToolbarItem>
                    <Button
                      variant="link"
                      icon={<FilterIcon aria-hidden="true" />}
                      onClick={() => setShowMoreFilters((previous) => !previous)}
                      data-testid="benchmark-suites-more-filters-toggle"
                    >
                      {showMoreFilters ? 'Hide more filters' : 'Show more filters'}
                    </Button>
                  </ToolbarItem>
                )}
              </ToolbarGroup>
            </ToolbarToggleGroup>
            {showSort && (
              <ToolbarItem>
                <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
                  <FlexItem>
                    <Content component="p" className="pf-v6-u-mb-0">
                      Sort by
                    </Content>
                  </FlexItem>
                  <FlexItem>
                    <Select
                      isOpen={isSortOpen}
                      selected={sortOption}
                      onSelect={(_event, value) => {
                        if (isCollectionSortOption(value)) {
                          setSortOption(value);
                        }
                        setIsSortOpen(false);
                      }}
                      onOpenChange={setIsSortOpen}
                      toggle={(toggleRef) => (
                        <MenuToggle
                          ref={toggleRef}
                          onClick={() => setIsSortOpen((previous) => !previous)}
                          isExpanded={isSortOpen}
                          data-testid="benchmark-suites-sort-toggle"
                        >
                          {collectionSortLabels[sortOption]}
                        </MenuToggle>
                      )}
                      data-testid="benchmark-suites-sort-select"
                    >
                      <SelectList>
                        {Object.values(CollectionSortOption).map((option) => (
                          <SelectOption
                            key={option}
                            value={option}
                            isSelected={sortOption === option}
                            data-testid={`benchmark-suites-sort-option-${option}`}
                          >
                            {collectionSortLabels[option]}
                          </SelectOption>
                        ))}
                      </SelectList>
                    </Select>
                  </FlexItem>
                </Flex>
              </ToolbarItem>
            )}
            {showPagination && showPaginationControls && (
              <ToolbarItem align={{ default: 'alignEnd' }} variant="pagination">
                <Pagination
                  itemCount={filteredCollectionCount}
                  perPage={pageSize}
                  page={currentPage}
                  onSetPage={(_event, newPage) => setPage(newPage)}
                  onPerPageSelect={(_event, newPageSize) => {
                    setPageSize(newPageSize);
                    setPage(1);
                  }}
                  isCompact
                  perPageOptions={PAGE_SIZE_OPTIONS.map((size) => ({
                    title: String(size),
                    value: size,
                  }))}
                  variant="top"
                  widgetId="benchmark-suites-pagination-top"
                  data-testid="benchmark-suites-pagination-top"
                  menuAppendTo="inline"
                />
              </ToolbarItem>
            )}
          </ToolbarContent>
          {hasActiveFilters && (
            <ToolbarContent className="pf-v6-u-pt-0" data-testid="benchmark-suites-active-filters">
              <ToolbarGroup variant="filter-group">
                <SelectedFilterGroup
                  categoryName="Search"
                  selected={nameFilter ? [nameFilter] : []}
                  onRemove={() => {
                    setNameFilter('');
                    resetSearchInputTracking();
                  }}
                  onClearAll={() => {
                    setNameFilter('');
                    resetSearchInputTracking();
                  }}
                  testId="benchmark-suites-active-search"
                />
                <SelectedFilterGroup
                  categoryName="Category"
                  selected={domainFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter('category', domainFilter, value, setDomainFilter)
                  }
                  onClearAll={() => {
                    setDomainFilter([]);
                  }}
                  testId="benchmark-suites-active-category"
                />
                <SelectedFilterGroup
                  categoryName="Benchmarks"
                  selected={benchmarkFilter}
                  formatLabel={formatBenchmarkLabel}
                  onRemove={(value) =>
                    handleToggleCollectionFilter(
                      'benchmark',
                      benchmarkFilter,
                      value,
                      setBenchmarkFilter,
                    )
                  }
                  onClearAll={() => {
                    setBenchmarkFilter([]);
                  }}
                  testId="benchmark-suites-active-benchmarks"
                />
                <SelectedFilterGroup
                  categoryName="Metrics"
                  selected={metricFilter}
                  formatLabel={getMetricDisplayName}
                  onRemove={(value) =>
                    handleToggleCollectionFilter('metric', metricFilter, value, setMetricFilter)
                  }
                  onClearAll={() => {
                    setMetricFilter([]);
                  }}
                  testId="benchmark-suites-active-metrics"
                />
                <SelectedFilterGroup
                  categoryName="Evaluates"
                  selected={evaluatesFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter(
                      'evaluates',
                      evaluatesFilter,
                      value,
                      setEvaluatesFilter,
                    )
                  }
                  onClearAll={() => {
                    setEvaluatesFilter([]);
                  }}
                  testId="benchmark-suites-active-evaluates"
                />
                <SelectedFilterGroup
                  categoryName="Modalities"
                  selected={modalityFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter(
                      'modality',
                      modalityFilter,
                      value,
                      setModalityFilter,
                    )
                  }
                  onClearAll={() => {
                    setModalityFilter([]);
                  }}
                  testId="benchmark-suites-active-modalities"
                />
                <SelectedFilterGroup
                  categoryName="Tasks"
                  selected={taskFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter('task', taskFilter, value, setTaskFilter)
                  }
                  onClearAll={() => {
                    setTaskFilter([]);
                  }}
                  testId="benchmark-suites-active-tasks"
                />
                <SelectedFilterGroup
                  categoryName="Industry"
                  selected={industryFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter(
                      'industry',
                      industryFilter,
                      value,
                      setIndustryFilter,
                    )
                  }
                  onClearAll={() => {
                    setIndustryFilter([]);
                  }}
                  testId="benchmark-suites-active-industry"
                />
                <SelectedFilterGroup
                  categoryName="Tags"
                  selected={tagFilter}
                  formatLabel={formatCategory}
                  onRemove={(value) =>
                    handleToggleCollectionFilter('tag', tagFilter, value, setTagFilter)
                  }
                  onClearAll={() => {
                    setTagFilter([]);
                  }}
                  testId="benchmark-suites-active-tags"
                />
                <ToolbarItem>
                  <Button
                    variant="link"
                    isInline
                    onClick={clearFilters}
                    data-testid="benchmark-suites-clear-filters"
                  >
                    Clear all filters
                  </Button>
                </ToolbarItem>
              </ToolbarGroup>
            </ToolbarContent>
          )}
        </Toolbar>
      )}
      {!shouldShowLoadError && !isLoading && isListTruncated && (
        <Alert
          variant="warning"
          isInline
          title="Collection list is incomplete"
          className="pf-v6-u-mb-md"
          data-testid="benchmark-suites-truncated-alert"
        >
          Showing {collections.length}
          {data.total_count != null ? ` of ${data.total_count}` : ''} collections. Search, filters,
          and sorting only cover the loaded collections.
        </Alert>
      )}
      {shouldShowLoadError ? (
        <Bullseye
          className="evalhub-benchmark-suite-gallery__error-state"
          data-testid="benchmark-suites-load-error"
        >
          <EmptyState
            headingLevel="h2"
            icon={ExclamationCircleIcon}
            status="danger"
            titleText="Unable to load collections"
            variant={EmptyStateVariant.lg}
          >
            <EmptyStateBody>
              We could not load the collections right now. Please try again later.
            </EmptyStateBody>
            <EmptyStateFooter>
              <EmptyStateActions>
                <Button variant="primary" onClick={() => void refetch()}>
                  Try again
                </Button>
              </EmptyStateActions>
            </EmptyStateFooter>
          </EmptyState>
        </Bullseye>
      ) : isLoading ? (
        <div className="evalhub-benchmark-suite-gallery__container">
          <Gallery
            hasGutter
            className="evalhub-benchmark-suite-gallery"
            data-testid="benchmark-suites-gallery"
          >
            {Array.from({ length: loadingCardCount }, (_, index) => (
              <GalleryItem key={`loading-card-${index}`}>
                <BenchmarkSuiteCardSkeleton />
              </GalleryItem>
            ))}
          </Gallery>
        </div>
      ) : // While a changed filter or sort is refetching, placeholderData keeps the previous
      // results rendered with the localized refreshing spinner. Only treat a filter as matching
      // nothing once the fetch has settled, so a stale page cannot flash the empty state.
      (showFilters || showPagination) && filteredCollections.length === 0 && !isFetching ? (
        <Bullseye data-testid="benchmark-suites-empty-state">
          {!hasActiveFilters && emptyState ? (
            emptyState
          ) : (
            <EmptyState variant={EmptyStateVariant.sm} icon={SearchIcon}>
              <Title headingLevel="h2" size="lg">
                No collections found
              </Title>
              <EmptyStateBody>
                {hasActiveFilters
                  ? 'No collections match the current filters.'
                  : 'No collections are available.'}
              </EmptyStateBody>
            </EmptyState>
          )}
        </Bullseye>
      ) : (
        <div className="evalhub-benchmark-suite-gallery__container">
          <Gallery
            hasGutter
            className="evalhub-benchmark-suite-gallery"
            data-testid="benchmark-suites-gallery"
          >
            {visibleCollections.map((collection) => {
              const curatedConfig = !collection.resource.tenant
                ? getCuratedCollectionConfig(collection)
                : undefined;
              const prerequisite = curatedConfig?.prerequisites.map((part) => part.short).join(' ');
              const hasBlockingPrerequisite = Boolean(curatedConfig?.requiresConfiguration);

              return (
                <GalleryItem key={collection.resource.id}>
                  <BenchmarkSuiteCard
                    collection={collection}
                    benchmarkNameMap={benchmarkNameMap}
                    prerequisite={prerequisite}
                    showRunCount={scope === 'tenant'}
                    primaryAction={{
                      label: hasBlockingPrerequisite ? 'Customize' : primaryActionLabel,
                      href: hasBlockingPrerequisite
                        ? dropdownActionRoute?.(collection)
                        : primaryActionRoute?.(collection),
                      state: hasBlockingPrerequisite ? dropdownActionState : primaryActionState,
                      variant: hasBlockingPrerequisite ? 'secondary' : primaryActionVariant,
                      tracksRunSelection: !hasBlockingPrerequisite,
                      onClick: () =>
                        hasBlockingPrerequisite
                          ? onDropdownAction?.(collection)
                          : onPrimaryAction(collection),
                    }}
                    dropdownAction={
                      !hasBlockingPrerequisite && dropdownActionLabel
                        ? {
                            label: dropdownActionLabel,
                            href: dropdownActionRoute?.(collection),
                            state: dropdownActionState,
                            onClick: () => onDropdownAction?.(collection),
                          }
                        : undefined
                    }
                    contextualActions={
                      showContextualActions ? getContextualActions(collection) : undefined
                    }
                    trackingSurface={trackingSurface}
                    onSelect={onSelectCollection}
                    reservePopularHeader={hasPopularCollections}
                  />
                </GalleryItem>
              );
            })}
          </Gallery>
          {isRefreshing && (
            <Bullseye
              className="evalhub-benchmark-suite-gallery__refresh-loading"
              data-testid="benchmark-suites-refresh-loading"
            >
              <Spinner aria-label="Refreshing collections" />
            </Bullseye>
          )}
        </div>
      )}
      {collectionToDelete && (
        <DeleteConfirmationModal
          title="Delete collection?"
          body={
            <>
              The <strong>{collectionToDelete.name}</strong> collection will be permanently deleted.
            </>
          }
          onClose={handleDeleteClose}
          onConfirm={handleDeleteConfirm}
          isSubmitting={isDeleting}
          ariaLabel="Delete collection?"
          dataTestId="benchmark-suite-delete-modal"
          confirmTestId="benchmark-suite-delete-confirm"
          cancelTestId="benchmark-suite-delete-cancel"
        />
      )}
    </>
  );
};

export default BenchmarkSuitesGallery;
