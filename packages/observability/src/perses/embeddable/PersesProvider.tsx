import React, { useMemo } from 'react';
import { GlobalStyles, ThemeProvider } from '@mui/material';
import { ChartsProvider, SnackbarProvider } from '@perses-dev/components';
import type { DashboardResource, DurationString, TimeRangeValue } from '@perses-dev/core';
import {
  DashboardProvider,
  DatasourceStoreProvider,
  PanelFocusProvider,
  VariableProvider,
  VariableProviderWithQueryParams,
} from '@perses-dev/dashboards';
import {
  DataQueriesProvider,
  PluginRegistry,
  TimeRangeProviderWithQueryParams,
  TimeRangeProviderBasic,
  useInitialTimeRange,
  useInitialRefreshInterval,
} from '@perses-dev/plugin-system';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QueryParamProvider } from 'use-query-params';
import { ReactRouter6Adapter } from 'use-query-params/adapters/react-router-6';
import { TimeRangeBounds } from './TimeRangeBounds';
import { createPluginLoader } from '../persesPluginsLoader';
import { OdhDatasourceApi, CachedDatasourceAPI, PERSES_PROXY_BASE_PATH } from '../perses-client';
import { usePatternFlyTheme } from '../theme';
import {
  normalizeTimeRange,
  type TimeRangeAdjustmentReason,
  type TimeRangeRejectionReason,
} from '../../utils/timeRangeBounds';

export { PersesDashboardGate } from './PersesDashboardGate';
export type { PersesDashboardGateProps } from './PersesDashboardGate';

const DEFAULT_DURATION: DurationString = '30m';
const DEFAULT_REFRESH_INTERVAL: DurationString = '60s';

/**
 * Retry a failed panel query once. Perses renders every query error as a panel
 * alert and never retries on its own, so a transient datasource hiccup used to
 * leave the page broken until it was reloaded. 4xx answers are not retried: the
 * request itself is wrong, and repeating it cannot help.
 */
const getErrorStatus = (error: object): number | undefined => {
  if ('status' in error) {
    const { status } = error;
    if (typeof status === 'number') {
      return status;
    }
  }
  return undefined;
};

const shouldRetryQuery = (failureCount: number, error: unknown): boolean => {
  if (failureCount >= 1) {
    return false;
  }

  const status = typeof error === 'object' && error !== null ? getErrorStatus(error) : undefined;
  return !(status !== undefined && status >= 400 && status < 500);
};

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
        keepPreviousData: true,
      },
    },
  });

export type PersesProviderProps = {
  dashboardResource: DashboardResource;
  /** Initial time range duration (default: '30m') */
  defaultDuration?: DurationString;
  /** Initial refresh interval (default: '60s') */
  defaultRefreshInterval?: DurationString;
  /**
   * When true, syncs time range and variables to URL query params.
   * Use for full-page dashboard views. When false (default), state
   * is kept in memory only -- safe for multiple dashboards on one page.
   * Requires a React Router context in the component tree.
   */
  syncToUrl?: boolean;
  /** Same-origin Perses proxy used for dashboards, datasources, and plugin assets. */
  persesProxyBasePath?: string;
  /**
   * Longest absolute time range the backing datasources can answer. Omit for no
   * limit (Prometheus/Thanos). Set it for Loki-backed dashboards, whose read
   * ranges are capped by `limits_config.max_query_length`; a longer range is
   * shortened to this window instead of failing every panel on the page.
   */
  maxAbsoluteRange?: DurationString;
  /** Clamp an absolute time range whose end lies in the future back to now. */
  clampFutureEnd?: boolean;
  /** Called when a requested range was shortened before reaching Perses. */
  onTimeRangeAdjusted?: (
    requested: TimeRangeValue,
    adjusted: TimeRangeValue,
    reason: TimeRangeAdjustmentReason,
  ) => void;
  /** Called when a requested range could not be queried and was ignored. */
  onTimeRangeRejected?: (requested: TimeRangeValue, reason: TimeRangeRejectionReason) => void;
  children: React.ReactNode;
};

type PersesTimeRangeBoundsProps = Pick<
  PersesProviderProps,
  'maxAbsoluteRange' | 'clampFutureEnd' | 'onTimeRangeAdjusted' | 'onTimeRangeRejected'
>;

type PersesProviderCoreProps = PersesTimeRangeBoundsProps & {
  dashboardResource: DashboardResource;
  /** Duration used when the requested or stored range cannot be queried. */
  defaultDuration: DurationString;
  initialTimeRange: TimeRangeValue;
  initialRefreshInterval: DurationString;
  syncToUrl: boolean;
  persesProxyBasePath: string;
  children: React.ReactNode;
};

const PersesProviderCore: React.FC<PersesProviderCoreProps> = ({
  children,
  dashboardResource,
  defaultDuration,
  initialTimeRange,
  initialRefreshInterval,
  maxAbsoluteRange,
  clampFutureEnd,
  onTimeRangeAdjusted,
  onTimeRangeRejected,
  syncToUrl,
  persesProxyBasePath,
}) => {
  const { muiTheme, chartsTheme } = usePatternFlyTheme();

  // A range restored from the URL can be unqueryable (unparsable, `end` before
  // `start`, longer than the datasource accepts). Perses turns such a range into
  // an error alert on every panel and keeps it until the provider remounts, so
  // fall back to the dashboard default instead of letting the page break.
  const initialNormalization = useMemo(
    () => normalizeTimeRange(initialTimeRange, { maxAbsoluteRange, clampFutureEnd }),
    [initialTimeRange, maxAbsoluteRange, clampFutureEnd],
  );
  const safeInitialTimeRange =
    initialNormalization.outcome === 'rejected'
      ? { pastDuration: defaultDuration }
      : initialNormalization.value;

  // Report the initial URL normalization after commit. Later changes go through
  // TimeRangeBounds, which invokes the same callbacks from its guarded setter;
  // the ref keeps this mount-only notification from firing a second time.
  const didReportInitialNormalization = React.useRef(false);
  React.useEffect(() => {
    if (didReportInitialNormalization.current) {
      return;
    }
    didReportInitialNormalization.current = true;

    if (initialNormalization.outcome === 'adjusted') {
      onTimeRangeAdjusted?.(
        initialTimeRange,
        initialNormalization.value,
        initialNormalization.reason,
      );
    } else if (initialNormalization.outcome === 'rejected') {
      onTimeRangeRejected?.(initialTimeRange, initialNormalization.reason);
    }
  }, [initialNormalization, initialTimeRange, onTimeRangeAdjusted, onTimeRangeRejected]);

  const datasourceApi = useMemo(
    () => new CachedDatasourceAPI(new OdhDatasourceApi(persesProxyBasePath)),
    [persesProxyBasePath],
  );
  const pluginLoader = useMemo(
    () => createPluginLoader(persesProxyBasePath),
    [persesProxyBasePath],
  );

  const TimeRangeProvider = syncToUrl ? TimeRangeProviderWithQueryParams : TimeRangeProviderBasic;
  // Sync all variable selections (var-<name> query params) so they survive a
  // hard refresh, same as the time range. Uses the same `var-` prefix the
  // namespace seeding / NamespaceUrlSync already speak.
  const VariablesProvider = syncToUrl ? VariableProviderWithQueryParams : VariableProvider;

  return (
    <ThemeProvider theme={muiTheme}>
      {/* Third-party Perses surfaces that need theme corrections the MUI theme
          slots cannot express. Selectors are element-qualified so they out-
          specify the emotion classes the sx props generate, without !important.
          Panel group headers are inline content and must not paint a surface
          (the paper token is translucent under glass); the variable toolbar's
          negative bottom margin pulls the panel groups up against the row. */}
      <GlobalStyles
        styles={{
          'div[data-testid="panel-group-header"]': {
            backgroundColor: 'transparent',
          },
          'div[data-testid="variable-list"]': {
            marginBottom: 0,
            paddingBottom: 'var(--pf-t--global--spacer--md)',
            '& .MuiAppBar-root > .MuiBox-root > .MuiBox-root': {
              paddingTop: 0,
            },
          },
        }}
      />
      <ChartsProvider chartsTheme={chartsTheme}>
        <SnackbarProvider
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          variant="default"
        >
          <PluginRegistry pluginLoader={pluginLoader}>
            <TimeRangeProvider
              initialTimeRange={safeInitialTimeRange}
              initialRefreshInterval={initialRefreshInterval}
            >
              <TimeRangeBounds
                maxAbsoluteRange={maxAbsoluteRange}
                clampFutureEnd={clampFutureEnd}
                onTimeRangeAdjusted={onTimeRangeAdjusted}
                onTimeRangeRejected={onTimeRangeRejected}
              >
                <VariablesProvider initialVariableDefinitions={dashboardResource.spec.variables}>
                  <DatasourceStoreProvider
                    dashboardResource={dashboardResource}
                    datasourceApi={datasourceApi}
                  >
                    <DataQueriesProvider definitions={[]}>
                      <DashboardProvider
                        initialState={{
                          isEditMode: false,
                          dashboardResource,
                        }}
                      >
                        {children}
                      </DashboardProvider>
                    </DataQueriesProvider>
                  </DatasourceStoreProvider>
                </VariablesProvider>
              </TimeRangeBounds>
            </TimeRangeProvider>
          </PluginRegistry>
        </SnackbarProvider>
      </ChartsProvider>
    </ThemeProvider>
  );
};

/**
 * Wrapper that reads initial time range and refresh interval from URL query
 * params. Must be rendered inside a QueryParamProvider.
 */
const PersesProviderWithUrlSync: React.FC<
  Omit<PersesProviderCoreProps, 'initialTimeRange' | 'initialRefreshInterval' | 'syncToUrl'> & {
    defaultRefreshInterval: DurationString;
  }
> = ({ defaultDuration, defaultRefreshInterval, ...rest }) => {
  const initialTimeRange = useInitialTimeRange(defaultDuration);
  const initialRefreshInterval = useInitialRefreshInterval(defaultRefreshInterval);

  return (
    <PersesProviderCore
      {...rest}
      defaultDuration={defaultDuration}
      initialTimeRange={initialTimeRange}
      initialRefreshInterval={initialRefreshInterval}
      syncToUrl
    />
  );
};

const PersesProvider: React.FC<PersesProviderProps> = ({
  syncToUrl = false,
  defaultDuration = DEFAULT_DURATION,
  defaultRefreshInterval = DEFAULT_REFRESH_INTERVAL,
  persesProxyBasePath = PERSES_PROXY_BASE_PATH,
  ...rest
}) => {
  const [queryClient] = React.useState(createQueryClient);

  if (syncToUrl) {
    return (
      <QueryClientProvider client={queryClient}>
        <PanelFocusProvider>
          <QueryParamProvider adapter={ReactRouter6Adapter}>
            <PersesProviderWithUrlSync
              {...rest}
              defaultDuration={defaultDuration}
              defaultRefreshInterval={defaultRefreshInterval}
              persesProxyBasePath={persesProxyBasePath}
            />
          </QueryParamProvider>
        </PanelFocusProvider>
      </QueryClientProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <PanelFocusProvider>
        <PersesProviderCore
          {...rest}
          defaultDuration={defaultDuration}
          initialTimeRange={{ pastDuration: defaultDuration }}
          initialRefreshInterval={defaultRefreshInterval}
          syncToUrl={false}
          persesProxyBasePath={persesProxyBasePath}
        />
      </PanelFocusProvider>
    </QueryClientProvider>
  );
};

export default PersesProvider;
