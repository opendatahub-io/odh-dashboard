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
import { useGetPolicyInfo } from '~/app/hooks/useGetPolicyInfo';
import { MaaSAuthPolicy, MaaSModelRefSummary } from '~/app/types/subscriptions';
import { PolicyInfoResponse } from '~/app/types/auth-policies';
import {
  getAuthPolicyEditUrl,
  getBackUrl,
  getBreadcrumbLabelFromState,
  getSectionUrl,
} from '~/app/utilities/maasGovernanceNavigation';
import MaasModelsSection from '~/app/shared/MaasModelsSection';
import {
  EventTrackingResourceType,
  EventTrackingSource,
  EventTrackingEditSource,
  MaaSEvents,
  EventTrackingContext,
  MaaSResourceDeletedProperties,
  MaaSGovernanceYamlViewedProperties,
} from '~/app/types/event-tracking';
import { modelRefsToSummaries } from '~/app/utilities/authpolicies';
import MaaSGovernanceYamlTab from '~/app/pages/maas-governance/MaaSGovernanceYamlTab';
import DeleteAuthPolicyModal from './DeleteAuthPolicyModal';
import PolicyDetailsSection from './viewAuthPolicy/PolicyDetailsSection';
import PolicyGroupsSection from './viewAuthPolicy/PolicyGroupsSection';

type PolicyActionsProps = {
  policy: MaaSAuthPolicy;
  returnTo?: string;
};

const viewModelRefSummaries = (info: PolicyInfoResponse): MaaSModelRefSummary[] =>
  modelRefsToSummaries(
    Array.isArray(info.policy.modelRefs) ? info.policy.modelRefs : [],
    Array.isArray(info.modelRefs) ? info.modelRefs : [],
  );

const PolicyActions: React.FC<PolicyActionsProps> = ({ policy, returnTo }) => {
  const navigate = useNavigate();
  const trackEvent = useTrackEvent();
  const [isDeleteOpen, setIsDeleteOpen] = React.useState(false);
  const backUrl = returnTo ?? getSectionUrl('auth-policies');
  const navState = returnTo
    ? { state: { returnTo, editSource: EventTrackingEditSource.DETAIL_KEBAB } }
    : undefined;

  return (
    <>
      <SimpleMenuActions
        testId="policy-actions-toggle"
        dropdownItems={[
          {
            key: 'edit',
            label: 'Edit',
            onClick: () => navigate(getAuthPolicyEditUrl(policy.name), navState),
            isDisabled: !!policy.deletionTimestamp,
          },
          { isSpacer: true },
          {
            key: 'delete',
            label: 'Delete',
            onClick: () => setIsDeleteOpen(true),
            isDisabled: !!policy.deletionTimestamp,
          },
        ]}
      />
      {isDeleteOpen && (
        <DeleteAuthPolicyModal
          authPolicy={policy}
          onClose={(deleted) => {
            setIsDeleteOpen(false);
            if (deleted) {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.AUTHPOLICY,
                source: EventTrackingSource.DETAIL_KEBAB,
                resourceStatus: policy.phase ?? '',
                outcome: TrackingOutcome.submit,
              } satisfies MaaSResourceDeletedProperties);
              navigate(backUrl);
            } else {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.AUTHPOLICY,
                source: EventTrackingSource.DETAIL_KEBAB,
                resourceStatus: policy.phase ?? '',
                outcome: TrackingOutcome.cancel,
              } satisfies MaaSResourceDeletedProperties);
            }
          }}
        />
      )}
    </>
  );
};

const ViewAuthPoliciesPage: React.FC = () => {
  const { authPolicyName = '' } = useParams<{ authPolicyName: string }>();
  const location = useLocation();
  const trackEvent = useTrackEvent();
  const [activeTab, setActiveTab] = React.useState<string | number>('details');
  const [policyInfo, loaded, loadError] = useGetPolicyInfo(authPolicyName);

  const backUrl = getBackUrl(location.state, 'auth-policies');
  const breadcrumbLabel = getBreadcrumbLabelFromState(location.state) ?? 'Authorization policies';

  const breadcrumb = (
    <Breadcrumb>
      <BreadcrumbItem>
        <Link to={backUrl} data-testid="breadcrumb-policies-link">
          {breadcrumbLabel}
        </Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>{policyInfo?.policy.displayName ?? authPolicyName}</BreadcrumbItem>
    </Breadcrumb>
  );

  return (
    <ApplicationsPage
      title={policyInfo?.policy.displayName ?? authPolicyName}
      breadcrumb={breadcrumb}
      headerAction={policyInfo && <PolicyActions policy={policyInfo.policy} returnTo={backUrl} />}
      empty={false}
      loaded={loaded || !!loadError}
      loadError={loadError}
      errorMessage="Unable to load policy details."
    >
      {loaded && policyInfo && (
        <Tabs
          activeKey={activeTab}
          aria-label="Policy detail tabs"
          inset={{ default: 'insetNone' }}
          onSelect={(_event, key) => {
            setActiveTab(key);
            if (key === 'yaml') {
              trackEvent(MaaSEvents.MAAS_GOVERNANCE_YAML_VIEWED, {
                resourceType: EventTrackingResourceType.AUTHPOLICY,
                context: EventTrackingContext.DETAILS,
              } satisfies MaaSGovernanceYamlViewedProperties);
            }
          }}
        >
          <Tab
            eventKey="details"
            title={<TabTitleText>Details</TabTitleText>}
            aria-label="Policy details tab"
            data-testid="policy-details-tab"
          >
            <PageSection hasBodyWrapper={false} data-testid="policy-details-page-section">
              <Stack hasGutter data-testid="policy-details-cards">
                <StackItem data-testid="policy-details-card">
                  <Card>
                    <CardBody>
                      <PolicyDetailsSection
                        policy={policyInfo.policy}
                        modelRefs={viewModelRefSummaries(policyInfo)}
                      />
                    </CardBody>
                  </Card>
                </StackItem>
                <StackItem data-testid="policy-groups-card">
                  <Card>
                    <CardBody>
                      <PolicyGroupsSection groups={policyInfo.policy.subjects.groups ?? []} />
                    </CardBody>
                  </Card>
                </StackItem>
                <StackItem data-testid="policy-models-card">
                  <Card>
                    <CardBody>
                      <MaasModelsSection
                        modelRefSummaries={viewModelRefSummaries(policyInfo)}
                        hideColumns={['tokenLimits', 'status']}
                        resourceType="authorization policy"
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
            data-testid="policy-yaml-tab"
          >
            <MaaSGovernanceYamlTab
              resourceName={authPolicyName}
              resourceType="authorizationpolicy"
            />
          </Tab>
        </Tabs>
      )}
    </ApplicationsPage>
  );
};

export default ViewAuthPoliciesPage;
