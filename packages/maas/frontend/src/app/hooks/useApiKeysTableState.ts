import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  APIKey,
  APIKeyStatus,
  APIKeyDisplayStatus,
  APIKeySearchRequest,
  ApiKeyFilterDataType,
  initialApiKeyFilterData,
  emptyApiKeyFilterData,
  APIKeyListResponse,
} from '~/app/types/api-key';
import type { SubscriptionDetail } from '~/app/types/api-key';
import { ApiKeySortField } from '~/app/pages/keys-and-subs/apiKeys/allKeys/columns';
import {
  applyInactiveFilter,
  isKeyInactive as isKeyInactiveUtil,
  subscriptionDetailsFromUserSubscriptions,
} from '~/app/utilities/apiKeys';
import {
  ApiKeysSearchAppliedProperties,
  ApiKeysStatusFilterAppliedProperties,
  MaaSEvents,
} from '~/app/types/event-tracking';
import { useKeysAndSubsContext } from '~/app/context/KeysAndSubsContext';
import { useFetchApiKeys } from './useFetchApiKeys';

type SortDirection = 'asc' | 'desc';

const DEFAULT_SORT_FIELD: ApiKeySortField = 'created_at';
const DEFAULT_SORT_DIRECTION: SortDirection = 'desc';
const DEFAULT_PER_PAGE = 50;

export type UseApiKeysTableStateReturn = {
  response: APIKeyListResponse;
  loaded: boolean;
  error: Error | undefined;
  refresh: () => void;
  filterData: ApiKeyFilterDataType;
  isKeyInactive: (key: APIKey) => boolean;
  /**
   * From BFF search enrichment — existence map for inactive status + row display.
   * Admin: K8s MaaSSubscriptions; non-admin: caller-scoped MaaS /subscriptions.
   */
  statusSubscriptionDetails: Record<string, SubscriptionDetail> | undefined;
  /**
   * Subscriptions the current viewer can open (My Subscriptions).
   * Gates whether the subscription cell is a link.
   */
  accessibleSubscriptionDetails: Record<string, SubscriptionDetail>;
  localUsername: string;
  setLocalUsername: React.Dispatch<React.SetStateAction<string>>;
  page: number;
  perPage: number;
  sortField: ApiKeySortField;
  sortDirection: SortDirection;
  isFetching: boolean;
  onUsernameChange: (value: string) => void;
  onStatusToggle: (status: APIKeyDisplayStatus) => void;
  onStatusClear: (status: APIKeyDisplayStatus) => void;
  onSubscriptionChange: (subscription: string) => void;
  onSort: (field: ApiKeySortField, direction: SortDirection) => void;
  onSetPage: (newPage: number) => void;
  onPerPageSelect: (newPerPage: number, newPage: number) => void;
  onClearFilters: () => void;
};

export const useApiKeysTableState = (): UseApiKeysTableStateReturn => {
  const [filterData, setFilterData] = React.useState<ApiKeyFilterDataType>(initialApiKeyFilterData);
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(DEFAULT_PER_PAGE);
  const [sortField, setSortField] = React.useState<ApiKeySortField>(DEFAULT_SORT_FIELD);
  const [sortDirection, setSortDirection] = React.useState<SortDirection>(DEFAULT_SORT_DIRECTION);
  const [localUsername, setLocalUsername] = React.useState('');
  const [isFetching, setIsFetching] = React.useState(false);
  const pendingUsernameSearch = React.useRef(false);
  // Keep the latest requested statuses available to handlers before React renders.
  const requestedStatuses = React.useRef(initialApiKeyFilterData.statuses);
  const trackEvent = useTrackEvent();

  // The API has no concept of "inactive" — it only knows active | revoked | expired.
  // "Inactive" is a client-side display status for active keys whose subscription was
  // deleted.  When the user selects the "Inactive" filter we must still request
  // "active" keys from the server (they are the superset that includes inactive ones),
  // then narrow the results client-side via applyInactiveFilter.
  const apiFilterStatuses: APIKeyStatus[] = React.useMemo(() => {
    const hasInactive = filterData.statuses.includes('inactive');
    const result = filterData.statuses.filter((s): s is APIKeyStatus => s !== 'inactive');
    if (hasInactive && !result.includes('active')) {
      result.push('active');
    }
    return result;
  }, [filterData.statuses]);

  const searchRequest: APIKeySearchRequest = React.useMemo(
    () => ({
      filters: {
        ...(filterData.username && { username: filterData.username }),
        ...(apiFilterStatuses.length > 0 && { status: apiFilterStatuses }),
        ...(filterData.subscription && { subscription: filterData.subscription }),
      },
      sort: { by: sortField, order: sortDirection },
      pagination: { limit: perPage, offset: (page - 1) * perPage },
    }),
    [
      filterData.username,
      apiFilterStatuses,
      filterData.subscription,
      sortField,
      sortDirection,
      page,
      perPage,
    ],
  );

  const [rawResponse, loaded, error, refresh] = useFetchApiKeys(searchRequest);

  const { subscriptions } = useKeysAndSubsContext();

  // BFF attaches this on search (admin: K8s all CRs; non-admin: My Subscriptions).
  const statusSubscriptionDetails = rawResponse.subscriptionDetails;

  const accessibleSubscriptionDetails = React.useMemo(
    () => subscriptionDetailsFromUserSubscriptions(subscriptions),
    [subscriptions],
  );

  const isKeyInactive = React.useCallback(
    (key: APIKey): boolean => isKeyInactiveUtil(key, statusSubscriptionDetails),
    [statusSubscriptionDetails],
  );

  const { data: filteredData } = React.useMemo(
    () => applyInactiveFilter(rawResponse.data, filterData.statuses, isKeyInactive),
    [rawResponse.data, filterData.statuses, isKeyInactive],
  );

  const response = React.useMemo(
    (): APIKeyListResponse =>
      filteredData === rawResponse.data ? rawResponse : { ...rawResponse, data: filteredData },
    [rawResponse, filteredData],
  );

  React.useEffect(() => {
    setIsFetching(false);
  }, [response]);

  React.useEffect(() => {
    if (!isFetching && loaded && pendingUsernameSearch.current) {
      pendingUsernameSearch.current = false;
      trackEvent(MaaSEvents.API_KEYS_SEARCH_APPLIED, {
        hasQuery: Boolean(filterData.username),
        resultCount: response.data.length,
        isAdmin: true,
      } satisfies ApiKeysSearchAppliedProperties);
    }
  }, [isFetching, loaded, filterData.username, response.data.length, trackEvent]);

  const trackStatusFilter = React.useCallback(
    (statuses: APIKeyDisplayStatus[]) => {
      trackEvent(MaaSEvents.API_KEYS_STATUS_FILTER_APPLIED, {
        selectedStatuses: JSON.stringify(statuses),
        selectedCount: statuses.length,
      } satisfies ApiKeysStatusFilterAppliedProperties);
    },
    [trackEvent],
  );

  const onUsernameChange = React.useCallback((value: string) => {
    pendingUsernameSearch.current = true;
    setFilterData((prev) => ({ ...prev, username: value }));
    setPage(1);
    // Always mark fetching so search telemetry waits for the filtered response.
    // localUsername is already in sync when the user submits the SearchInput.
    setIsFetching(true);
  }, []);

  const applyStatusFilter = React.useCallback(
    (statuses: APIKeyDisplayStatus[]) => {
      requestedStatuses.current = statuses;
      setFilterData((prev) => ({ ...prev, statuses }));
      setPage(1);
      setIsFetching(true);
      trackStatusFilter(statuses);
    },
    [trackStatusFilter],
  );

  const onStatusToggle = React.useCallback(
    (status: APIKeyDisplayStatus) => {
      const statuses = requestedStatuses.current;
      applyStatusFilter(
        statuses.includes(status) ? statuses.filter((s) => s !== status) : [...statuses, status],
      );
    },
    [applyStatusFilter],
  );

  const onStatusClear = React.useCallback(
    (status: APIKeyDisplayStatus) => {
      applyStatusFilter(requestedStatuses.current.filter((s) => s !== status));
    },
    [applyStatusFilter],
  );

  const onSubscriptionChange = React.useCallback(
    (subscription: string) => {
      if (filterData.subscription === subscription) {
        return;
      }
      setFilterData((prev) => ({ ...prev, subscription }));
      setPage(1);
      setIsFetching(true);
    },
    [filterData.subscription],
  );

  const onSort = React.useCallback((field: ApiKeySortField, direction: SortDirection) => {
    setSortField(field);
    setSortDirection(direction);
    setPage(1);
    setIsFetching(true);
  }, []);

  const onSetPage = React.useCallback((newPage: number) => {
    setPage(newPage);
    setIsFetching(true);
  }, []);

  const onPerPageSelect = React.useCallback((newPerPage: number, newPage: number) => {
    setPerPage(newPerPage);
    setPage(Math.max(1, newPage));
    setIsFetching(true);
  }, []);

  const onClearFilters = React.useCallback(() => {
    requestedStatuses.current = emptyApiKeyFilterData.statuses;
    setFilterData(emptyApiKeyFilterData);
    setPage(1);
    setLocalUsername('');
    setIsFetching(true);
  }, []);

  return {
    response,
    loaded,
    error,
    refresh,
    filterData,
    isKeyInactive,
    statusSubscriptionDetails,
    accessibleSubscriptionDetails,
    localUsername,
    setLocalUsername,
    page,
    perPage,
    sortField,
    sortDirection,
    isFetching,
    onUsernameChange,
    onStatusToggle,
    onStatusClear,
    onSubscriptionChange,
    onSort,
    onSetPage,
    onPerPageSelect,
    onClearFilters,
  };
};
