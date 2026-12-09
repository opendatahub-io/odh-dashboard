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
  MenuToggle,
  Title,
  Tooltip,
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
import { useGovernanceResourceAffectedModels } from '~/app/hooks/useGovernanceAffectedModels';
import PhaseLabel from '~/app/shared/Phase/PhaseLabel';
import { PhaseLabelLocation, PhaseResourceType } from '~/app/utilities/phaseLabelUtils';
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
  MaaSGovernanceStatusPopoverViewedProperties,
  EventTrackingPopoverType,
  convertStringToPopoverViewedStatus,
  MaaSGovernanceGroupLabelSelectedProperties,
  MaaSSettingsDetailsViewedProperties,
  MaaSResourceDeletedProperties,
  EventTrackingEditSource,
} from '~/app/types/event-tracking';
import DeleteSubscriptionModal from '~/app/pages/subscriptions/DeleteSubscriptionModal';
import DeleteAuthPolicyModal from '~/app/pages/auth-policies/DeleteAuthPolicyModal';
import { hasHighlightedGroup } from './utils';
import GroupChips from './GroupChips';
import styles from './ExpandedModelContent.module.scss';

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

type ExpandableItemProps = {
  ariaLabel: string;
  name: string;
  displayName?: string;
  linkTo: string;
  linkState: { returnTo: string; breadcrumbLabel?: string };
  phase?: string;
  resourceType: PhaseResourceType;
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
  actions?: React.ReactNode;
};

const ExpandableItem: React.FC<ExpandableItemProps> = ({
  ariaLabel,
  name,
  displayName,
  linkTo,
  linkState,
  phase,
  resourceType,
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
  actions,
}) => {
  const trackEvent = useTrackEvent();
  const { affectedModels, overviewLoaded } = useGovernanceResourceAffectedModels(
    name,
    phase,
    resourceType,
  );

  const headingId = `overview-${resourceType}-${name}-heading`;
  const contentId = `overview-${resourceType}-${name}-content`;

  return (
    <div
      className={`${styles['maas-expandable-item']}${
        isHighlighted ? ` ${styles['m-highlighted']} pf-v6-u-pl-sm` : ''
      }`}
    >
      <DataListItem
        aria-labelledby={headingId}
        isExpanded={isExpanded}
        id={`overview-${resourceType}-item-${name}`}
      >
        <DataListItemRow id={`overview-${resourceType}-item-row-${name}`}>
          <DataListToggle
            id={`overview-${resourceType}-toggle-${name}`}
            rowid={name}
            isExpanded={isExpanded}
            aria-controls={contentId}
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${displayName ?? name}`}
            onClick={onToggle}
          />
          <DataListItemCells
            rowid={name}
            dataListCells={
              <>
                <DataListCell>
                  <Link
                    id={headingId}
                    to={linkTo}
                    state={linkState}
                    className="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                    onClick={onLinkClick}
                    data-testid="expandable-item-name"
                  >
                    <strong>{displayName ?? name}</strong>
                  </Link>
                </DataListCell>
                <DataListCell isFilled={false}>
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
                </DataListCell>
                {actions && <DataListCell isFilled={false}>{actions}</DataListCell>}
              </>
            }
          />
        </DataListItemRow>
        <DataListContent
          id={contentId}
          rowid={name}
          aria-label={ariaLabel}
          isHidden={!isExpanded}
          className="pf-v6-u-pl-2xl pf-v6-u-pt-sm"
          hasNoPadding
        >
          {children}
        </DataListContent>
      </DataListItem>
    </div>
  );
};

type EntryActionsProps = {
  testId: string;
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
  resource,
  name,
  namespace,
  isDisabled,
  shouldRunCheck,
  onViewDetails,
  onEdit,
  onDelete,
}) => {
  // Route-level admin access does not establish update/delete access to these
  // resources, so each mutation action is gated by its own access review.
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

  // ActionsColumn does not forward data-testid to the DOM, so the wrapper span
  // carries it for test selectors.
  return (
    <span data-testid={testId}>
      <ActionsColumn
        items={items}
        actionsToggle={({ onToggle, isOpen, isDisabled: toggleDisabled, toggleRef }) => (
          <MenuToggle
            ref={toggleRef}
            variant="plain"
            aria-label={`Actions for ${resource === 'maassubscriptions' ? 'subscription' : 'policy'} ${name}`}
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
  <Flex className="pf-m-align-items-center pf-m-gap-md pf-v6-u-mb-sm">
    {showToggle && (
      <FlexItem>
        <Tooltip content={allExpanded ? 'Collapse all' : 'Expand all'}>
          <Button
            variant="plain"
            size="sm"
            aria-label={allExpanded ? 'Collapse all' : 'Expand all'}
            aria-expanded={allExpanded}
            onClick={onToggleAll}
            data-testid={testId}
            className={`pf-v6-u-ml-md${allExpanded ? ' pf-m-expanded' : ''}`}
            icon={
              <div className="pf-v6-c-table__toggle-icon">
                {allExpanded ? <RhMicronsCaretUpIcon /> : <RhMicronsCaretDownIcon />}
              </div>
            }
          />
        </Tooltip>
      </FlexItem>
    )}
    <FlexItem>
      <Title
        headingLevel="h4"
        size="md"
        className="pf-v6-u-font-size-sm pf-v6-u-m-0 pf-v6-u-pt-xs pf-v6-u-pb-xs"
      >
        {title}
      </Title>
    </FlexItem>
  </Flex>
);

type SubscriptionsSectionProps = {
  subscriptions: ModelOverviewSubscription[];
  expandedSubs: Set<string>;
  onToggleSub: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
  setDeleteSubscription: (subscription: ModelOverviewSubscription) => void;
};

const SubscriptionsSection: React.FC<SubscriptionsSectionProps> = ({
  subscriptions,
  expandedSubs,
  onToggleSub,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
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
        title="Subscriptions"
        showToggle={subscriptions.length > 0}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId="expand-all-subscriptions"
      />
      {subscriptions.length === 0 ? (
        <Content component="p" data-testid="empty-subscriptions">
          No subscriptions. To make this model callable through the MaaS API gateway and to
          configure rate limits, add this model to a subscription.
        </Content>
      ) : (
        <DataList aria-label="Subscriptions" isCompact data-testid="subscriptions-datalist">
          {subscriptions.map((sub) => {
            const isHighlighted = hasHighlightedGroup(sub.groups ?? [], highlightedGroup);
            const isExpanded = isEffectivelyExpanded(
              sub.name,
              sub.groups,
              expandedSubs,
              highlightedGroup,
            );
            return (
              <ExpandableItem
                key={sub.name}
                ariaLabel={`Subscription ${sub.displayName ?? sub.name} details`}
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
                linkState={OVERVIEW_LINK_STATE}
                returnTo={returnTo}
                phase={sub.phase}
                resourceType={PhaseResourceType.SUBSCRIPTION}
                isExpanded={isExpanded}
                isHighlighted={isHighlighted}
                onToggle={() => onToggleSub(sub.name)}
                statusMessage={sub.statusMessage}
                reason={sub.reason}
                status={sub.status}
                conditionType={sub.conditionType}
                lastTransitionTime={sub.lastTransitionTime}
                resourceUrl={getSubscriptionViewUrl(sub.name)}
                actions={
                  <EntryActions
                    testId={`overview-subscription-actions-${sub.name}`}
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
                      navigate(getSubscriptionViewUrl(sub.name), { state: OVERVIEW_LINK_STATE });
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
                }
              >
                <DescriptionList isCompact isHorizontal isFluid>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Token limits</DescriptionListTerm>
                    <DescriptionListDescription data-testid="expandable-item-token-limits">
                      {sub.unlimited === true
                        ? 'Unlimited'
                        : formatTokenLimits(sub.tokenRateLimits ?? [])}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Groups</DescriptionListTerm>
                    <DescriptionListDescription>
                      <GroupChips
                        groups={sub.groups ?? []}
                        highlightedGroup={highlightedGroup}
                        setHighlightedGroup={setHighlightedGroup}
                        onGroupSelect={onGroupSelect}
                      />
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                </DescriptionList>
              </ExpandableItem>
            );
          })}
        </DataList>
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
  shouldRunCheck: boolean;
  onGroupSelect: (group: string) => void;
  setDeletePolicy: (policy: ModelOverviewPolicy) => void;
};

const PoliciesSection: React.FC<PoliciesSectionProps> = ({
  policies,
  expandedPolicies,
  onTogglePolicy,
  onToggleAll,
  highlightedGroup,
  setHighlightedGroup,
  returnTo,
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
        title="Authorization policies"
        showToggle={policies.length > 0}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId="expand-all-policies"
      />
      {policies.length === 0 ? (
        <Content component="p" data-testid="empty-policies">
          No authorization policies. To authorize users to access this model, create and assign an
          authorization policy.
        </Content>
      ) : (
        <DataList aria-label="Authorization policies" isCompact data-testid="policies-datalist">
          {policies.map((policy) => {
            const isHighlighted = hasHighlightedGroup(policy.groups ?? [], highlightedGroup);
            const isExpanded = isEffectivelyExpanded(
              policy.name,
              policy.groups,
              expandedPolicies,
              highlightedGroup,
            );
            return (
              <ExpandableItem
                key={policy.name}
                ariaLabel={`Policy ${policy.displayName ?? policy.name} details`}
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
                linkState={OVERVIEW_LINK_STATE}
                phase={policy.phase}
                resourceType={PhaseResourceType.AUTHPOLICY}
                resourceUrl={getAuthPolicyViewUrl(policy.name)}
                returnTo={returnTo}
                isExpanded={isExpanded}
                isHighlighted={isHighlighted}
                onToggle={() => onTogglePolicy(policy.name)}
                statusMessage={policy.statusMessage}
                reason={policy.reason}
                status={policy.status}
                conditionType={policy.conditionType}
                lastTransitionTime={policy.lastTransitionTime}
                actions={
                  <EntryActions
                    testId={`overview-policy-actions-${policy.name}`}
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
                      navigate(getAuthPolicyViewUrl(policy.name), { state: OVERVIEW_LINK_STATE });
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
                }
              >
                <DescriptionList isCompact isHorizontal isFluid>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Groups</DescriptionListTerm>
                    <DescriptionListDescription>
                      <GroupChips
                        groups={policy.groups ?? []}
                        highlightedGroup={highlightedGroup}
                        setHighlightedGroup={setHighlightedGroup}
                        onGroupSelect={onGroupSelect}
                      />
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                </DescriptionList>
              </ExpandableItem>
            );
          })}
        </DataList>
      )}
    </>
  );
};

type ExpandedModelContentProps = {
  subscriptions: ModelOverviewSubscription[];
  policies: ModelOverviewPolicy[];
  returnTo: string;
  /**
   * PatternFly keeps collapsed expandable-row content mounted, so the entry
   * access reviews must wait until the model row is expanded to avoid one pair
   * of reviews per entry on page load.
   */
  isExpanded?: boolean;
};

/** Identifies one delete dialog opening so a superseded dialog cannot close a newer one. */
type DeleteTarget<T> = { resource: T; token: number };

const ExpandedModelContent: React.FC<ExpandedModelContentProps> = ({
  subscriptions,
  policies,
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
      <Grid hasGutter={false} className="pf-v6-u-p-md">
        <GridItem span={6} className="pf-v6-u-pr-md">
          <SubscriptionsSection
            subscriptions={subscriptions}
            expandedSubs={expandedSubs}
            onToggleSub={toggleSub}
            onToggleAll={toggleAllSubs}
            highlightedGroup={highlightedGroup}
            setHighlightedGroup={setHighlightedGroup}
            returnTo={returnTo}
            shouldRunCheck={isExpanded}
            onGroupSelect={onGroupSelect}
            setDeleteSubscription={openDeleteSubscription}
          />
        </GridItem>
        <GridItem span={6}>
          <Flex
            className="pf-v6-u-h-100"
            alignItems={{ default: 'alignItemsStretch' }}
            gap={{ default: 'gapMd' }}
          >
            <Divider className="pf-v6-u-h-100" orientation={{ default: 'vertical' }} />
            <FlexItem flex={{ default: 'flex_1' }}>
              <PoliciesSection
                policies={policies}
                expandedPolicies={expandedPolicies}
                onTogglePolicy={togglePolicy}
                onToggleAll={toggleAllPolicies}
                highlightedGroup={highlightedGroup}
                setHighlightedGroup={setHighlightedGroup}
                returnTo={returnTo}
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
            // A delete that finishes after its dialog was cancelled must not
            // close a delete dialog opened afterwards, even for the same entry.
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
