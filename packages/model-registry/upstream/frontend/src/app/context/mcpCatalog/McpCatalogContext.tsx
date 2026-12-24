import * as React from 'react';
import { useQueryParamNamespaces } from 'mod-arch-core';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import {
  createCatalogContext,
  CatalogCommonData,
  CatalogProviderState,
} from '~/app/context/catalogContext/createCatalogContext';
import useModelCatalogAPIState from '~/app/hooks/modelCatalog/useModelCatalogAPIState';
import { useCatalogSources } from '~/app/hooks/modelCatalog/useCatalogSources';
import { useCatalogLabels } from '~/app/hooks/modelCatalog/useCatalogLabels';
import { useMcpServerFilterOptionListWithAPI } from '~/app/hooks/mcpServerCatalog/useMcpServerFilterOptionList';
import useEmptyCategoryTracking from '~/app/hooks/useEmptyCategoryTracking';
import type {
  McpCatalogExtension,
  McpCatalogPaginationState,
} from '~/app/pages/mcpCatalog/types/mcpCatalogContext';
import type {
  McpCatalogFiltersState,
  McpCatalogFilterOptionsList,
} from '~/app/pages/mcpCatalog/types/mcpCatalogFilterOptions';
import { MCP_FILTER_KEYS } from '~/app/pages/mcpCatalog/const';
import { useMcpUrlSync } from '~/app/pages/mcpCatalog/hooks/useMcpUrlSync';

function mcpFiltersEqual(a: McpCatalogFiltersState, b: McpCatalogFiltersState): boolean {
  for (const key of MCP_FILTER_KEYS) {
    const left = [...(a[key] ?? [])].toSorted().join(',');
    const right = [...(b[key] ?? [])].toSorted().join(',');
    if (left !== right) {
      return false;
    }
  }
  return true;
}

export type {
  McpCatalogContextType,
  McpCatalogExtension,
  McpCatalogPaginationState,
} from '~/app/pages/mcpCatalog/types/mcpCatalogContext';
export type { McpCatalogFiltersState } from '~/app/pages/mcpCatalog/types/mcpCatalogFilterOptions';

const MODEL_CATALOG_PATH = `${URL_PREFIX}/api/${BFF_API_VERSION}/model_catalog`;
const MCP_CATALOG_PATH = `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_catalog`;

const defaultPagination: McpCatalogPaginationState = {
  page: 1,
  pageSize: 10,
  totalItems: 0,
};

function useMcpCatalogSetup(providerState: CatalogProviderState) {
  const queryParams = useQueryParamNamespaces();
  const [apiStateModelCatalog] = useModelCatalogAPIState(MODEL_CATALOG_PATH, queryParams);
  const [apiStateMcpCatalog] = useModelCatalogAPIState(MCP_CATALOG_PATH, queryParams);

  const mcpListParams = React.useMemo(() => ({ assetType: 'mcp_servers' as const }), []);
  const [catalogSources, catalogSourcesLoaded, catalogSourcesLoadError] = useCatalogSources(
    apiStateModelCatalog,
    mcpListParams,
  );
  const [catalogLabels, catalogLabelsLoaded, catalogLabelsLoadError] = useCatalogLabels(
    apiStateModelCatalog,
    mcpListParams,
  );
  const [filterOptions, filterOptionsLoaded, filterOptionsLoadError] =
    useMcpServerFilterOptionListWithAPI(apiStateMcpCatalog);

  const { initialState, urlState, urlKey, syncToUrl } = useMcpUrlSync();

  const [filters, setFilters] = React.useState<McpCatalogFiltersState>(initialState.filters);
  const [searchQuery, setSearchQuery] = React.useState(initialState.searchQuery);
  const [namedQuery, setNamedQuery] = React.useState<string | null>(null);
  const [pagination, setPaginationState] =
    React.useState<McpCatalogPaginationState>(defaultPagination);

  const { setSelectedSourceLabel } = providerState;
  const { emptyCategoryLabels, categoriesResolved, reportCategoryEmpty, setCategoryCount } =
    useEmptyCategoryTracking();

  const prevUrlKeyRef = React.useRef(urlKey);

  React.useEffect(() => {
    setSelectedSourceLabel(initialState.selectedSourceLabel);
  }, [setSelectedSourceLabel, initialState.selectedSourceLabel]);

  React.useEffect(() => {
    const urlChanged = urlKey !== prevUrlKeyRef.current;
    prevUrlKeyRef.current = urlKey;

    const stateMatchesUrl =
      searchQuery === urlState.searchQuery &&
      providerState.selectedSourceLabel === urlState.selectedSourceLabel &&
      mcpFiltersEqual(filters, urlState.filters);

    if (urlChanged && !stateMatchesUrl) {
      setSearchQuery(urlState.searchQuery);
      setFilters(urlState.filters);
      setSelectedSourceLabel(urlState.selectedSourceLabel);
      return;
    }

    syncToUrl({
      searchQuery,
      filters,
      selectedSourceLabel: providerState.selectedSourceLabel,
    });
  }, [
    urlKey,
    urlState,
    searchQuery,
    filters,
    providerState.selectedSourceLabel,
    setSelectedSourceLabel,
    syncToUrl,
  ]);

  const setPage = React.useCallback((page: number) => {
    setPaginationState((prev) => ({ ...prev, page }));
  }, []);

  const setPageSize = React.useCallback((pageSize: number) => {
    setPaginationState((prev) => ({ ...prev, pageSize, page: 1 }));
  }, []);

  const setTotalItems = React.useCallback((totalItems: number) => {
    setPaginationState((prev) => ({ ...prev, totalItems }));
  }, []);

  const clearAllFilters = React.useCallback(() => {
    setSearchQuery('');
    setFilters({});
    setNamedQuery(null);
  }, []);

  const catalogData = React.useMemo<CatalogCommonData<McpCatalogFilterOptionsList>>(
    () => ({
      catalogSources,
      catalogSourcesLoaded,
      catalogSourcesLoadError,
      catalogLabels,
      catalogLabelsLoaded,
      catalogLabelsLoadError,
      filterOptions,
      filterOptionsLoaded,
      filterOptionsLoadError,
    }),
    [
      catalogSources,
      catalogSourcesLoaded,
      catalogSourcesLoadError,
      catalogLabels,
      catalogLabelsLoaded,
      catalogLabelsLoadError,
      filterOptions,
      filterOptionsLoaded,
      filterOptionsLoadError,
    ],
  );

  const extension = React.useMemo(
    () => ({
      filters,
      setFilters,
      searchQuery,
      setSearchQuery,
      namedQuery,
      setNamedQuery,
      pagination,
      setPage,
      setPageSize,
      setTotalItems,
      clearAllFilters,
      mcpApiState: apiStateMcpCatalog,
      emptyCategoryLabels,
      categoriesResolved,
      reportCategoryEmpty,
      setCategoryCount,
    }),
    [
      apiStateMcpCatalog,
      filters,
      searchQuery,
      namedQuery,
      pagination,
      setPage,
      setPageSize,
      setTotalItems,
      clearAllFilters,
      emptyCategoryLabels,
      categoriesResolved,
      reportCategoryEmpty,
      setCategoryCount,
    ],
  );

  return { catalogData, extension };
}

const {
  Context: McpCatalogContext,
  Provider: McpCatalogContextProvider,
  useContext: useMcpCatalogContext,
} = createCatalogContext<McpCatalogFilterOptionsList, McpCatalogExtension>({
  displayName: 'McpCatalogContextProvider',
  useSetup: useMcpCatalogSetup,
});

export { McpCatalogContext, McpCatalogContextProvider, useMcpCatalogContext };
