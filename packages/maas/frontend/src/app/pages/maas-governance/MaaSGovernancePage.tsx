import React from 'react';
import {
  Alert,
  Bullseye,
  Content,
  PageSection,
  Spinner,
  Tab,
  Tabs,
  TabTitleText,
} from '@patternfly/react-core';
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

  const titleSection = (
    <PageSection>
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

  const tabsSection = (
    <PageSection>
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
        />
        <Tab
          eventKey={SUBSCRIPTIONS_TAB}
          title={<TabTitleText>Subscriptions</TabTitleText>}
          aria-label="Subscriptions tab"
          data-testid="subscriptions-tab"
        />
        <Tab
          eventKey={AUTH_POLICIES_TAB}
          title={<TabTitleText>Authorization policies</TabTitleText>}
          aria-label="Authorization policies tab"
          data-testid="auth-policies-tab"
        />
      </Tabs>
    </PageSection>
  );

  if (!overviewLoaded && !overviewError) {
    return (
      <>
        {titleSection}
        <PageSection isFilled>
          <Bullseye>
            <Spinner />
          </Bullseye>
        </PageSection>
      </>
    );
  }

  if (overviewError) {
    return (
      <>
        {titleSection}
        <PageSection isFilled>
          <Alert variant="danger" isInline title="Error loading overview data">
            {overviewError.message}
          </Alert>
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
      <PageSection isFilled>
        <div>
          {activeTab === OVERVIEW_TAB && <OverviewTab />}
          {activeTab === SUBSCRIPTIONS_TAB && (
            <SubscriptionsTab
              returnTo={`${URL_PREFIX}/maas-governance/${SUBSCRIPTIONS_TAB}`}
              tokenLimitsLabel="Token rate limit"
            />
          )}
          {activeTab === AUTH_POLICIES_TAB && (
            <AuthPoliciesTab returnTo={`${URL_PREFIX}/maas-governance/${AUTH_POLICIES_TAB}`} />
          )}
        </div>
      </PageSection>
    </>
  );
};

export default MaaSGovernancePage;
