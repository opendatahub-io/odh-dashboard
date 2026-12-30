import * as React from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Grid,
  GridItem,
  Stack,
  StackItem,
  Timestamp,
  Title,
} from '@patternfly/react-core';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { MaaSAuthPolicy, MaaSModelRefSummary } from '~/app/types/subscriptions';
import PhaseLabel from '~/app/shared/Phase/PhaseLabel';
import {
  getAffectedModels,
  PhaseLabelLocation,
  PhaseResourceType,
} from '~/app/utilities/phaseLabelUtils';
import {
  EventTrackingPopoverType,
  MaaSEvents,
  MaaSGovernanceStatusPopoverViewedProperties,
  convertStringToPopoverViewedStatus,
} from '~/app/types/event-tracking';

type PolicyDetailsSectionProps = {
  policy: MaaSAuthPolicy;
  modelRefs: MaaSModelRefSummary[];
};

const PolicyDetailsSection: React.FC<PolicyDetailsSectionProps> = ({ policy, modelRefs }) => {
  const trackEvent = useTrackEvent();
  return (
    <Stack hasGutter data-testid="policy-details-section">
      <StackItem>
        <Title headingLevel="h2" size="xl">
          Authorization policy details
        </Title>
      </StackItem>
      <StackItem>
        <Grid hasGutter data-testid="policy-details-grid">
          <GridItem span={12} sm={12} md={6} lg={6} data-testid="policy-details-left-column">
            <DescriptionList isCompact isHorizontal data-testid="policy-details-left-list">
              <DescriptionListGroup>
                <DescriptionListTerm>Name</DescriptionListTerm>
                <DescriptionListDescription>
                  {policy.displayName ?? policy.name}
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Resource name</DescriptionListTerm>
                <DescriptionListDescription>{policy.name}</DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Description</DescriptionListTerm>
                <DescriptionListDescription>{policy.description ?? '—'}</DescriptionListDescription>
              </DescriptionListGroup>
            </DescriptionList>
          </GridItem>
          <GridItem span={12} sm={12} md={6} lg={6} data-testid="policy-details-right-column">
            <DescriptionList isCompact isHorizontal data-testid="policy-details-right-list">
              <DescriptionListGroup>
                <DescriptionListTerm>Status</DescriptionListTerm>
                <DescriptionListDescription data-testid="policy-phase">
                  <PhaseLabel
                    phase={policy.phase}
                    statusMessage={policy.statusMessage}
                    reason={policy.reason}
                    status={policy.status}
                    conditionType={policy.conditionType}
                    lastTransitionTime={policy.lastTransitionTime}
                    resourceType={PhaseResourceType.AUTHPOLICY}
                    resourceName={policy.displayName ?? policy.name}
                    affectedModels={getAffectedModels(modelRefs)}
                    onClick={() => {
                      trackEvent(MaaSEvents.MAAS_GOVERNANCE_STATUS_POPOVER_VIEWED, {
                        popoverType: EventTrackingPopoverType.STATUS,
                        status: convertStringToPopoverViewedStatus(policy.phase),
                        location: PhaseLabelLocation.DETAIL_PAGE,
                      } satisfies MaaSGovernanceStatusPopoverViewedProperties);
                    }}
                  />
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Created</DescriptionListTerm>
                <DescriptionListDescription>
                  {policy.creationTimestamp &&
                  !Number.isNaN(Date.parse(policy.creationTimestamp)) ? (
                    <Timestamp
                      date={new Date(policy.creationTimestamp)}
                      dateFormat="long"
                      timeFormat="short"
                      is12Hour
                    />
                  ) : (
                    '—'
                  )}
                </DescriptionListDescription>
              </DescriptionListGroup>
            </DescriptionList>
          </GridItem>
        </Grid>
      </StackItem>
    </Stack>
  );
};

export default PolicyDetailsSection;
