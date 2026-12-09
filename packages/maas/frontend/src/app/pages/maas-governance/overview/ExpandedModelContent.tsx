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
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { ModelOverviewSubscription, ModelOverviewPolicy } from '~/app/types/subscriptions';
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
} from '~/app/types/event-tracking';
import DeleteSubscriptionModal from '~/app/pages/subscriptions/DeleteSubscriptionModal';
import DeleteAuthPolicyModal from '~/app/pages/auth-policies/DeleteAuthPolicyModal';
import { hasHighlightedGroup } from './utils';

const OVERVIEW_LINK_STATE = {
  returnTo: `${URL_PREFIX}/maas-governance/overview`,
  breadcrumbLabel: 'MaaS governance',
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
  const [updateAllowed] = useAccessReview(
    {
      group: 'maas.opendatahub.io',
      resource,
      name,
      namespace,
      verb: 'update',
    },
    shouldRunCheck,
  );
  const [deleteAllowed] = useAccessReview(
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
      <div style={{ display: 'contents' }}>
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
      </div>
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

type GroupsProps = {
  modelId: string;
  entryIndex: number;
  entryType: 'subscription' | 'policy';
  groups: string[];
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  onGroupSelect: (group: string) => void;
};

const GroupsChips: React.FC<GroupsProps> = ({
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

type SubscriptionsSectionProps = {
  modelId: string;
  subscriptions: ModelOverviewSubscription[];
  expandedSubs: Set<string>;
  onToggleSub: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
  setDeleteSubscription: (subscription: ModelOverviewSubscription) => void;
};

const SubscriptionsSection: React.FC<SubscriptionsSectionProps> = ({
  modelId,
  subscriptions,
  expandedSubs,
  onToggleSub,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  shouldRunCheck,
  onGroupSelect,
  setDeleteSubscription,
}) => {
  const navigate = useNavigate();
  const trackEvent = useTrackEvent();
  const allExpanded =
    subscriptions.length > 0 &&
    subscriptions.every((sub) =>
      isEffectivelyExpanded(sub.name, sub.groups, expandedSubs, highlightedGroup),
    );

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
        <Content component="p" id={`variation-v3-section-empty-subscriptions-${modelId}`}>
          No subscriptions. To make this model callable through the MaaS API gateway and to
          configure rate limits, add this model to a subscription.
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
            const phaseId = `variation-v3-phase-${modelId}-subscription-${index}`;
            const actionToggleId = `variation-v3-actions-menu-${modelId}-subscription-${index}-toggle`;
            const tokenLimitsText =
              sub.unlimited === true ? 'Unlimited' : formatTokenLimits(sub.tokenRateLimits ?? []);
            const displayTokenLimits = tokenLimitsText || '—';

            return (
              <DataListItem
                key={sub.name}
                id={`variation-v3-item-${modelId}-subscription-${index}`}
                isExpanded={isExpanded}
                aria-labelledby={headingId}
                style={{ backgroundColor: 'transparent' }}
              >
                <DataListItemRow
                  id={`variation-v3-item-row-${modelId}-subscription-${index}`}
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
                            state={OVERVIEW_LINK_STATE}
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
                          <Label id={phaseId} status="success" variant="outline" isCompact>
                            {sub.phase ?? 'Ready'}
                          </Label>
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
                                state: OVERVIEW_LINK_STATE,
                              });
                            }}
                            onEdit={() =>
                              navigate(getSubscriptionEditUrl(sub.name), {
                                state: {
                                  ...OVERVIEW_LINK_STATE,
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
                        Token limits
                      </DescriptionListTerm>
                      <DescriptionListDescription
                        id={`variation-v3-token-limits-value-${modelId}-subscription-${index}`}
                        data-testid={`expanded-subscription-token-limits-${sub.displayName ?? sub.name}`}
                      >
                        <span data-testid="expandable-item-token-limits">{displayTokenLimits}</span>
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
                        <GroupsChips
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
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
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
  shouldRunCheck,
  onGroupSelect,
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
        <Content component="p" id={`variation-v3-section-empty-policies-${modelId}`}>
          No authorization policies. To authorize users to access this model, create and assign an
          authorization policy.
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
            const phaseId = `variation-v3-phase-${modelId}-policy-${index}`;
            const actionToggleId = `variation-v3-actions-menu-${modelId}-policy-${index}-toggle`;

            return (
              <DataListItem
                key={policy.name}
                id={`variation-v3-item-${modelId}-policy-${index}`}
                isExpanded={isExpanded}
                aria-labelledby={headingId}
                style={{ backgroundColor: 'transparent' }}
              >
                <DataListItemRow
                  id={`variation-v3-item-row-${modelId}-policy-${index}`}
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
                            state={OVERVIEW_LINK_STATE}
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
                          <Label id={phaseId} status="success" variant="outline" isCompact>
                            {policy.phase ?? 'Ready'}
                          </Label>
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
                                state: OVERVIEW_LINK_STATE,
                              });
                            }}
                            onEdit={() =>
                              navigate(getAuthPolicyEditUrl(policy.name), {
                                state: {
                                  ...OVERVIEW_LINK_STATE,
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
                        <GroupsChips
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
  subscriptions: ModelOverviewSubscription[];
  policies: ModelOverviewPolicy[];
  returnTo: string;
  isExpanded?: boolean;
};

type DeleteTarget<T> = { resource: T; token: number };

const ExpandedModelContent: React.FC<ExpandedModelContentProps> = ({
  modelId = 'test-model',
  subscriptions,
  policies,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  returnTo,
  isExpanded = true,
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
      <Grid id={`variation-v3-columns-${modelId}-grid`} hasGutter={false}>
        <GridItem
          span={6}
          className="pf-v6-u-pr-md"
          id={`variation-v3-columns-${modelId}-subscriptions-column`}
        >
          <SubscriptionsSection
            modelId={modelId}
            subscriptions={subscriptions}
            expandedSubs={expandedSubs}
            onToggleSub={toggleSub}
            onToggleAll={toggleAllSubs}
            highlightedGroup={highlightedGroup}
            setHighlightedGroup={setHighlightedGroup}
            shouldRunCheck={isExpanded}
            onGroupSelect={onGroupSelect}
            setDeleteSubscription={openDeleteSubscription}
          />
        </GridItem>
        <GridItem span={6} id={`variation-v3-columns-${modelId}-policies-column`}>
          <Flex
            id={`variation-v3-columns-${modelId}-policies-layout`}
            className="pf-v6-u-h-100"
            alignItems={{ default: 'alignItemsStretch' }}
            gap={{ default: 'gapMd' }}
          >
            <Divider
              id={`variation-v3-columns-${modelId}-divider`}
              className="pf-v6-u-h-100"
              orientation={{ default: 'vertical' }}
            />
            <FlexItem
              id={`variation-v3-columns-${modelId}-policies-content`}
              flex={{ default: 'flex_1' }}
            >
              <PoliciesSection
                modelId={modelId}
                policies={policies}
                expandedPolicies={expandedPolicies}
                onTogglePolicy={togglePolicy}
                onToggleAll={toggleAllPolicies}
                highlightedGroup={highlightedGroup}
                setHighlightedGroup={setHighlightedGroup}
                shouldRunCheck={isExpanded}
                onGroupSelect={onGroupSelect}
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
