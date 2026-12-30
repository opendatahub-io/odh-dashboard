import React from 'react';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { EmptyState, Tab, Tabs, TabTitleText } from '@patternfly/react-core';
import { useNavigate, useParams } from 'react-router-dom';
import { URL_PREFIX } from '~/app/utilities/const';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import EmptyStatePage from './EmptyStatePage';
import SubscriptionsTab from './SubscriptionsTab';
import AuthPoliciesTab from './AuthPoliciesTab';
import OverviewTab from './OverviewTab';
import GovernanceTenantControl from './GovernanceTenantControl';

export const OVERVIEW_TAB = 'overview';
const SUBSCRIPTIONS_TAB = 'subscriptions';
const AUTH_POLICIES_TAB = 'auth-policies';
const VALID_TABS = [OVERVIEW_TAB, SUBSCRIPTIONS_TAB, AUTH_POLICIES_TAB];

const MaaSGovernancePage: React.FC = () => {
  const {
    multiTenancyEnabled,
    isEmpty,
    overviewLoaded,
    overviewError,
    tenants,
    tenantsError,
    selectedTenant,
    setSelectedTenant,
  } = useMaaSGovernanceContext();
  // TODO(RHAI-156182): Distinguish no visible tenants from visible tenants with no admin access
  // once Governance has both lists; the latter shows "You are not an admin of any MaaS tenant".
  const noVisibleTenant = multiTenancyEnabled && !tenantsError && tenants.length === 0;
  const tenantAccessMessage = noVisibleTenant
    ? "You don't have access to any MaaS tenant"
    : undefined;
  const showTenantControl = multiTenancyEnabled && !tenantsError && selectedTenant !== undefined;

  const { tab } = useParams<{ tab: string }>();
  const navigate = useNavigate();

  const activeTab = tab && VALID_TABS.includes(tab) ? tab : OVERVIEW_TAB;

  const onSelectTab = React.useCallback(
    (_event: React.MouseEvent, tabKey: string | number) => {
      navigate(`${URL_PREFIX}/maas-governance/${String(tabKey)}`);
    },
    [navigate],
  );

  return (
    <ApplicationsPage
      title="MaaS governance"
      description="Manage subscriptions and authorization policies that control access to models through the Models-as-a-Service (MaaS) gateway."
      loaded={!!tenantAccessMessage || overviewLoaded || !!overviewError}
      empty={!!tenantAccessMessage || isEmpty}
      loadError={overviewError}
      headerTopContent={
        showTenantControl ? (
          <GovernanceTenantControl
            enabled={multiTenancyEnabled}
            tenants={tenants}
            tenantsError={tenantsError}
            selectedTenant={selectedTenant}
            setSelectedTenant={setSelectedTenant}
          />
        ) : undefined
      }
      emptyStatePage={
        tenantAccessMessage ? (
          <EmptyState
            titleText={tenantAccessMessage}
            headingLevel="h2"
            data-testid="tenant-access-empty-state"
          />
        ) : (
          <EmptyStatePage
            returnTo={`${URL_PREFIX}/maas-governance`}
            testId="empty-overview-page"
            title="Configure MaaS governance"
            bodyText="No subscriptions or authorization policies exist. Create subscriptions to define token limits and authorization policies to control model access."
            showSubsButton
            showPoliciesButton
            cubeIcon
          />
        )
      }
    >
      <Tabs
        activeKey={activeTab}
        onSelect={onSelectTab}
        aria-label="MaaS governance tabs"
        inset={{ default: 'insetNone' }}
        mountOnEnter
        unmountOnExit
      >
        <Tab
          eventKey={OVERVIEW_TAB}
          title={<TabTitleText>Overview</TabTitleText>}
          aria-label="Overview tab"
          data-testid="overview-tab"
        >
          {activeTab === OVERVIEW_TAB && <OverviewTab />}
        </Tab>
        <Tab
          eventKey={SUBSCRIPTIONS_TAB}
          title={<TabTitleText>Subscriptions</TabTitleText>}
          aria-label="Subscriptions tab"
          data-testid="subscriptions-tab"
        >
          {activeTab === SUBSCRIPTIONS_TAB && (
            <SubscriptionsTab
              returnTo={`${URL_PREFIX}/maas-governance/${SUBSCRIPTIONS_TAB}`}
              tokenLimitsLabel="Token rate limit"
            />
          )}
        </Tab>
        <Tab
          eventKey={AUTH_POLICIES_TAB}
          title={<TabTitleText>Authorization policies</TabTitleText>}
          aria-label="Authorization policies tab"
          data-testid="auth-policies-tab"
        >
          {activeTab === AUTH_POLICIES_TAB && (
            <AuthPoliciesTab returnTo={`${URL_PREFIX}/maas-governance/${AUTH_POLICIES_TAB}`} />
          )}
        </Tab>
      </Tabs>
    </ApplicationsPage>
  );
};

export default MaaSGovernancePage;
