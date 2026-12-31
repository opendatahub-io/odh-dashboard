import * as React from 'react';
import {
  Button,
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
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { MaaSModelRefSummary, MaaSSubscription } from '~/app/types/subscriptions';
import { hasInternalModelKind } from '~/app/utilities/subscriptions';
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
import InferencePriorityStatusModal from './InferencePriorityStatusModal';

type SubscriptionDetailsSectionProps = {
  subscription: MaaSSubscription;
  modelRefs: MaaSModelRefSummary[];
  /** Read-only viewers omit the Status field. Defaults to true. */
  showStatus?: boolean;
};

const SubscriptionDetailsSection: React.FC<SubscriptionDetailsSectionProps> = ({
  subscription,
  modelRefs,
  showStatus = true,
}) => {
  const trackEvent = useTrackEvent();
  const isInferencePriorityFieldEnabled = useIsAreaAvailable(
    SupportedArea.INFERENCE_PRIORITY_FIELD,
  ).status;
  const hasInternalModel = hasInternalModelKind(modelRefs);
  const showInferencePriority = hasInternalModel && isInferencePriorityFieldEnabled;
  const [showInferencePriorityStatus, setShowInferencePriorityStatus] = React.useState(false);
  return (
    <Stack hasGutter data-testid="subscription-details-section">
      <StackItem>
        <Title headingLevel="h2" size="xl">
          Subscription details
        </Title>
      </StackItem>
      <StackItem>
        <Grid hasGutter data-testid="subscription-details-grid">
          <GridItem span={12} sm={12} md={6} lg={6} data-testid="subscription-details-left-column">
            <DescriptionList isCompact isHorizontal data-testid="subscription-details-left-list">
              <DescriptionListGroup>
                <DescriptionListTerm>Name</DescriptionListTerm>
                <DescriptionListDescription>
                  {subscription.displayName?.trim() || subscription.name}
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Resource name</DescriptionListTerm>
                <DescriptionListDescription>{subscription.name}</DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Description</DescriptionListTerm>
                <DescriptionListDescription>
                  {subscription.description ?? '—'}
                </DescriptionListDescription>
              </DescriptionListGroup>
            </DescriptionList>
          </GridItem>
          <GridItem span={12} sm={12} md={6} lg={6} data-testid="subscription-details-right-column">
            <DescriptionList isCompact isHorizontal data-testid="subscription-details-right-list">
              {showStatus ? (
                <DescriptionListGroup>
                  <DescriptionListTerm>Status</DescriptionListTerm>
                  <DescriptionListDescription data-testid="subscription-phase">
                    <PhaseLabel
                      phase={subscription.phase}
                      statusMessage={subscription.statusMessage}
                      reason={subscription.reason}
                      status={subscription.status}
                      conditionType={subscription.conditionType}
                      lastTransitionTime={subscription.lastTransitionTime}
                      resourceType={PhaseResourceType.SUBSCRIPTION}
                      resourceName={subscription.displayName ?? subscription.name}
                      affectedModels={getAffectedModels(modelRefs)}
                      onClick={() => {
                        trackEvent(MaaSEvents.MAAS_GOVERNANCE_STATUS_POPOVER_VIEWED, {
                          popoverType: EventTrackingPopoverType.STATUS,
                          status: convertStringToPopoverViewedStatus(subscription.phase),
                          location: PhaseLabelLocation.DETAIL_PAGE,
                        } satisfies MaaSGovernanceStatusPopoverViewedProperties);
                      }}
                    />
                  </DescriptionListDescription>
                </DescriptionListGroup>
              ) : null}
              {showInferencePriority ? (
                <DescriptionListGroup>
                  <DescriptionListTerm>Inference priority</DescriptionListTerm>
                  <DescriptionListDescription>
                    <Stack>
                      <StackItem>{subscription.inferencePriority ?? '0'}</StackItem>
                      <StackItem>
                        <Button
                          variant="link"
                          isInline
                          onClick={() => setShowInferencePriorityStatus(true)}
                          data-testid="subscription-inference-priority-view-more-details"
                        >
                          View more details
                        </Button>
                      </StackItem>
                    </Stack>
                  </DescriptionListDescription>
                </DescriptionListGroup>
              ) : null}
              <DescriptionListGroup>
                <DescriptionListTerm>Created</DescriptionListTerm>
                <DescriptionListDescription>
                  {subscription.creationTimestamp ? (
                    <Timestamp
                      date={new Date(subscription.creationTimestamp)}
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
      {showInferencePriority && showInferencePriorityStatus ? (
        <InferencePriorityStatusModal
          subscription={subscription}
          modelRefs={modelRefs}
          onClose={() => setShowInferencePriorityStatus(false)}
        />
      ) : null}
    </Stack>
  );
};

export default SubscriptionDetailsSection;
