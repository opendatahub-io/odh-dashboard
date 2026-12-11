import * as React from 'react';
import {
  Button,
  Content,
  DataList,
  DataListCell,
  DataListContent,
  DataListItem,
  DataListItemCells,
  DataListItemRow,
  DataListToggle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Divider,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  Label,
  MenuToggle,
  Title,
} from '@patternfly/react-core';
import {
  EllipsisVIcon,
  RhMicronsCaretDownIcon,
  RhMicronsCaretUpIcon,
} from '@patternfly/react-icons';
import { ActionsColumn } from '@patternfly/react-table';
import { Link, useNavigate } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useMaaSGovernanceAccessReview } from '~/app/hooks/useMaaSGovernanceAccessReview';
import {
  ModelOverviewSubscription,
  ModelOverviewPolicy,
  ModelSubscriptionRef,
} from '~/app/types/subscriptions';
import { URL_PREFIX } from '~/app/utilities/const';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import { formatTokenLimits } from '~/app/utilities/rateLimits';
import {
  getAuthPolicyEditUrl,
  getAuthPolicyViewUrl,
  getSubscriptionEditUrl,
  getSubscriptionViewUrl,
} from '~/app/utilities/maasGovernanceNavigation';
import {
  EventTrackingResourceType,
  EventTrackingSource,
  MaaSEvents,
  MaaSGovernanceGroupLabelSelectedProperties,
  MaaSSettingsDetailsViewedProperties,
  MaaSResourceDeletedProperties,
  EventTrackingEditSource,
  EventTrackingPopoverType,
  MaaSGovernanceStatusPopoverViewedProperties,
  convertStringToPopoverViewedStatus,
} from '~/app/types/event-tracking';
import DeleteSubscriptionModal from '~/app/pages/subscriptions/DeleteSubscriptionModal';
import DeleteAuthPolicyModal from '~/app/pages/auth-policies/DeleteAuthPolicyModal';
import PhaseLabel from '~/app/shared/Phase/PhaseLabel';
import { PhaseLabelLocation, PhaseResourceType } from '~/app/utilities/phaseLabelUtils';
import { useGovernanceResourceAffectedModels } from '~/app/hooks/useGovernanceAffectedModels';
import { hasHighlightedGroup } from './utils';

const buildLinkState = (returnTo: string) => ({
  returnTo,
  breadcrumbLabel: 'MaaS governance',
});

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

type EntryActionsProps = {
  testId: string;
  actionToggleId: string;
  resource: 'maassubscriptions' | 'maasauthpolicies';
  name: string;
  namespace: string;
  isDisabled?: boolean;
  shouldRunCheck: boolean;
  onViewDetails: () => void;
  onEdit: () => void;
  onDelete: () => void;
};

const EntryActions: React.FC<EntryActionsProps> = ({
  testId,
  actionToggleId,
  resource,
  name,
  namespace,
  isDisabled,
  shouldRunCheck,
  onViewDetails,
  onEdit,
  onDelete,
}) => {
  const [updateAllowed] = useMaaSGovernanceAccessReview(
    {
      group: 'maas.opendatahub.io',
      resource,
      name,
      namespace,
      verb: 'update',
    },
    shouldRunCheck,
  );
  const [deleteAllowed] = useMaaSGovernanceAccessReview(
    {
      group: 'maas.opendatahub.io',
      resource,
      name,
      namespace,
      verb: 'delete',
    },
    shouldRunCheck,
  );

  const items = [
    { title: 'View details', onClick: onViewDetails },
    ...(updateAllowed ? [{ title: 'Edit', onClick: onEdit, isDisabled }] : []),
    ...(deleteAllowed
      ? [{ isSeparator: true }, { title: 'Delete', onClick: onDelete, isDisabled }]
      : []),
  ];

  return (
    <span data-testid={testId}>
      <ActionsColumn
        items={items}
        actionsToggle={({ onToggle, isOpen, isDisabled: toggleDisabled, toggleRef }) => (
          <MenuToggle
            id={actionToggleId}
            ref={toggleRef}
            variant="plain"
            size="sm"
            aria-label="Actions"
            onClick={onToggle}
            isExpanded={isOpen}
            isDisabled={toggleDisabled}
            icon={<EllipsisVIcon />}
          />
        )}
      />
    </span>
  );
};

type SectionHeaderProps = {
  modelId: string;
  section: 'subscriptions' | 'policies';
  title: string;
  showToggle: boolean;
  allExpanded: boolean;
  onToggleAll: () => void;
};

const SectionHeader: React.FC<SectionHeaderProps> = ({
  modelId,
  section,
  title,
  showToggle,
  allExpanded,
  onToggleAll,
}) => (
  <Flex
    id={`variation-v3-${section}-header-${modelId}`}
    className="pf-m-align-items-center pf-m-gap-md pf-v6-u-mb-sm"
  >
    {showToggle && (
      <Button
        id={`variation-v3-${section}-expand-toggle-${modelId}`}
        data-testid={`variation-v3-${section}-expand-toggle-${modelId}`}
        variant="plain"
        aria-label={allExpanded ? 'Collapse all' : 'Expand all'}
        aria-expanded={allExpanded}
        className={`pf-v6-u-ml-md${allExpanded ? ' pf-m-expanded' : ''}`}
        onClick={onToggleAll}
        icon={
          <div className="pf-v6-c-table__toggle-icon">
            {allExpanded ? <RhMicronsCaretUpIcon /> : <RhMicronsCaretDownIcon />}
          </div>
        }
      />
    )}
    <Title
      id={`variation-v3-${section}-title-${modelId}`}
      headingLevel="h4"
      size="md"
      className="pf-v6-u-font-size-sm pf-v6-u-m-0 pf-v6-u-pt-xs pf-v6-u-pb-xs"
    >
      {title}
    </Title>
  </Flex>
);

type GroupChipsProps = {
  modelId: string;
  entryIndex: number;
  entryType: 'subscription' | 'policy';
  groups: string[];
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  onGroupSelect: (group: string) => void;
};

const GroupChips: React.FC<GroupChipsProps> = ({
  modelId,
  entryIndex,
  entryType,
  groups,
  highlightedGroup,
  setHighlightedGroup,
  onGroupSelect,
}) => (
  <Flex
    id={`variation-v3-groups-flex-${modelId}-${entryType}-${entryIndex}`}
    gap={{ default: 'gapSm' }}
    flexWrap={{ default: 'wrap' }}
    alignItems={{ default: 'alignItemsCenter' }}
  >
    {groups.map((group, groupIndex) => (
      <FlexItem
        key={group}
        id={`variation-v3-group-item-${modelId}-${entryType}-${entryIndex}-${groupIndex}`}
      >
        <Label
          id={`variation-v3-group-chip-${modelId}-${entryType}-${entryIndex}-${groupIndex}`}
          data-testid={`odh-governance-group-chip-${group}`}
          isCompact
          color={highlightedGroup === group ? 'blue' : 'grey'}
          onClick={() => {
            const isDeselecting = highlightedGroup === group;
            setHighlightedGroup(isDeselecting ? null : group);
            if (!isDeselecting) {
              onGroupSelect(group);
            }
          }}
        >
          {group}
        </Label>
      </FlexItem>
    ))}
  </Flex>
);

type ExpandedSubject = 'model' | 'group';

type SubscriptionsSectionProps = {
  modelId: string;
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  expandedSubs: Set<string>;
  onToggleSub: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
  setDeleteSubscription: (subscription: ModelOverviewSubscription) => void;
};

const SubscriptionPhaseLabel: React.FC<{
  subscription: ModelOverviewSubscription;
  returnTo: string;
}> = ({ subscription, returnTo }) => {
  const { affectedModels, overviewLoaded } = useGovernanceResourceAffectedModels(
    subscription.name,
    subscription.phase,
    PhaseResourceType.SUBSCRIPTION,
  );
  const trackEvent = useTrackEvent();
  return (
    <PhaseLabel
      phase={subscription.phase}
      resourceType={PhaseResourceType.SUBSCRIPTION}
      statusMessage={subscription.statusMessage}
      reason={subscription.reason}
      status={subscription.status}
      conditionType={subscription.conditionType}
      lastTransitionTime={subscription.lastTransitionTime}
      resourceName={subscription.displayName ?? subscription.name}
      resourceUrl={getSubscriptionViewUrl(subscription.name)}
      returnTo={returnTo}
      affectedModels={affectedModels}
      overviewLoaded={overviewLoaded}
      hideSubtext
      onClick={() => {
        trackEvent(MaaSEvents.MAAS_GOVERNANCE_STATUS_POPOVER_VIEWED, {
          popoverType: EventTrackingPopoverType.STATUS,
          status: convertStringToPopoverViewedStatus(subscription.phase),
          location: PhaseLabelLocation.OVERVIEW,
        } satisfies MaaSGovernanceStatusPopoverViewedProperties);
      }}
    />
  );
};

const PolicyPhaseLabel: React.FC<{ policy: ModelOverviewPolicy; returnTo: string }> = ({
  policy,
  returnTo,
}) => {
  const { affectedModels, overviewLoaded } = useGovernanceResourceAffectedModels(
    policy.name,
    policy.phase,
    PhaseResourceType.AUTHPOLICY,
  );
  const trackEvent = useTrackEvent();
  return (
    <PhaseLabel
      phase={policy.phase}
      resourceType={PhaseResourceType.AUTHPOLICY}
      statusMessage={policy.statusMessage}
      reason={policy.reason}
      status={policy.status}
      conditionType={policy.conditionType}
      lastTransitionTime={policy.lastTransitionTime}
      resourceName={policy.displayName ?? policy.name}
      resourceUrl={getAuthPolicyViewUrl(policy.name)}
      returnTo={returnTo}
      affectedModels={affectedModels}
      overviewLoaded={overviewLoaded}
      hideSubtext
      onClick={() => {
        trackEvent(MaaSEvents.MAAS_GOVERNANCE_STATUS_POPOVER_VIEWED, {
          popoverType: EventTrackingPopoverType.STATUS,
          status: convertStringToPopoverViewedStatus(policy.phase),
          location: PhaseLabelLocation.OVERVIEW,
        } satisfies MaaSGovernanceStatusPopoverViewedProperties);
      }}
    />
  );
};

const SubscriptionsSection: React.FC<SubscriptionsSectionProps> = ({
  modelId,
  subscriptions,
  expandedSubs,
  onToggleSub,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
  shouldRunCheck,
  onGroupSelect,
  subject,
  setDeleteSubscription,
}) => {
  const navigate = useNavigate();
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
        modelId={modelId}
        section="subscriptions"
        title="Subscriptions"
        showToggle={subscriptions.length > 0}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
      />
      {subscriptions.length === 0 ? (
        <Content
          component="p"
          id={`variation-v3-section-empty-subscriptions-${modelId}`}
          className="pf-v6-u-font-size-sm"
        >
          {subject === 'group'
            ? 'To make the models in this group callable through the MaaS API gateway and to configure rate limits, add them to a subscription.'
            : 'To make this model callable through the MaaS API gateway and to configure rate limits, add this model to a subscription.'}
        </Content>
      ) : (
        <DataList
          id={`variation-v3-list-subscriptions-${modelId}`}
          aria-label={`Subscriptions for ${modelId}`}
          isCompact
          data-testid="subscriptions-datalist"
          style={{ backgroundColor: 'transparent' }}
        >
          {subscriptions.map((sub, index) => {
            const isExpanded = isEffectivelyExpanded(
              sub.name,
              sub.groups,
              expandedSubs,
              highlightedGroup,
            );
            const headingId = `variation-v3-heading-${modelId}-subscription-${index}`;
            const contentId = `variation-v3-content-${modelId}-subscription-${index}`;
            const actionToggleId = `variation-v3-actions-menu-${modelId}-subscription-${index}-toggle`;
            const subscriptionTokenLimits =
              sub.unlimited === true ? 'Unlimited' : formatTokenLimits(sub.tokenRateLimits ?? []);
            const displayTokenLimits = subscriptionTokenLimits || '—';

            return (
              <DataListItem
                key={sub.name}
                id={`variation-v3-item-${modelId}-subscription-${index}`}
                data-testid={`variation-v3-item-${modelId}-subscription-${index}`}
                isExpanded={isExpanded}
                aria-labelledby={headingId}
                style={{ backgroundColor: 'transparent' }}
              >
                <DataListItemRow
                  id={`variation-v3-row-${modelId}-subscription-${index}`}
                  style={{ backgroundColor: 'transparent' }}
                >
                  <DataListToggle
                    id={`variation-v3-toggle-${modelId}-subscription-${index}`}
                    rowid={`${modelId}-subscription-${index}`}
                    isExpanded={isExpanded}
                    aria-controls={contentId}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${sub.displayName ?? sub.name}`}
                    onClick={() => onToggleSub(sub.name)}
                  />
                  <DataListItemCells
                    rowid={`${modelId}-subscription-${index}`}
                    dataListCells={
                      <>
                        <DataListCell>
                          <Link
                            id={headingId}
                            to={`${URL_PREFIX}/maas-governance/subscriptions/view/${sub.name}`}
                            state={buildLinkState(returnTo)}
                            className="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                            onClick={() =>
                              trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                                source: EventTrackingSource.OVERVIEW_MODEL,
                                resourceStatus: sub.phase ?? '',
                              } satisfies MaaSSettingsDetailsViewedProperties)
                            }
                            data-testid="expandable-item-name"
                          >
                            <strong>{sub.displayName ?? sub.name}</strong>
                          </Link>
                        </DataListCell>
                        <DataListCell isFilled={false}>
                          <SubscriptionPhaseLabel subscription={sub} returnTo={returnTo} />
                        </DataListCell>
                        <DataListCell isFilled={false} className="pf-v6-c-data-list__item-action">
                          <EntryActions
                            testId={`overview-subscription-actions-${sub.name}`}
                            actionToggleId={actionToggleId}
                            resource="maassubscriptions"
                            name={sub.name}
                            namespace={sub.namespace}
                            isDisabled={!!sub.deletionTimestamp}
                            shouldRunCheck={shouldRunCheck}
                            onViewDetails={() => {
                              trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                                source: EventTrackingSource.OVERVIEW_MODEL,
                                resourceStatus: sub.phase ?? '',
                              } satisfies MaaSSettingsDetailsViewedProperties);
                              navigate(getSubscriptionViewUrl(sub.name), {
                                state: buildLinkState(returnTo),
                              });
                            }}
                            onEdit={() =>
                              navigate(getSubscriptionEditUrl(sub.name), {
                                state: {
                                  ...buildLinkState(returnTo),
                                  editSource: EventTrackingEditSource.LIST_KEBAB,
                                },
                              })
                            }
                            onDelete={() => setDeleteSubscription(sub)}
                          />
                        </DataListCell>
                      </>
                    }
                  />
                </DataListItemRow>
                <DataListContent
                  id={contentId}
                  rowid={`${modelId}-subscription-${index}`}
                  aria-label={`${sub.displayName ?? sub.name} details`}
                  isHidden={!isExpanded}
                  className="pf-v6-u-pl-2xl pf-v6-u-pt-sm"
                  hasNoPadding
                  style={{ backgroundColor: 'transparent' }}
                >
                  <DescriptionList
                    id={`variation-v3-details-${modelId}-subscription-${index}`}
                    isCompact
                    isHorizontal
                    isFluid
                  >
                    <DescriptionListGroup
                      id={`variation-v3-token-limits-${modelId}-subscription-${index}`}
                    >
                      <DescriptionListTerm
                        id={`variation-v3-token-limits-term-${modelId}-subscription-${index}`}
                      >
                        Token rate limit
                      </DescriptionListTerm>
                      <DescriptionListDescription
                        id={`variation-v3-token-limits-value-${modelId}-subscription-${index}`}
                        data-testid={`expanded-subscription-token-limits-${sub.displayName ?? sub.name}`}
                      >
                        <span data-testid="expandable-item-token-limits">
                          {sub.modelRefs?.length
                            ? sub.modelRefs.map((ref) => {
                                const label = ref.displayName ?? ref.name;
                                const namespaceCount =
                                  modelRefLabelCounts.byLabelAndNamespace.get(
                                    `${label}/${ref.namespace}`,
                                  ) ?? 0;
                                const labelCount = modelRefLabelCounts.byLabel.get(label) ?? 0;
                                const text =
                                  namespaceCount > 1
                                    ? `${label} (${ref.namespace}/${ref.name})`
                                    : labelCount > 1
                                      ? `${label} (${ref.namespace})`
                                      : label;
                                return (
                                  <span
                                    key={`${ref.namespace}/${ref.name}`}
                                    className="pf-v6-u-mr-md"
                                  >
                                    {text}:{' '}
                                    {ref.unlimited === true
                                      ? 'Unlimited'
                                      : formatTokenLimits(ref.tokenRateLimits)}
                                  </span>
                                );
                              })
                            : displayTokenLimits}
                        </span>
                      </DescriptionListDescription>
                    </DescriptionListGroup>
                    <DescriptionListGroup
                      id={`variation-v3-groups-${modelId}-subscription-${index}`}
                    >
                      <DescriptionListTerm
                        id={`variation-v3-groups-term-${modelId}-subscription-${index}`}
                      >
                        Groups
                      </DescriptionListTerm>
                      <DescriptionListDescription
                        id={`variation-v3-groups-value-${modelId}-subscription-${index}`}
                      >
                        <GroupChips
                          modelId={modelId}
                          entryIndex={index}
                          entryType="subscription"
                          groups={sub.groups ?? []}
                          highlightedGroup={highlightedGroup}
                          setHighlightedGroup={setHighlightedGroup}
                          onGroupSelect={onGroupSelect}
                        />
                      </DescriptionListDescription>
                    </DescriptionListGroup>
                  </DescriptionList>
                </DataListContent>
              </DataListItem>
            );
          })}
        </DataList>
      )}
    </>
  );
};

type PoliciesSectionProps = {
  modelId: string;
  policies: ModelOverviewPolicy[];
  expandedPolicies: Set<string>;
  onTogglePolicy: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
  setDeletePolicy: (policy: ModelOverviewPolicy) => void;
};

const PoliciesSection: React.FC<PoliciesSectionProps> = ({
  modelId,
  policies,
  expandedPolicies,
  onTogglePolicy,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
  shouldRunCheck,
  onGroupSelect,
  subject,
  setDeletePolicy,
}) => {
  const navigate = useNavigate();
  const trackEvent = useTrackEvent();
  const allExpanded =
    policies.length > 0 &&
    policies.every((policy) =>
      isEffectivelyExpanded(policy.name, policy.groups, expandedPolicies, highlightedGroup),
    );

  return (
    <>
      <SectionHeader
        modelId={modelId}
        section="policies"
        title="Authorization policies"
        showToggle={policies.length > 0}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
      />
      {policies.length === 0 ? (
        <Content
          component="p"
          id={`variation-v3-section-empty-policies-${modelId}`}
          className="pf-v6-u-font-size-sm"
        >
          {subject === 'group'
            ? 'To authorize users to access the models in this group, create and assign an authorization policy.'
            : 'To authorize users to access this model, create and assign an authorization policy.'}
        </Content>
      ) : (
        <DataList
          id={`variation-v3-list-policies-${modelId}`}
          aria-label={`Authorization policies for ${modelId}`}
          isCompact
          data-testid="policies-datalist"
          style={{ backgroundColor: 'transparent' }}
        >
          {policies.map((policy, index) => {
            const isExpanded = isEffectivelyExpanded(
              policy.name,
              policy.groups,
              expandedPolicies,
              highlightedGroup,
            );
            const headingId = `variation-v3-heading-${modelId}-policy-${index}`;
            const contentId = `variation-v3-content-${modelId}-policy-${index}`;
            const actionToggleId = `variation-v3-actions-menu-${modelId}-policy-${index}-toggle`;

            return (
              <DataListItem
                key={policy.name}
                id={`variation-v3-item-${modelId}-policy-${index}`}
                data-testid={`variation-v3-item-${modelId}-policy-${index}`}
                isExpanded={isExpanded}
                aria-labelledby={headingId}
                style={{ backgroundColor: 'transparent' }}
              >
                <DataListItemRow
                  id={`variation-v3-row-${modelId}-policy-${index}`}
                  style={{ backgroundColor: 'transparent' }}
                >
                  <DataListToggle
                    id={`variation-v3-toggle-${modelId}-policy-${index}`}
                    rowid={`${modelId}-policy-${index}`}
                    isExpanded={isExpanded}
                    aria-controls={contentId}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${policy.displayName ?? policy.name}`}
                    onClick={() => onTogglePolicy(policy.name)}
                  />
                  <DataListItemCells
                    rowid={`${modelId}-policy-${index}`}
                    dataListCells={
                      <>
                        <DataListCell>
                          <Link
                            id={headingId}
                            to={`${URL_PREFIX}/maas-governance/auth-policies/view/${policy.name}`}
                            state={buildLinkState(returnTo)}
                            className="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                            onClick={() =>
                              trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                                resourceType: EventTrackingResourceType.AUTHPOLICY,
                                source: EventTrackingSource.OVERVIEW_MODEL,
                                resourceStatus: policy.phase ?? '',
                              } satisfies MaaSSettingsDetailsViewedProperties)
                            }
                            data-testid="expandable-item-name"
                          >
                            <strong>{policy.displayName ?? policy.name}</strong>
                          </Link>
                        </DataListCell>
                        <DataListCell isFilled={false}>
                          <PolicyPhaseLabel policy={policy} returnTo={returnTo} />
                        </DataListCell>
                        <DataListCell isFilled={false} className="pf-v6-c-data-list__item-action">
                          <EntryActions
                            testId={`overview-policy-actions-${policy.name}`}
                            actionToggleId={actionToggleId}
                            resource="maasauthpolicies"
                            name={policy.name}
                            namespace={policy.namespace}
                            isDisabled={!!policy.deletionTimestamp}
                            shouldRunCheck={shouldRunCheck}
                            onViewDetails={() => {
                              trackEvent(MaaSEvents.MAAS_RESOURCE_DETAILS_VIEWED, {
                                resourceType: EventTrackingResourceType.AUTHPOLICY,
                                source: EventTrackingSource.OVERVIEW_MODEL,
                                resourceStatus: policy.phase ?? '',
                              } satisfies MaaSSettingsDetailsViewedProperties);
                              navigate(getAuthPolicyViewUrl(policy.name), {
                                state: buildLinkState(returnTo),
                              });
                            }}
                            onEdit={() =>
                              navigate(getAuthPolicyEditUrl(policy.name), {
                                state: {
                                  ...buildLinkState(returnTo),
                                  editSource: EventTrackingEditSource.LIST_KEBAB,
                                },
                              })
                            }
                            onDelete={() => setDeletePolicy(policy)}
                          />
                        </DataListCell>
                      </>
                    }
                  />
                </DataListItemRow>
                <DataListContent
                  id={contentId}
                  rowid={`${modelId}-policy-${index}`}
                  aria-label={`${policy.displayName ?? policy.name} details`}
                  isHidden={!isExpanded}
                  className="pf-v6-u-pl-2xl pf-v6-u-pt-sm"
                  hasNoPadding
                  style={{ backgroundColor: 'transparent' }}
                >
                  <DescriptionList
                    id={`variation-v3-details-${modelId}-policy-${index}`}
                    isCompact
                    isHorizontal
                    isFluid
                  >
                    <DescriptionListGroup id={`variation-v3-groups-${modelId}-policy-${index}`}>
                      <DescriptionListTerm
                        id={`variation-v3-groups-term-${modelId}-policy-${index}`}
                      >
                        Groups
                      </DescriptionListTerm>
                      <DescriptionListDescription
                        id={`variation-v3-groups-value-${modelId}-policy-${index}`}
                      >
                        <GroupChips
                          modelId={modelId}
                          entryIndex={index}
                          entryType="policy"
                          groups={policy.groups ?? []}
                          highlightedGroup={highlightedGroup}
                          setHighlightedGroup={setHighlightedGroup}
                          onGroupSelect={onGroupSelect}
                        />
                      </DescriptionListDescription>
                    </DescriptionListGroup>
                  </DescriptionList>
                </DataListContent>
              </DataListItem>
            );
          })}
        </DataList>
      )}
    </>
  );
};

type ExpandedModelContentProps = {
  modelId?: string;
  modelNamespace?: string;
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  policies: ModelOverviewPolicy[];
  returnTo: string;
  isExpanded?: boolean;
  subject?: ExpandedSubject;
};

type DeleteTarget<T> = { resource: T; token: number };

const ExpandedModelContent: React.FC<ExpandedModelContentProps> = ({
  modelId = 'test-model',
  modelNamespace,
  subscriptions,
  policies,
  returnTo,
  isExpanded = true,
  subject = 'model',
}) => {
  const { refresh } = useMaaSGovernanceContext();
  const trackEvent = useTrackEvent();
  const [expandedSubs, setExpandedSubs] = React.useState<Set<string>>(new Set());
  const [expandedPolicies, setExpandedPolicies] = React.useState<Set<string>>(new Set());
  const [highlightedGroup, setHighlightedGroup] = React.useState<string | null>(null);
  const [deleteSubscription, setDeleteSubscription] =
    React.useState<DeleteTarget<ModelOverviewSubscription>>();
  const [deletePolicy, setDeletePolicy] = React.useState<DeleteTarget<ModelOverviewPolicy>>();
  const nextDeleteToken = React.useRef(0);

  // Use __ to separate model and namespace: neither K8s names nor model IDs
  // use underscores, so this avoids the '-' collision where e.g. model
  // "a-b" in ns "c" and model "a" in ns "b-c" would both produce "a-b-c".
  const scopeId = modelNamespace ? `${modelId}__${modelNamespace}` : modelId;

  const toggleSub = React.useCallback(
    (name: string) => setExpandedSubs((prev) => toggleExpandedItem(prev, name)),
    [],
  );
  const togglePolicy = React.useCallback(
    (name: string) => setExpandedPolicies((prev) => toggleExpandedItem(prev, name)),
    [],
  );

  const openDeleteSubscription = React.useCallback((subscription: ModelOverviewSubscription) => {
    nextDeleteToken.current += 1;
    setDeleteSubscription({ resource: subscription, token: nextDeleteToken.current });
  }, []);
  const openDeletePolicy = React.useCallback((policy: ModelOverviewPolicy) => {
    nextDeleteToken.current += 1;
    setDeletePolicy({ resource: policy, token: nextDeleteToken.current });
  }, []);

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
    <>
      <Grid id={`variation-v3-columns-${scopeId}-grid`} hasGutter={false}>
        <GridItem
          span={6}
          className="pf-v6-u-pr-md"
          id={`variation-v3-columns-${scopeId}-subscriptions-column`}
        >
          <SubscriptionsSection
            modelId={scopeId}
            subscriptions={subscriptions}
            expandedSubs={expandedSubs}
            onToggleSub={toggleSub}
            onToggleAll={toggleAllSubs}
            highlightedGroup={highlightedGroup}
            setHighlightedGroup={setHighlightedGroup}
            returnTo={returnTo}
            shouldRunCheck={isExpanded}
            onGroupSelect={onGroupSelect}
            subject={subject}
            setDeleteSubscription={openDeleteSubscription}
          />
        </GridItem>
        <GridItem span={6} id={`variation-v3-columns-${scopeId}-policies-column`}>
          <Flex
            id={`variation-v3-columns-${scopeId}-policies-layout`}
            className="pf-v6-u-h-100"
            alignItems={{ default: 'alignItemsStretch' }}
            gap={{ default: 'gapMd' }}
          >
            <Divider
              id={`variation-v3-columns-${scopeId}-divider`}
              className="pf-v6-u-h-100"
              orientation={{ default: 'vertical' }}
            />
            <FlexItem
              id={`variation-v3-columns-${scopeId}-policies-content`}
              flex={{ default: 'flex_1' }}
            >
              <PoliciesSection
                modelId={scopeId}
                policies={policies}
                expandedPolicies={expandedPolicies}
                onTogglePolicy={togglePolicy}
                onToggleAll={toggleAllPolicies}
                highlightedGroup={highlightedGroup}
                setHighlightedGroup={setHighlightedGroup}
                returnTo={returnTo}
                shouldRunCheck={isExpanded}
                onGroupSelect={onGroupSelect}
                subject={subject}
                setDeletePolicy={openDeletePolicy}
              />
            </FlexItem>
          </Flex>
        </GridItem>
      </Grid>
      {deleteSubscription && (
        <DeleteSubscriptionModal
          subscription={deleteSubscription.resource}
          onClose={(deleted) => {
            setDeleteSubscription((current) =>
              current?.token === deleteSubscription.token ? undefined : current,
            );
            if (deleted) {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.SUBSCRIPTION,
                source: EventTrackingSource.LIST_KEBAB,
                resourceStatus: deleteSubscription.resource.phase ?? '',
                outcome: TrackingOutcome.submit,
              } satisfies MaaSResourceDeletedProperties);
              refresh();
            }
          }}
        />
      )}
      {deletePolicy && (
        <DeleteAuthPolicyModal
          authPolicy={deletePolicy.resource}
          onClose={(deleted) => {
            setDeletePolicy((current) =>
              current?.token === deletePolicy.token ? undefined : current,
            );
            if (deleted) {
              trackEvent(MaaSEvents.MAAS_RESOURCE_DELETED, {
                resourceType: EventTrackingResourceType.AUTHPOLICY,
                source: EventTrackingSource.LIST_KEBAB,
                resourceStatus: deletePolicy.resource.phase ?? '',
                outcome: TrackingOutcome.submit,
              } satisfies MaaSResourceDeletedProperties);
              refresh();
            }
          }}
        />
      )}
    </>
  );
};

export default ExpandedModelContent;
