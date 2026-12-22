import * as React from 'react';
import { Button, Content, Flex, FlexItem, Grid, GridItem } from '@patternfly/react-core';
import { ExpandableRowContent, Table, Tbody, Tr, Td } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  ModelOverviewSubscription,
  ModelOverviewPolicy,
  ModelSubscriptionRef,
} from '~/app/types/subscriptions';
import { URL_PREFIX } from '~/app/utilities/const';
import { useGovernanceResourceAffectedModels } from '~/app/hooks/useGovernanceAffectedModels';
import PhaseLabel from '~/app/shared/Phase/PhaseLabel';
import { PhaseLabelLocation, PhaseResourceType } from '~/app/utilities/phaseLabelUtils';
import { formatTokenLimits } from '~/app/utilities/rateLimits';
import {
  getAuthPolicyViewUrl,
  getSubscriptionViewUrl,
} from '~/app/utilities/maasGovernanceNavigation';
import {
  EventTrackingResourceType,
  EventTrackingSource,
  MaaSEvents,
  MaaSGovernanceStatusPopoverViewedProperties,
  EventTrackingPopoverType,
  convertStringToPopoverViewedStatus,
  MaaSGovernanceGroupLabelSelectedProperties,
  MaaSSettingsDetailsViewedProperties,
} from '~/app/types/event-tracking';
import { hasHighlightedGroup } from './utils';
import GroupChips from './GroupChips';

/** Link state built from the section's return target so resource links return to the originating view. */
const buildLinkState = (returnTo: string) => ({
  returnTo,
  breadcrumbLabel: 'MaaS governance',
});

/** Counts rendered model-ref labels so colliding labels can be disambiguated with their namespace and name. */
const countModelRefLabels = (
  subscriptions: Array<{ modelRefs?: ModelSubscriptionRef[] }>,
): { byLabel: Map<string, number>; byLabelAndNamespace: Map<string, number> } => {
  const byLabel = new Map<string, number>();
  const byLabelAndNamespace = new Map<string, number>();
  subscriptions.forEach((sub) =>
    sub.modelRefs?.forEach((ref) => {
      const label = ref.displayName ?? ref.name;
      byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
      const pairKey = `${label}/${ref.namespace}`;
      byLabelAndNamespace.set(pairKey, (byLabelAndNamespace.get(pairKey) ?? 0) + 1);
    }),
  );
  return { byLabel, byLabelAndNamespace };
};

const toggleExpandedItem = (prev: Set<string>, name: string): Set<string> => {
  const next = new Set(prev);
  if (next.has(name)) {
    next.delete(name);
  } else {
    next.add(name);
  }
  return next;
};

const isEffectivelyExpanded = (
  name: string,
  groups: string[] | undefined,
  expanded: Set<string>,
  highlightedGroup: string | null,
): boolean => expanded.has(name) || hasHighlightedGroup(groups ?? [], highlightedGroup);

type ExpandableItemProps = {
  ariaLabel: string;
  name: string;
  displayName?: string;
  linkTo: string;
  linkState: { returnTo: string; breadcrumbLabel?: string };
  phase?: string;
  resourceType: PhaseResourceType;
  rowIndex: number;
  isExpanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  onLinkClick?: () => void;
  statusMessage?: string;
  reason?: string;
  isHighlighted: boolean;
  resourceUrl?: string;
  returnTo: string;
  status?: string;
  conditionType?: string;
  lastTransitionTime?: string;
};

const ExpandableItem: React.FC<ExpandableItemProps> = ({
  ariaLabel,
  name,
  displayName,
  linkTo,
  linkState,
  phase,
  resourceType,
  rowIndex,
  isExpanded,
  onToggle,
  children,
  onLinkClick,
  statusMessage,
  reason,
  isHighlighted,
  resourceUrl,
  returnTo,
  status,
  conditionType,
  lastTransitionTime,
}) => {
  const trackEvent = useTrackEvent();
  const instanceId = React.useId();
  const { affectedModels, overviewLoaded } = useGovernanceResourceAffectedModels(
    name,
    phase,
    resourceType,
  );

  return (
    <div
      style={{
        border: isHighlighted
          ? '2px solid var(--pf-t--global--border--color--brand--default)'
          : '1px solid var(--pf-t--global--border--color--default)',
        borderRadius: 'var(--pf-t--global--border--radius--medium)',
        marginBottom: 'var(--pf-t--global--spacer--sm)',
      }}
    >
      <Table aria-label={ariaLabel} borders={false} variant="compact">
        <Tbody isExpanded={isExpanded}>
          <Tr>
            <Td
              expand={{
                rowIndex,
                isExpanded,
                onToggle,
                // Every nested table restarts rowIndex at zero, and a resource
                // can appear in several group rows; the instance id keeps each
                // toggle's identity distinct across repeated resources
                expandId: `expandable-item-toggle-${resourceType}-${name}-${instanceId}`,
              }}
            />
            <Td>
              <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
                <FlexItem>
                  <Link
                    to={linkTo}
                    state={linkState}
                    className="pf-v6-u-font-weight-bold pf-v6-u-font-size-md"
                    onClick={onLinkClick}
                    data-testid="expandable-item-name"
                  >
                    {displayName ?? name}
                  </Link>
                </FlexItem>
                <FlexItem>
                  <PhaseLabel
                    phase={phase}
                    resourceType={resourceType}
                    statusMessage={statusMessage}
                    status={status}
                    conditionType={conditionType}
                    lastTransitionTime={lastTransitionTime}
                    reason={reason}
                    resourceName={displayName ?? name}
                    affectedModels={affectedModels}
                    overviewLoaded={overviewLoaded}
                    resourceUrl={resourceUrl}
                    returnTo={returnTo}
                    hideSubtext
                    onClick={() => {
                      trackEvent(MaaSEvents.MAAS_GOVERNANCE_STATUS_POPOVER_VIEWED, {
                        popoverType: EventTrackingPopoverType.STATUS,
                        status: convertStringToPopoverViewedStatus(phase),
                        location: PhaseLabelLocation.OVERVIEW,
                      } satisfies MaaSGovernanceStatusPopoverViewedProperties);
                    }}
                  />
                </FlexItem>
              </Flex>
            </Td>
          </Tr>
          <Tr isExpanded={isExpanded}>
            <Td colSpan={2}>
              <ExpandableRowContent>{children}</ExpandableRowContent>
            </Td>
          </Tr>
        </Tbody>
      </Table>
    </div>
  );
};

type SectionHeaderProps = {
  title: string;
  showToggle: boolean;
  allExpanded: boolean;
  onToggleAll: () => void;
  testId: string;
};

const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  showToggle,
  allExpanded,
  onToggleAll,
  testId,
}) => (
  <Flex
    justifyContent={{ default: 'justifyContentSpaceBetween' }}
    alignItems={{ default: 'alignItemsCenter' }}
    className="pf-v6-u-mb-sm"
  >
    <FlexItem>
      <Content>{title}</Content>
    </FlexItem>
    {showToggle && (
      <FlexItem>
        <Button
          variant="link"
          isInline
          onClick={onToggleAll}
          style={{ textDecoration: 'none' }}
          data-testid={testId}
        >
          {allExpanded ? 'Collapse all' : 'Expand all'}
        </Button>
      </FlexItem>
    )}
  </Flex>
);

type EmptyStateProps = {
  title: string;
  subtitle: string;
};

const SectionEmptyState: React.FC<EmptyStateProps> = ({ title, subtitle }) => (
  <div className="pf-v6-u-text-align-center pf-v6-u-mt-lg">
    <Content component="h4">{title}</Content>
    <Content component="p" className="pf-v6-u-mt-sm pf-v6-u-font-size-md">
      {subtitle}
    </Content>
  </div>
);

type ExpandedSubject = 'model' | 'group';

type SubscriptionsSectionProps = {
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  expandedSubs: Set<string>;
  onToggleSub: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
};

const SubscriptionsSection: React.FC<SubscriptionsSectionProps> = ({
  subscriptions,
  expandedSubs,
  onToggleSub,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
  onGroupSelect,
  subject,
}) => {
  const trackEvent = useTrackEvent();
  const allExpanded =
    subscriptions.length > 0 &&
    subscriptions.every((sub) =>
      isEffectivelyExpanded(sub.name, sub.groups, expandedSubs, highlightedGroup),
    );

  const modelRefLabelCounts = countModelRefLabels(subscriptions);

  return (
    <>
      <SectionHeader
        title="Subscriptions"
        showToggle={subscriptions.length > 1}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId="expand-all-subscriptions"
      />
      {subscriptions.length === 0 ? (
        <SectionEmptyState
          title="No subscriptions"
          subtitle={
            subject === 'group'
              ? 'To make the models in this group callable through the MaaS API gateway and to configure rate limits, add them to a subscription.'
              : 'To make this model callable through the MaaS API gateway and to configure rate limits, add this model to a subscription.'
          }
        />
      ) : (
        subscriptions.map((sub, index) => {
          const isHighlighted = hasHighlightedGroup(sub.groups ?? [], highlightedGroup);
          return (
            <ExpandableItem
              key={sub.name}
              ariaLabel={`Subscription ${sub.displayName ?? sub.name}`}
              name={sub.name}
              displayName={sub.displayName}
              linkTo={`${URL_PREFIX}/maas-governance/subscriptions/view/${sub.name}`}
              onLinkClick={() =>
                trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                  resourceType: EventTrackingResourceType.SUBSCRIPTION,
                  source: EventTrackingSource.OVERVIEW_MODEL,
                  resourceStatus: sub.phase ?? '',
                } satisfies MaaSSettingsDetailsViewedProperties)
              }
              linkState={buildLinkState(returnTo)}
              returnTo={returnTo}
              phase={sub.phase}
              resourceType={PhaseResourceType.SUBSCRIPTION}
              rowIndex={index}
              isExpanded={isEffectivelyExpanded(
                sub.name,
                sub.groups,
                expandedSubs,
                highlightedGroup,
              )}
              isHighlighted={isHighlighted}
              onToggle={() => onToggleSub(sub.name)}
              statusMessage={sub.statusMessage}
              reason={sub.reason}
              status={sub.status}
              conditionType={sub.conditionType}
              lastTransitionTime={sub.lastTransitionTime}
              resourceUrl={getSubscriptionViewUrl(sub.name)}
            >
              <Content className="pf-v6-u-mb-sm" data-testid="expandable-item-token-limits">
                <strong className="pf-v6-u-mr-md">Token rate limit</strong>
                {sub.modelRefs?.length
                  ? // Group rows carry per-model limits on their model refs
                    sub.modelRefs.map((ref) => {
                      const label = ref.displayName ?? ref.name;
                      // Disambiguate colliding labels: same label and namespace
                      // also appends the resource name, otherwise just the namespace
                      const text =
                        (modelRefLabelCounts.byLabelAndNamespace.get(`${label}/${ref.namespace}`) ??
                          0) > 1
                          ? `${label} (${ref.namespace}/${ref.name})`
                          : (modelRefLabelCounts.byLabel.get(label) ?? 0) > 1
                            ? `${label} (${ref.namespace})`
                            : label;
                      return (
                        <span key={`${ref.namespace}/${ref.name}`} className="pf-v6-u-mr-md">
                          {text}:{' '}
                          {ref.unlimited === true
                            ? 'Unlimited'
                            : formatTokenLimits(ref.tokenRateLimits)}
                        </span>
                      );
                    })
                  : sub.unlimited === true
                    ? 'Unlimited'
                    : formatTokenLimits(sub.tokenRateLimits ?? [])}
              </Content>
              <GroupChips
                groups={sub.groups ?? []}
                highlightedGroup={highlightedGroup}
                setHighlightedGroup={setHighlightedGroup}
                onGroupSelect={onGroupSelect}
              />
            </ExpandableItem>
          );
        })
      )}
    </>
  );
};

type PoliciesSectionProps = {
  policies: ModelOverviewPolicy[];
  expandedPolicies: Set<string>;
  onTogglePolicy: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
};

const PoliciesSection: React.FC<PoliciesSectionProps> = ({
  policies,
  expandedPolicies,
  onTogglePolicy,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
  onGroupSelect,
  subject,
}) => {
  const trackEvent = useTrackEvent();
  const allExpanded =
    policies.length > 0 &&
    policies.every((policy) =>
      isEffectivelyExpanded(policy.name, policy.groups, expandedPolicies, highlightedGroup),
    );

  return (
    <>
      <SectionHeader
        title="Authorization policies"
        showToggle={policies.length > 1}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId="expand-all-policies"
      />
      {policies.length === 0 ? (
        <SectionEmptyState
          title="No authorization policies"
          subtitle={
            subject === 'group'
              ? 'To authorize users to access the models in this group, create and assign an authorization policy.'
              : 'To authorize users to access this model, create and assign an authorization policy.'
          }
        />
      ) : (
        policies.map((policy, index) => {
          const isHighlighted = hasHighlightedGroup(policy.groups ?? [], highlightedGroup);
          return (
            <ExpandableItem
              key={policy.name}
              ariaLabel={`Policy ${policy.displayName ?? policy.name}`}
              name={policy.name}
              displayName={policy.displayName}
              linkTo={`${URL_PREFIX}/maas-governance/auth-policies/view/${policy.name}`}
              onLinkClick={() =>
                trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                  resourceType: EventTrackingResourceType.AUTHPOLICY,
                  source: EventTrackingSource.OVERVIEW_MODEL,
                  resourceStatus: policy.phase ?? '',
                } satisfies MaaSSettingsDetailsViewedProperties)
              }
              linkState={buildLinkState(returnTo)}
              phase={policy.phase}
              resourceType={PhaseResourceType.AUTHPOLICY}
              rowIndex={index}
              resourceUrl={getAuthPolicyViewUrl(policy.name)}
              returnTo={returnTo}
              isExpanded={isEffectivelyExpanded(
                policy.name,
                policy.groups,
                expandedPolicies,
                highlightedGroup,
              )}
              isHighlighted={isHighlighted}
              onToggle={() => onTogglePolicy(policy.name)}
              statusMessage={policy.statusMessage}
              reason={policy.reason}
              status={policy.status}
              conditionType={policy.conditionType}
              lastTransitionTime={policy.lastTransitionTime}
            >
              <GroupChips
                groups={policy.groups ?? []}
                highlightedGroup={highlightedGroup}
                setHighlightedGroup={setHighlightedGroup}
                onGroupSelect={onGroupSelect}
              />
            </ExpandableItem>
          );
        })
      )}
    </>
  );
};

type ExpandedModelContentProps = {
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  policies: ModelOverviewPolicy[];
  returnTo: string;
  subject?: ExpandedSubject;
};

const ExpandedModelContent: React.FC<ExpandedModelContentProps> = ({
  subscriptions,
  policies,
  returnTo,
  subject = 'model',
}) => {
  const trackEvent = useTrackEvent();
  const [expandedSubs, setExpandedSubs] = React.useState<Set<string>>(new Set());
  const [expandedPolicies, setExpandedPolicies] = React.useState<Set<string>>(new Set());
  const [highlightedGroup, setHighlightedGroup] = React.useState<string | null>(null);

  const toggleSub = React.useCallback(
    (name: string) => setExpandedSubs((prev) => toggleExpandedItem(prev, name)),
    [],
  );
  const togglePolicy = React.useCallback(
    (name: string) => setExpandedPolicies((prev) => toggleExpandedItem(prev, name)),
    [],
  );

  const onGroupSelect = React.useCallback(
    (group: string) => {
      trackEvent(MaaSEvents.MAAS_GOVERNANCE_GROUP_LABEL_SELECTED, {
        subsCountPerModel: subscriptions.length,
        policyCountPerModel: policies.length,
        subsCountWithSelectedGroup: subscriptions.filter((sub) =>
          (sub.groups ?? []).includes(group),
        ).length,
        policyCountWithSelectedGroup: policies.filter((policy) =>
          (policy.groups ?? []).includes(group),
        ).length,
      } satisfies MaaSGovernanceGroupLabelSelectedProperties);
    },
    [subscriptions, policies, trackEvent],
  );

  const toggleAllSubs = React.useCallback(() => {
    const allExpanded =
      subscriptions.length > 0 &&
      subscriptions.every((sub) =>
        isEffectivelyExpanded(sub.name, sub.groups, expandedSubs, highlightedGroup),
      );
    if (allExpanded) {
      setExpandedSubs(new Set());
      setHighlightedGroup(null);
    } else {
      setExpandedSubs(new Set(subscriptions.map((s) => s.name)));
    }
  }, [subscriptions, expandedSubs, highlightedGroup]);

  const toggleAllPolicies = React.useCallback(() => {
    const allExpanded =
      policies.length > 0 &&
      policies.every((policy) =>
        isEffectivelyExpanded(policy.name, policy.groups, expandedPolicies, highlightedGroup),
      );
    if (allExpanded) {
      setExpandedPolicies(new Set());
      setHighlightedGroup(null);
    } else {
      setExpandedPolicies(new Set(policies.map((p) => p.name)));
    }
  }, [policies, expandedPolicies, highlightedGroup]);

  return (
    <Grid hasGutter>
      <GridItem
        span={6}
        style={{
          borderRight: '1px solid var(--pf-t--global--border--color--default)',
          paddingRight: 'var(--pf-t--global--spacer--lg)',
        }}
      >
        <SubscriptionsSection
          subscriptions={subscriptions}
          expandedSubs={expandedSubs}
          onToggleSub={toggleSub}
          onToggleAll={toggleAllSubs}
          highlightedGroup={highlightedGroup}
          setHighlightedGroup={setHighlightedGroup}
          returnTo={returnTo}
          onGroupSelect={onGroupSelect}
          subject={subject}
        />
      </GridItem>
      <GridItem span={6}>
        <PoliciesSection
          policies={policies}
          expandedPolicies={expandedPolicies}
          onTogglePolicy={togglePolicy}
          onToggleAll={toggleAllPolicies}
          highlightedGroup={highlightedGroup}
          setHighlightedGroup={setHighlightedGroup}
          returnTo={returnTo}
          onGroupSelect={onGroupSelect}
          subject={subject}
        />
      </GridItem>
    </Grid>
  );
};

export default ExpandedModelContent;
