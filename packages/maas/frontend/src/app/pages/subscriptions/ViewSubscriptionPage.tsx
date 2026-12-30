import * as React from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Breadcrumb,
  BreadcrumbItem,
  Card,
  CardBody,
  PageSection,
  Stack,
  StackItem,
  Tab,
  Tabs,
  TabTitleText,
} from '@patternfly/react-core';
import SimpleMenuActions from '@odh-dashboard/internal/components/SimpleMenuActions';
import { useGetSubscriptionInfo } from '~/app/hooks/useGetSubscriptionInfo';
import {
  MaaSModelRefSummary,
  MaaSSubscription,
  SubscriptionInfoResponse,
} from '~/app/types/subscriptions';
import {
  getBackUrl,
  getBreadcrumbLabelFromState,
  getSectionUrl,
  getSubscriptionEditUrl,
} from '~/app/utilities/maasGovernanceNavigation';
import MaasModelsSection from '~/app/shared/MaasModelsSection';
import { modelRefsToSummaries } from '~/app/utilities/authpolicies';
import MaaSGovernanceYamlTab from '~/app/pages/maas-governance/MaaSGovernanceYamlTab';
import {
  EventTrackingResourceType,
  EventTrackingSource,
  EventTrackingEditSource,
  MaaSEvents,
  EventTrackingContext,
  MaaSResourceDeletedProperties,
  MaaSGovernanceYamlViewedProperties,
} from '~/app/types/event-tracking';
import DeleteSubscriptionModal from './DeleteSubscriptionModal';
import SubscriptionDetailsSection from './viewSubscription/SubscriptionDetailsSection';
import SubscriptionGroupsSection from './viewSubscription/SubscriptionGroupsSection';

type SubscriptionActionsProps = {
  subscription: MaaSSubscription;
  returnTo?: string;
};

const SubscriptionActions: React.FC<SubscriptionActionsProps> = ({ subscription, returnTo }) => {
  const navigate = useNavigate();
  const trackEvent = useTrackEvent();
  const [isDeleteOpen, setIsDeleteOpen] = React.useState(false);
  const backUrl = returnTo ?? getSectionUrl('subscriptions');
  const navState = {
    state: {
      ...(returnTo ? { returnTo } : {}),
      editSource: EventTrackingEditSource.DETAIL_KEBAB,
    },
  };

  return (
    <>
      <SimpleMenuActions
        testId="subscription-actions-toggle"
        dropdownItems={[
          {
            key: 'edit',
            label: 'Edit',
            onClick: () => navigate(getSubscriptionEditUrl(subscription.name), navState),
            isDisabled: !!subscription.deletionTimestamp,
          },
          { isSpacer: true },
          {
            key: 'delete',
            label: 'Delete',
            onClick: () => setIsDeleteOpen(true),
            isDisabled: !!subscription.deletionTimestamp,
          },
        ]}
      />
      {isDeleteOpen && (
        <DeleteSubscriptionModal
          subscription={subscription}
          onClose={(deleted) => {
            setIsDeleteOpen(false);
            if (deleted) {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                source: EventTrackingSource.DETAIL_KEBAB,
                resourceStatus: subscription.phase ?? '',
                outcome: TrackingOutcome.submit,
              } satisfies MaaSResourceDeletedProperties);
              navigate(backUrl);
            } else {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                source: EventTrackingSource.DETAIL_KEBAB,
                resourceStatus: subscription.phase ?? '',
                outcome: TrackingOutcome.cancel,
              } satisfies MaaSResourceDeletedProperties);
            }
          }}
        />
      )}
    </>
  );
};

const viewModelRefSummaries = (info: SubscriptionInfoResponse): MaaSModelRefSummary[] =>
  modelRefsToSummaries(
    Array.isArray(info.subscription.modelRefs) ? info.subscription.modelRefs : [],
    Array.isArray(info.modelRefs) ? info.modelRefs : [],
  );

const ViewSubscriptionPage: React.FC = () => {
  const { subscriptionName = '' } = useParams<{ subscriptionName: string }>();
  const location = useLocation();
  const trackEvent = useTrackEvent();
  const [activeTab, setActiveTab] = React.useState<string | number>('details');
  const [subscriptionInfo, loaded, loadError] = useGetSubscriptionInfo(subscriptionName);
  const displaySubscriptionName =
    subscriptionInfo?.subscription.displayName?.trim() || subscriptionName;

  const backUrl = getBackUrl(location.state, 'subscriptions');
  const breadcrumbLabel = getBreadcrumbLabelFromState(location.state) ?? 'Subscriptions';

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem>
        <Link to={backUrl} data-testid="breadcrumb-subscriptions-link">
          {breadcrumbLabel}
        </Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>{displaySubscriptionName}</BreadcrumbItem>
    </Breadcrumb>
  );

  return (
    <ApplicationsPage
      title={displaySubscriptionName}
      breadcrumb={breadcrumb}
      headerAction={
        subscriptionInfo && (
          <SubscriptionActions subscription={subscriptionInfo.subscription} returnTo={backUrl} />
        )
      }
      empty={false}
      loaded={loaded || !!loadError}
      loadError={loadError}
      errorMessage="Unable to load subscription details."
    >
      {loaded && subscriptionInfo && (
        <Tabs
          activeKey={activeTab}
          aria-label="Subscription detail tabs"
          inset={{ default: 'insetNone' }}
          onSelect={(_event, key) => {
            setActiveTab(key);
            if (key === 'yaml') {
              trackEvent(MaaSEvents.MAAS_GOVERNANCE_YAML_VIEWED, {
                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                context: EventTrackingContext.DETAILS,
              } satisfies MaaSGovernanceYamlViewedProperties);
            }
          }}
        >
          <Tab
            eventKey="details"
            title={<TabTitleText>Details</TabTitleText>}
            aria-label="Subscription details tab"
            data-testid="subscription-details-tab"
          >
            <PageSection hasBodyWrapper={false} data-testid="subscription-details-page-section">
              <Stack hasGutter data-testid="subscription-details-cards">
                <StackItem data-testid="subscription-details-card">
                  <Card>
                    <CardBody>
                      <SubscriptionDetailsSection
                        subscription={subscriptionInfo.subscription}
                        modelRefs={viewModelRefSummaries(subscriptionInfo)}
                      />
                    </CardBody>
                  </Card>
                </StackItem>
                <StackItem data-testid="subscription-groups-card">
                  <Card>
                    <CardBody>
                      <SubscriptionGroupsSection
                        groups={subscriptionInfo.subscription.owner.groups}
                      />
                    </CardBody>
                  </Card>
                </StackItem>
                <StackItem data-testid="subscription-models-card">
                  <Card>
                    <CardBody>
                      <MaasModelsSection
                        modelRefSummaries={viewModelRefSummaries(subscriptionInfo)}
                        modelRefsWithRateLimits={subscriptionInfo.subscription.modelRefs}
                        tokenLimitsLabel="Token rate limit"
                        resourceType="subscription"
                      />
                    </CardBody>
                  </Card>
                </StackItem>
              </Stack>
            </PageSection>
          </Tab>
          <Tab
            eventKey="yaml"
            title={<TabTitleText>YAML</TabTitleText>}
            aria-label="YAML tab"
            data-testid="subscription-yaml-tab"
          >
            <MaaSGovernanceYamlTab resourceName={subscriptionName} resourceType="subscription" />
          </Tab>
        </Tabs>
      )}
    </ApplicationsPage>
  );
};

export default ViewSubscriptionPage;
