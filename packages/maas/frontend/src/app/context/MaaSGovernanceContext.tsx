import * as React from 'react';
import { Bullseye, EmptyState, PageSection, Spinner } from '@patternfly/react-core';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  POLL_INTERVAL,
  useFetchState,
  type APIOptions,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { listAllGroups, listAllMaasModels, listSubscriptionsFrom } from '~/app/api/subscriptions';
import type { SubscriptionsEndpoint } from '~/app/api/subscriptions';
import { listAuthPolicies } from '~/app/api/auth-policies';
import { listTenants, type MaaSTenant } from '~/app/api/tenants';
import { isMaaSPortalHost } from '~/app/utilities/maasGovernanceNavigation';
import type {
  MaaSAuthPolicy,
  MaaSModelRefSummary,
  MaaSSubscription,
  ModelOverviewItem,
} from '~/app/types/subscriptions';
import { buildOverviewRows } from '~/app/utilities/buildOverviewRows';
import { SYSTEM_AUTHENTICATED_GROUP } from '~/app/types/subscriptions';

type MaaSGovernanceContextType = {
  multiTenancyEnabled: boolean;
  tenants: MaaSTenant[];
  tenantsError: Error | undefined;
  selectedTenant: MaaSTenant | undefined;
  setSelectedTenant: (name: string) => void;
  tenantRequestOptions: (opts: APIOptions) => APIOptions;
  subscriptions: MaaSSubscription[];
  policies: MaaSAuthPolicy[];
  modelRefs: MaaSModelRefSummary[];
  groups: string[];
  overviewRows: ModelOverviewItem[];
  /** True when models, subscriptions, and policies are all loaded and empty — hides tabs. */
  isEmpty: boolean;
  /** All four base fetches have completed (create/edit pages). */
  loaded: boolean;
  subscriptionsLoaded: boolean;
  policiesLoaded: boolean;
  modelRefsLoaded: boolean;
  groupsLoaded: boolean;
  /** Models + subscriptions + policies loaded (overview join). */
  overviewLoaded: boolean;
  error: Error | undefined;
  /** Overview-only errors (excludes groups — LDAP failures must not block overview). */
  overviewError: Error | undefined;
  subscriptionsError: Error | undefined;
  policiesError: Error | undefined;
  modelRefsError: Error | undefined;
  groupsError: Error | undefined;
  refresh: () => void;
};

const emptyTenants: MaaSTenant[] = [];

export const MaaSGovernanceContext = React.createContext<MaaSGovernanceContextType>({
  multiTenancyEnabled: false,
  tenants: emptyTenants,
  tenantsError: undefined,
  selectedTenant: undefined,
  setSelectedTenant: () => undefined,
  tenantRequestOptions: (opts) => opts,
  subscriptions: [],
  policies: [],
  modelRefs: [],
  groups: [],
  overviewRows: [],
  isEmpty: false,
  loaded: false,
  subscriptionsLoaded: false,
  policiesLoaded: false,
  modelRefsLoaded: false,
  groupsLoaded: false,
  overviewLoaded: false,
  error: undefined,
  overviewError: undefined,
  subscriptionsError: undefined,
  policiesError: undefined,
  modelRefsError: undefined,
  groupsError: undefined,
  refresh: () => undefined,
});

type MaaSGovernanceProviderProps = {
  children: React.ReactNode;
  /**
   * Which subscriptions endpoint backs the context. Defaults to `all-subscriptions`
   * (the MaaS governance page). Read-only consumers such as the Model access page
   * pass `admin-subscriptions`.
   */
  subscriptionsEndpoint?: SubscriptionsEndpoint;
  /**
   * Fetch subscriptions only. Auth policies, model refs, and groups are Kubernetes-backed
   * (maasauthpolicies / maasmodelrefs / groups lists) and are skipped for read-only consumers
   * that never render them, such as the Model access page in the portal. Skipped fetches are
   * reported as loaded with empty data, so dependent derived state stays defined.
   */
  subscriptionsOnly?: boolean;
};

type MaaSGovernanceDataProviderProps = MaaSGovernanceProviderProps & {
  multiTenancyEnabled: boolean;
  tenants: MaaSTenant[];
  tenantsError: Error | undefined;
  selectedTenant: MaaSTenant | undefined;
  setSelectedTenant: (name: string) => void;
};

const MaaSGovernanceDataProvider: React.FC<MaaSGovernanceDataProviderProps> = ({
  children,
  subscriptionsEndpoint = 'all-subscriptions',
  subscriptionsOnly = false,
  multiTenancyEnabled,
  tenants,
  tenantsError,
  selectedTenant,
  setSelectedTenant,
}) => {
  const tenantRequestOptions = React.useCallback(
    (opts: APIOptions): APIOptions => {
      if (!selectedTenant) {
        return opts;
      }
      const headers = Object.fromEntries(
        Object.entries(opts.headers ?? {}).filter(
          ([name]) => name.toLowerCase() !== 'x-maas-tenant',
        ),
      );
      return { ...opts, headers: { ...headers, 'x-maas-tenant': selectedTenant.name } };
    },
    [selectedTenant],
  );
  const subscriptionsCallback = React.useCallback<FetchStateCallbackPromise<MaaSSubscription[]>>(
    (opts: APIOptions) => listSubscriptionsFrom(subscriptionsEndpoint)(tenantRequestOptions(opts)),
    [subscriptionsEndpoint, tenantRequestOptions],
  );
  const policiesCallback = React.useCallback<FetchStateCallbackPromise<MaaSAuthPolicy[]>>(
    (opts: APIOptions) =>
      subscriptionsOnly ? Promise.resolve([]) : listAuthPolicies()(tenantRequestOptions(opts)),
    [subscriptionsOnly, tenantRequestOptions],
  );
  const modelRefsCallback = React.useCallback<FetchStateCallbackPromise<MaaSModelRefSummary[]>>(
    (opts: APIOptions) =>
      subscriptionsOnly ? Promise.resolve([]) : listAllMaasModels()(tenantRequestOptions(opts)),
    [subscriptionsOnly, tenantRequestOptions],
  );
  const groupsCallback = React.useCallback<FetchStateCallbackPromise<string[]>>(
    (opts: APIOptions) => (subscriptionsOnly ? Promise.resolve([]) : listAllGroups()(opts)),
    [subscriptionsOnly],
  );

  // Skipped fetches resolve immediately, so there is nothing to poll for.
  const skippedRefreshRate = subscriptionsOnly ? 0 : POLL_INTERVAL;

  const [subscriptions, subscriptionsLoaded, subscriptionsError, refreshSubscriptions] =
    useFetchState(subscriptionsCallback, [], { refreshRate: POLL_INTERVAL });
  const [policies, policiesLoaded, policiesError, refreshPolicies] = useFetchState(
    policiesCallback,
    [],
    { refreshRate: skippedRefreshRate },
  );
  const [modelRefs, modelRefsLoaded, modelRefsError, refreshModelRefs] = useFetchState(
    modelRefsCallback,
    [],
    { refreshRate: skippedRefreshRate },
  );
  const [baseGroups, groupsLoaded, groupsError, refreshGroups] = useFetchState(groupsCallback, [], {
    refreshRate: skippedRefreshRate,
  });

  const groups = React.useMemo(
    () =>
      baseGroups.includes(SYSTEM_AUTHENTICATED_GROUP)
        ? baseGroups
        : [SYSTEM_AUTHENTICATED_GROUP, ...baseGroups],
    [baseGroups],
  );

  const overviewLoaded = modelRefsLoaded && subscriptionsLoaded && policiesLoaded;
  const loaded = overviewLoaded && groupsLoaded;

  const overviewRows = React.useMemo(
    () => (overviewLoaded ? buildOverviewRows(modelRefs, subscriptions, policies) : []),
    [overviewLoaded, modelRefs, subscriptions, policies],
  );

  const isEmpty =
    overviewLoaded && subscriptions.length === 0 && policies.length === 0 && modelRefs.length === 0;

  const overviewError = subscriptionsError || policiesError || modelRefsError || undefined;
  const error = overviewError || groupsError || undefined;

  const refresh = React.useCallback(() => {
    refreshSubscriptions();
    refreshPolicies();
    refreshModelRefs();
    refreshGroups();
  }, [refreshSubscriptions, refreshPolicies, refreshModelRefs, refreshGroups]);

  const value = React.useMemo(
    () => ({
      multiTenancyEnabled,
      tenants,
      tenantsError,
      selectedTenant,
      setSelectedTenant,
      tenantRequestOptions,
      subscriptions,
      policies,
      modelRefs,
      groups,
      overviewRows,
      isEmpty,
      loaded,
      subscriptionsLoaded,
      policiesLoaded,
      modelRefsLoaded,
      groupsLoaded,
      overviewLoaded,
      error,
      overviewError,
      subscriptionsError,
      policiesError,
      modelRefsError,
      groupsError,
      refresh,
    }),
    [
      multiTenancyEnabled,
      tenants,
      tenantsError,
      selectedTenant,
      setSelectedTenant,
      tenantRequestOptions,
      subscriptions,
      policies,
      modelRefs,
      groups,
      overviewRows,
      isEmpty,
      loaded,
      subscriptionsLoaded,
      policiesLoaded,
      modelRefsLoaded,
      groupsLoaded,
      overviewLoaded,
      error,
      overviewError,
      subscriptionsError,
      policiesError,
      modelRefsError,
      groupsError,
      refresh,
    ],
  );

  return <MaaSGovernanceContext.Provider value={value}>{children}</MaaSGovernanceContext.Provider>;
};

export const MaaSGovernanceProvider: React.FC<MaaSGovernanceProviderProps> = (props) => {
  // TODO(RHAI-156649): Register maasMultiTenancy; this lookup enables the Governance picker.
  const multiTenancyEnabled = useIsAreaAvailable('maasMultiTenancy').status;
  const enabled = !props.subscriptionsOnly && !isMaaSPortalHost() && multiTenancyEnabled;
  const [selectedTenantName, setSelectedTenantName] = React.useState<string>();
  const tenantsCallback = React.useCallback<FetchStateCallbackPromise<MaaSTenant[]>>(
    (opts: APIOptions) => (enabled ? listTenants()(opts) : Promise.resolve(emptyTenants)),
    [enabled],
  );
  const [tenants, tenantsLoaded, tenantsError] = useFetchState(tenantsCallback, emptyTenants, {
    initialPromisePurity: true,
  });

  // TODO(RHAI-156182): Use only administrable tenants for Governance selection, either from
  // a dedicated endpoint or by filtering admin metadata on /tenants. Keep the visible list
  // separately for the two empty states, and wait for eligibility before loading page data.
  const availableTenants = enabled ? tenants : emptyTenants;
  const selectedTenant = availableTenants.length
    ? (availableTenants.find((tenant) => tenant.name === selectedTenantName) ??
      availableTenants.find((tenant) => tenant.default) ??
      availableTenants[0])
    : undefined;
  const setSelectedTenant = React.useCallback(
    (name: string) => {
      if (availableTenants.some((tenant) => tenant.name === name)) {
        setSelectedTenantName(name);
      }
    },
    [availableTenants],
  );

  if (enabled && !tenantsLoaded && !tenantsError) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  if (enabled && !tenantsError && availableTenants.length === 0) {
    return (
      <ApplicationsPage
        title="MaaS governance"
        description="Manage subscriptions and authorization policies that control access to models through the Models-as-a-Service (MaaS) gateway."
        loaded
        empty
        emptyStatePage={
          <PageSection isFilled>
            <Bullseye>
              <EmptyState
                titleText="You don't have access to any MaaS tenant"
                headingLevel="h2"
                data-testid="tenant-access-empty-state"
              />
            </Bullseye>
          </PageSection>
        }
      />
    );
  }

  return (
    <MaaSGovernanceDataProvider
      key={selectedTenant?.name ?? ''}
      {...props}
      multiTenancyEnabled={multiTenancyEnabled}
      tenants={availableTenants}
      tenantsError={enabled ? tenantsError : undefined}
      selectedTenant={selectedTenant}
      setSelectedTenant={setSelectedTenant}
    />
  );
};

export const useMaaSGovernanceContext = (): MaaSGovernanceContextType =>
  React.useContext(MaaSGovernanceContext);
