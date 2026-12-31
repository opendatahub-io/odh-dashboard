import * as React from 'react';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { Tab, Tabs, TabTitleText } from '@patternfly/react-core';
import { MaaSGovernanceProvider } from '~/app/context/MaaSGovernanceContext';
import SubscriptionsTab from '~/app/pages/maas-governance/SubscriptionsTab';
import { CallerOrganizationContext } from '~/app/shared/GroupName';
import { useCallerOrganization } from '~/app/hooks/useCallerOrganization';
import useMaaSServiceTemplatesEnabled from '~/app/hooks/useMaaSServiceTemplatesEnabled';
import ModelAccessTemplatesPage from './ModelAccessTemplatesPage';
import { getModelAccessSubscriptionViewUrl } from './utils';

/**
 * Read-only model access viewer.
 *
 * Reuses the MaaS governance subscriptions tab (and therefore its table with the
 * Groups and Models expandable sub-tables) with `readOnly` set, which drops the
 * Status column, the row kebab, the create button, and the delete modal. Its data
 * comes from the dedicated `admin-subscriptions` endpoint.
 *
 * Uses the shared subscription search and group/model typeaheads whose options
 * derive from the loaded subscriptions.
 *
 * `subscriptionsOnly` keeps the page off Kubernetes: the provider does not fetch
 * auth policies, model refs, or groups, none of which this page renders.
 *
 * The tab owns its own loading, error, and empty states. Subscription names link
 * to the read-only subscription overview page (see ModelAccessSubscriptionPage).
 */
const ModelAccessPageContent: React.FC<{ templatesEnabled: boolean }> = ({ templatesEnabled }) => (
  <ApplicationsPage
    title="Model access"
    description={
      templatesEnabled
        ? 'Manage subscriptions that control access to models through the Models-as-a-Service (MaaS) gateway.'
        : 'View subscriptions for users in your organization. Subscriptions control which models served via the Model-as-a-Service (MaaS) gateway its members can access, and enforce token limits for each one.'
    }
    loaded
    empty={false}
  >
    {templatesEnabled ? (
      <Tabs
        activeKey="subscriptions"
        aria-label="Model access tabs"
        inset={{ default: 'insetNone' }}
      >
        <Tab eventKey="overview" title={<TabTitleText>Overview</TabTitleText>} isDisabled />
        <Tab eventKey="subscriptions" title={<TabTitleText>Subscriptions</TabTitleText>}>
          <ModelAccessTemplatesPage />
        </Tab>
      </Tabs>
    ) : (
      <SubscriptionsTab readOnly getSubscriptionDetailUrl={getModelAccessSubscriptionViewUrl} />
    )}
  </ApplicationsPage>
);

const ModelAccessPage: React.FC = () => {
  // Groups of the caller's organization show by its name (GroupName).
  const [organization] = useCallerOrganization();
  const templatesEnabled = useMaaSServiceTemplatesEnabled();
  return (
    <CallerOrganizationContext.Provider value={organization}>
      <MaaSGovernanceProvider subscriptionsEndpoint="admin-subscriptions" subscriptionsOnly>
        <ModelAccessPageContent templatesEnabled={templatesEnabled} />
      </MaaSGovernanceProvider>
    </CallerOrganizationContext.Provider>
  );
};

export default ModelAccessPage;
