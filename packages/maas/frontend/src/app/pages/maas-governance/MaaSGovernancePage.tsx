import React from 'react';
import {
  Content,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  PageSection,
  Spinner,
  Tab,
  TabContent,
  TabContentBody,
  Tabs,
  TabTitleText,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import { useNavigate, useParams } from 'react-router-dom';
import { URL_PREFIX } from '~/app/utilities/const';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import EmptyStatePage from './EmptyStatePage';
import SubscriptionsTab from './SubscriptionsTab';
import AuthPoliciesTab from './AuthPoliciesTab';
import OverviewTab from './OverviewTab';

export const OVERVIEW_TAB = 'overview';
const SUBSCRIPTIONS_TAB = 'subscriptions';
const AUTH_POLICIES_TAB = 'auth-policies';
const VALID_TABS = [OVERVIEW_TAB, SUBSCRIPTIONS_TAB, AUTH_POLICIES_TAB];

const titleSection = (
  <PageSection data-testid="maas-governance-title-section">
    <Content>
      <Content component="h1" data-testid="app-page-title">
        MaaS governance
      </Content>
      <Content component="p" data-testid="app-page-description">
        Manage subscriptions and authorization policies that control access to models through the
        Models-as-a-Service (MaaS) gateway.
      </Content>
    </Content>
  </PageSection>
);

const MaaSGovernancePage: React.FC = () => {
  const { isEmpty, overviewLoaded, overviewError } = useMaaSGovernanceContext();

  const { tab } = useParams<{ tab: string }>();
  const navigate = useNavigate();

  const activeTab = tab && VALID_TABS.includes(tab) ? tab : OVERVIEW_TAB;

  const onSelectTab = React.useCallback(
    (_event: React.MouseEvent, tabKey: string | number) => {
      navigate(`${URL_PREFIX}/maas-governance/${String(tabKey)}`);
    },
    [navigate],
  );

  const tabsSection = (
    <PageSection data-testid="maas-governance-tabs-section">
      <Tabs
        activeKey={activeTab}
        onSelect={onSelectTab}
        aria-label="MaaS governance tabs"
        inset={{ default: 'insetNone' }}
      >
        <Tab
          eventKey={OVERVIEW_TAB}
          title={<TabTitleText>Overview</TabTitleText>}
          aria-label="Overview tab"
          data-testid="overview-tab"
          tabContentId={`${OVERVIEW_TAB}-tab-content`}
        />
        <Tab
          eventKey={SUBSCRIPTIONS_TAB}
          title={<TabTitleText>Subscriptions</TabTitleText>}
          aria-label="Subscriptions tab"
          data-testid="subscriptions-tab"
          tabContentId={`${SUBSCRIPTIONS_TAB}-tab-content`}
        />
        <Tab
          eventKey={AUTH_POLICIES_TAB}
          title={<TabTitleText>Authorization policies</TabTitleText>}
          aria-label="Authorization policies tab"
          data-testid="auth-policies-tab"
          tabContentId={`${AUTH_POLICIES_TAB}-tab-content`}
        />
      </Tabs>
    </PageSection>
  );

  if (!overviewLoaded && !overviewError) {
    return (
      <>
        {titleSection}
        <PageSection isFilled>
          <EmptyState
            headingLevel="h1"
            titleText="Loading"
            variant={EmptyStateVariant.lg}
            data-testid="loading-empty-state"
            data-id="loading-empty-state"
          >
            <Spinner size="xl" />
          </EmptyState>
        </PageSection>
      </>
    );
  }

  if (overviewError) {
    return (
      <>
        {titleSection}
        <PageSection isFilled>
          <EmptyState
            headingLevel="h1"
            icon={ExclamationCircleIcon}
            titleText="Error loading components"
            variant={EmptyStateVariant.lg}
            data-testid="error-empty-state"
            data-id="error-empty-state"
          >
            <EmptyStateBody data-testid="error-empty-state-body">
              {overviewError.message}
            </EmptyStateBody>
          </EmptyState>
        </PageSection>
      </>
    );
  }

  if (isEmpty) {
    return (
      <>
        {titleSection}
        <PageSection isFilled>
          <EmptyStatePage
            returnTo={`${URL_PREFIX}/maas-governance`}
            testId="empty-overview-page"
            title="Configure MaaS governance"
            bodyText="No subscriptions or authorization policies exist. Create subscriptions to define token limits and authorization policies to control model access."
            showSubsButton
            showPoliciesButton
            cubeIcon
          />
        </PageSection>
      </>
    );
  }

  return (
    <>
      {titleSection}
      {tabsSection}
      <PageSection isFilled data-testid="maas-governance-content-section">
        <TabContent
          id={`${OVERVIEW_TAB}-tab-content`}
          data-testid={`${OVERVIEW_TAB}-tab-content`}
          activeKey={activeTab}
          eventKey={OVERVIEW_TAB}
          hidden={activeTab !== OVERVIEW_TAB}
          aria-label="Overview"
        >
          <TabContentBody>
            <div>{activeTab === OVERVIEW_TAB && <OverviewTab />}</div>
          </TabContentBody>
        </TabContent>
        <TabContent
          id={`${SUBSCRIPTIONS_TAB}-tab-content`}
          data-testid={`${SUBSCRIPTIONS_TAB}-tab-content`}
          activeKey={activeTab}
          eventKey={SUBSCRIPTIONS_TAB}
          hidden={activeTab !== SUBSCRIPTIONS_TAB}
          aria-label="Subscriptions"
        >
          <TabContentBody>
            <div>
              {activeTab === SUBSCRIPTIONS_TAB && (
                <SubscriptionsTab
                  returnTo={`${URL_PREFIX}/maas-governance/${SUBSCRIPTIONS_TAB}`}
                  tokenLimitsLabel="Token rate limit"
                />
              )}
            </div>
          </TabContentBody>
        </TabContent>
        <TabContent
          id={`${AUTH_POLICIES_TAB}-tab-content`}
          data-testid={`${AUTH_POLICIES_TAB}-tab-content`}
          activeKey={activeTab}
          eventKey={AUTH_POLICIES_TAB}
          hidden={activeTab !== AUTH_POLICIES_TAB}
          aria-label="Authorization policies"
        >
          <TabContentBody>
            <div>
              {activeTab === AUTH_POLICIES_TAB && (
                <AuthPoliciesTab returnTo={`${URL_PREFIX}/maas-governance/${AUTH_POLICIES_TAB}`} />
              )}
            </div>
          </TabContentBody>
        </TabContent>
      </PageSection>
    </>
  );
};

export default MaaSGovernancePage;
