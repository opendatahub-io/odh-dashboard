import * as React from 'react';
import {
  BreadcrumbItem,
  Bullseye,
  Button,
  Drawer,
  DrawerContent,
  DrawerContentBody,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Gallery,
  MenuToggle,
  Pagination,
  PageSection,
  SearchInput,
  Select,
  SelectList,
  SelectOption,
  Spinner,
  Stack,
  StackItem,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarFilter,
  ToolbarGroup,
  ToolbarItem,
  ToolbarToggleGroup,
} from '@patternfly/react-core';
import { FilterIcon, SortAmountDownIcon } from '@patternfly/react-icons';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import EvalHubFormProjectChangeHandler from '~/app/components/EvalHubFormProjectChangeHandler';
import ContextBreadcrumb from '~/app/components/ContextBreadcrumb';
import { useProjectDisplayName } from '~/app/hooks/useProjectDisplayName';
import { useProviders } from '~/app/hooks/useProviders';
import useSearchInputTracking from '~/app/hooks/useSearchInputTracking';
import { FlatBenchmark } from '~/app/types';
import { evaluationStartRoute, evaluationsBaseRoute, projectHomeRoute } from '~/app/routes';
import {
  EVAL_HUB_EVENTS,
  type BenchmarkCatalogFilterType,
} from '~/app/tracking/evalhubTrackingConstants';
import { useEvalHubTracking } from '~/app/tracking/useEvalHubTracking';
import BenchmarkDrawerPanel from '~/app/components/BenchmarkDrawerPanel';
import BenchmarkCard from '~/app/components/BenchmarkCard';
import { formatCategory, getMetricDisplayName } from '~/app/components/benchmarkUtils';
import SearchableMultiSelectFilter from '~/app/components/SearchableMultiSelectFilter';
import {
  filterBenchmarks,
  getAvailableCategories,
  getAvailableFrameworks,
  getAvailableMetrics,
  hasActiveBenchmarkFilters,
  isBenchmarkSortOption,
  sortBenchmarks,
} from '~/app/utilities/benchmarkListFilters';
import {
  BenchmarkFilterOptions,
  BenchmarkFilterDataType,
  BenchmarkSortOption,
  benchmarkSortLabels,
  initialBenchmarkFilterData,
} from './const';

const PAGE_SIZES = [12, 24, 36];

const SingleBenchmarkWizardPage: React.FC = () => {
  const { trackEvalHubEvent } = useEvalHubTracking();
  const { namespace } = useParams<{ namespace: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const projectDisplayName = useProjectDisplayName(namespace);
  const { providers, loaded, loadError } = useProviders(namespace ?? '');
  const navigationState =
    typeof location.state === 'object' && location.state !== null ? location.state : undefined;
  const navigationSource = navigationState?.source;
  const selectedBenchmarkKey =
    typeof navigationState?.selectedBenchmarkKey === 'string'
      ? navigationState.selectedBenchmarkKey
      : undefined;

  const handleRunBenchmark = React.useCallback(
    (b: FlatBenchmark) => {
      trackEvalHubEvent(
        EVAL_HUB_EVENTS.BENCHMARK_RUN_SELECTED,
        {
          runType: 'single',
          benchmarkTypes: JSON.stringify([b.id]),
          countOfBenchmarks: 1,
        },
        {
          collectionType: 'system',
          providerType: b.providerId,
        },
      );
      const params = new URLSearchParams({
        type: 'benchmark',
        providerId: b.providerId,
        benchmarkId: b.id,
      });
      navigate(`${evaluationStartRoute(namespace)}?${params.toString()}`, {
        state: {
          benchmark: b,
          source: navigationSource,
          selectedBenchmarkKey: `${b.providerId}:${b.id}`,
        },
      });
    },
    [trackEvalHubEvent, navigate, namespace, navigationSource],
  );

  const allBenchmarks = React.useMemo<FlatBenchmark[]>(
    () =>
      providers.flatMap((provider) =>
        (provider.benchmarks ?? []).map((b) => ({
          ...b,
          providerId: provider.resource.id,
          providerName: provider.title ?? provider.name,
          framework: provider.title ?? provider.name,
          providerAgent: provider.agent,
        })),
      ),
    [providers],
  );

  const [filterData, setFilterData] = React.useState<BenchmarkFilterDataType>(
    initialBenchmarkFilterData,
  );

  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(PAGE_SIZES[1]);

  const [selectedBenchmark, setSelectedBenchmark] = React.useState<FlatBenchmark | undefined>(
    undefined,
  );

  const [sortOption, setSortOption] = React.useState(BenchmarkSortOption.DEFAULT);
  const [isSortOpen, setIsSortOpen] = React.useState(false);

  const availableCategories = React.useMemo(
    () => getAvailableCategories(allBenchmarks),
    [allBenchmarks],
  );

  const availableMetrics = React.useMemo(() => getAvailableMetrics(allBenchmarks), [allBenchmarks]);

  const availableFrameworks = React.useMemo(
    () => getAvailableFrameworks(allBenchmarks),
    [allBenchmarks],
  );

  const trackBenchmarkCatalogFilter = React.useCallback(
    (filterType: BenchmarkCatalogFilterType, selectedValues: string[]) => {
      const normalizedSelectedValues = [
        ...new Set(selectedValues.map((value) => value.trim()).filter(Boolean)),
      ].toSorted((first, second) =>
        first.localeCompare(second, undefined, { sensitivity: 'base' }),
      );

      if (normalizedSelectedValues.length === 0) {
        return;
      }

      trackEvalHubEvent(EVAL_HUB_EVENTS.BENCHMARK_CATALOG_FILTER_APPLIED, {
        filterType,
        value: normalizedSelectedValues.join(', '),
      });
    },
    [trackEvalHubEvent],
  );

  const handleSearchCommit = React.useCallback(
    (trimmedLength: number) => {
      trackBenchmarkCatalogFilter('search', [String(trimmedLength)]);
    },
    [trackBenchmarkCatalogFilter],
  );
  const searchInputTrackingProps = useSearchInputTracking(
    handleSearchCommit,
    filterData[BenchmarkFilterOptions.name],
  );

  const onClearFilters = React.useCallback(() => {
    setFilterData(initialBenchmarkFilterData);
    searchInputTrackingProps.reset();
  }, [searchInputTrackingProps]);

  const filteredBenchmarks = React.useMemo<FlatBenchmark[]>(
    () => filterBenchmarks(allBenchmarks, filterData),
    [allBenchmarks, filterData],
  );

  const sortedBenchmarks = React.useMemo<FlatBenchmark[]>(
    () => sortBenchmarks(filteredBenchmarks, sortOption),
    [filteredBenchmarks, sortOption],
  );

  React.useEffect(() => {
    setPage(1);
  }, [filterData, sortOption, namespace]);

  const paginatedBenchmarks = React.useMemo<FlatBenchmark[]>(() => {
    const start = (page - 1) * perPage;
    return sortedBenchmarks.slice(start, start + perPage);
  }, [sortedBenchmarks, page, perPage]);

  const handleSelectBenchmark = (benchmark: FlatBenchmark) => {
    const isClosingSelectedBenchmark =
      selectedBenchmark?.id === benchmark.id &&
      selectedBenchmark.providerId === benchmark.providerId;

    if (!isClosingSelectedBenchmark) {
      trackEvalHubEvent(EVAL_HUB_EVENTS.BENCHMARK_DETAILS_VIEWED, {
        source: 'catalogGrid',
      });
    }

    setSelectedBenchmark(isClosingSelectedBenchmark ? undefined : benchmark);
  };
  const hasActiveFilters = hasActiveBenchmarkFilters(filterData);

  return (
    <Drawer isExpanded={!!selectedBenchmark}>
      <EvalHubFormProjectChangeHandler />
      <DrawerContent
        panelContent={
          <BenchmarkDrawerPanel
            benchmark={selectedBenchmark}
            onClose={() => setSelectedBenchmark(undefined)}
            onRunBenchmark={handleRunBenchmark}
          />
        }
      >
        <DrawerContentBody>
          <ApplicationsPage
            title="Select benchmark"
            description="Select a benchmark to evaluate a model."
            breadcrumb={
              <ContextBreadcrumb
                pageName="Evaluations"
                projectDisplayName={projectDisplayName}
                homePath={evaluationsBaseRoute(namespace)}
                projectHomePath={projectHomeRoute(namespace)}
              >
                <BreadcrumbItem isActive data-testid="single-benchmark-breadcrumb">
                  Benchmarks
                </BreadcrumbItem>
              </ContextBreadcrumb>
            }
            loaded={loaded}
            loadError={loadError}
            empty={false}
          >
            <PageSection hasBodyWrapper={false} isFilled>
              {!loaded ? (
                <Bullseye>
                  <Spinner />
                </Bullseye>
              ) : (
                <Stack hasGutter>
                  <StackItem>
                    <Toolbar clearAllFilters={onClearFilters}>
                      <ToolbarContent>
                        <ToolbarItem>
                          <Select
                            isOpen={isSortOpen}
                            selected={sortOption}
                            onSelect={(_event, value) => {
                              if (isBenchmarkSortOption(value)) {
                                setSortOption(value);
                              }
                              setIsSortOpen(false);
                            }}
                            onOpenChange={setIsSortOpen}
                            toggle={(toggleRef) => (
                              <MenuToggle
                                ref={toggleRef}
                                onClick={() => setIsSortOpen((prev) => !prev)}
                                isExpanded={isSortOpen}
                                icon={<SortAmountDownIcon />}
                                data-testid="benchmarks-sort-toggle"
                              >
                                {benchmarkSortLabels[sortOption]}
                              </MenuToggle>
                            )}
                            data-testid="benchmarks-sort-select"
                          >
                            <SelectList>
                              {Object.values(BenchmarkSortOption).map((opt) => (
                                <SelectOption
                                  key={opt}
                                  value={opt}
                                  isSelected={sortOption === opt}
                                  data-testid={`benchmarks-sort-option-${opt}`}
                                >
                                  {benchmarkSortLabels[opt]}
                                </SelectOption>
                              ))}
                            </SelectList>
                          </Select>
                        </ToolbarItem>
                        <ToolbarToggleGroup breakpoint="md" toggleIcon={<FilterIcon />}>
                          <ToolbarGroup
                            variant="filter-group"
                            data-testid="benchmarks-filter-toolbar"
                          >
                            <ToolbarFilter
                              labels={
                                filterData[BenchmarkFilterOptions.name]
                                  ? [filterData[BenchmarkFilterOptions.name]]
                                  : []
                              }
                              deleteLabel={() => {
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.name]: '',
                                }));
                                searchInputTrackingProps.reset();
                              }}
                              categoryName="Name or ID"
                            >
                              <SearchInput
                                aria-label="Filter by name or ID"
                                placeholder="Filter by name or ID"
                                value={filterData[BenchmarkFilterOptions.name]}
                                onChange={(_event, value) => {
                                  setFilterData((prev) => ({
                                    ...prev,
                                    [BenchmarkFilterOptions.name]: value,
                                  }));
                                }}
                                inputProps={searchInputTrackingProps.inputProps}
                                onClear={() => {
                                  setFilterData((prev) => ({
                                    ...prev,
                                    [BenchmarkFilterOptions.name]: '',
                                  }));
                                  searchInputTrackingProps.reset();
                                }}
                                data-testid="benchmarks-name-filter"
                              />
                            </ToolbarFilter>
                            <SearchableMultiSelectFilter
                              categoryName="Category"
                              options={availableCategories}
                              selected={filterData[BenchmarkFilterOptions.category]}
                              formatLabel={formatCategory}
                              onToggleOption={(value) => {
                                const selectedValues = filterData[BenchmarkFilterOptions.category];
                                const nextSelectedValues = selectedValues.includes(value)
                                  ? selectedValues.filter((item) => item !== value)
                                  : [...selectedValues, value];
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.category]: nextSelectedValues,
                                }));
                                trackBenchmarkCatalogFilter('category', nextSelectedValues);
                              }}
                              onClearAll={() => {
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.category]: [],
                                }));
                              }}
                              testIdPrefix="benchmarks-category"
                            />
                            <SearchableMultiSelectFilter
                              categoryName="Framework"
                              options={availableFrameworks}
                              selected={filterData[BenchmarkFilterOptions.framework]}
                              formatLabel={(value) => value}
                              onToggleOption={(value) => {
                                const selectedValues = filterData[BenchmarkFilterOptions.framework];
                                const nextSelectedValues = selectedValues.includes(value)
                                  ? selectedValues.filter((item) => item !== value)
                                  : [...selectedValues, value];
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.framework]: nextSelectedValues,
                                }));
                                trackBenchmarkCatalogFilter('framework', nextSelectedValues);
                              }}
                              onClearAll={() => {
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.framework]: [],
                                }));
                              }}
                              testIdPrefix="benchmarks-framework"
                            />
                            <SearchableMultiSelectFilter
                              categoryName="Metrics"
                              options={availableMetrics}
                              selected={filterData[BenchmarkFilterOptions.metrics]}
                              formatLabel={getMetricDisplayName}
                              onToggleOption={(value) => {
                                const selectedValues = filterData[BenchmarkFilterOptions.metrics];
                                const nextSelectedValues = selectedValues.includes(value)
                                  ? selectedValues.filter((item) => item !== value)
                                  : [...selectedValues, value];
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.metrics]: nextSelectedValues,
                                }));
                                trackBenchmarkCatalogFilter('metric', nextSelectedValues);
                              }}
                              onClearAll={() => {
                                setFilterData((prev) => ({
                                  ...prev,
                                  [BenchmarkFilterOptions.metrics]: [],
                                }));
                              }}
                              testIdPrefix="benchmarks-metrics"
                            />
                          </ToolbarGroup>
                        </ToolbarToggleGroup>
                        <ToolbarItem
                          variant="pagination"
                          align={{ default: 'alignEnd' }}
                          className="pf-v6-u-pr-lg"
                        >
                          <Pagination
                            itemCount={sortedBenchmarks.length}
                            page={page}
                            perPage={perPage}
                            onSetPage={(_evt, p) => setPage(p)}
                            onPerPageSelect={(_evt, pp) => {
                              setPerPage(pp);
                              setPage(1);
                            }}
                            perPageOptions={PAGE_SIZES.map((size) => ({
                              title: String(size),
                              value: size,
                            }))}
                            variant="top"
                            widgetId="benchmarks-pagination"
                            menuAppendTo="inline"
                            titles={{ paginationAriaLabel: 'top pagination' }}
                          />
                        </ToolbarItem>
                      </ToolbarContent>
                    </Toolbar>
                  </StackItem>

                  <StackItem isFilled>
                    {paginatedBenchmarks.length === 0 ? (
                      <Bullseye>
                        <EmptyState
                          variant={EmptyStateVariant.sm}
                          data-testid="benchmarks-empty-state"
                        >
                          <Title headingLevel="h2" size="lg">
                            No benchmarks found
                          </Title>
                          <EmptyStateBody>
                            {hasActiveFilters
                              ? 'No benchmarks match the filter criteria. Try adjusting or clearing your filters.'
                              : 'No benchmarks are currently available.'}
                          </EmptyStateBody>
                          {hasActiveFilters && (
                            <Button
                              variant="link"
                              onClick={onClearFilters}
                              data-testid="benchmarks-clear-filters"
                            >
                              Clear all filters
                            </Button>
                          )}
                        </EmptyState>
                      </Bullseye>
                    ) : (
                      <Gallery
                        hasGutter
                        minWidths={{ default: '280px' }}
                        data-testid="benchmarks-gallery"
                      >
                        {paginatedBenchmarks.map((benchmark) => (
                          <BenchmarkCard
                            key={`${benchmark.providerId}-${benchmark.id}`}
                            benchmark={benchmark}
                            isSelected={
                              selectedBenchmark
                                ? selectedBenchmark.id === benchmark.id &&
                                  selectedBenchmark.providerId === benchmark.providerId
                                : selectedBenchmarkKey === `${benchmark.providerId}:${benchmark.id}`
                            }
                            onSelect={() => handleSelectBenchmark(benchmark)}
                            onRunBenchmark={() => handleRunBenchmark(benchmark)}
                          />
                        ))}
                      </Gallery>
                    )}
                  </StackItem>
                  {paginatedBenchmarks.length > 0 && (
                    <StackItem>
                      <Pagination
                        itemCount={sortedBenchmarks.length}
                        page={page}
                        perPage={perPage}
                        onSetPage={(_evt, p) => setPage(p)}
                        onPerPageSelect={(_evt, pp) => {
                          setPerPage(pp);
                          setPage(1);
                        }}
                        perPageOptions={PAGE_SIZES.map((size) => ({
                          title: String(size),
                          value: size,
                        }))}
                        variant="bottom"
                        widgetId="benchmarks-pagination-bottom"
                        menuAppendTo="inline"
                        titles={{ paginationAriaLabel: 'bottom pagination' }}
                      />
                    </StackItem>
                  )}
                </Stack>
              )}
            </PageSection>
          </ApplicationsPage>
        </DrawerContentBody>
      </DrawerContent>
    </Drawer>
  );
};

export default SingleBenchmarkWizardPage;
