import * as React from 'react';
import {
  Button,
  Content,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  MenuToggle,
} from '@patternfly/react-core';
import { EllipsisVIcon } from '@patternfly/react-icons';
import { ActionsColumn, ExpandableRowContent, Table, Tbody, Tr, Td } from '@patternfly/react-table';
import { Link, useNavigate } from 'react-router-dom';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import {
  ModelOverviewSubscription,
  ModelOverviewPolicy,
  ModelSubscriptionRef,
} from '~/app/types/subscriptions';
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
  MaaSGovernanceGroupLabelSelectedProperties,
  MaaSSettingsDetailsViewedProperties,
  MaaSResourceDeletedProperties,
  EventTrackingEditSource,
  EventTrackingPopoverType,
  convertStringToPopoverViewedStatus,
} from '~/app/types/event-tracking';
import DeleteSubscriptionModal from '~/app/pages/subscriptions/DeleteSubscriptionModal';
import DeleteAuthPolicyModal from '~/app/pages/auth-policies/DeleteAuthPolicyModal';
import { hasHighlightedGroup } from './utils';
import GroupChips from './GroupChips';
import styles from './ExpandedModelContent.module.scss';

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
  actions,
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
      className={`${styles['maas-expandable-item']}${
        isHighlighted ? ` ${styles['m-highlighted']}` : ''
      }`}
    >
      <Table aria-label={ariaLabel} borders={false} variant="compact">
        <Tbody isExpanded={isExpanded}>
          <Tr>
            <Td
              expand={{
                rowIndex,
                isExpanded,
                onToggle,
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
                <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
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
                  {actions ? <FlexItem>{actions}</FlexItem> : null}
                </Flex>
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
  modelId?: string;
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  expandedSubs: Set<string>;
  onToggleSub: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
  shouldRunCheck: boolean;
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
  returnTo,
  onGroupSelect,
  subject,
  shouldRunCheck,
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
        title="Subscriptions"
        showToggle={subscriptions.length > 1}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId={
          modelId
            ? `variation-v3-subscriptions-expand-toggle-${modelId}`
            : 'expand-all-subscriptions'
        }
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
          const actionToggleId = modelId
            ? `variation-v3-actions-menu-${modelId}-subscription-${index}-toggle`
            : `overview-subscription-actions-${sub.name}-toggle`;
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
              returnTo={returnTo}
              actions={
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
              }
            >
              <Content className="pf-v6-u-mb-sm" data-testid="expandable-item-token-limits">
                <strong className="pf-v6-u-mr-md">Token limits</strong>
                {sub.modelRefs?.length
                  ? sub.modelRefs.map((ref) => {
                      const label = ref.displayName ?? ref.name;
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
  modelId?: string;
  policies: ModelOverviewPolicy[];
  expandedPolicies: Set<string>;
  onTogglePolicy: (name: string) => void;
  onToggleAll: () => void;
  highlightedGroup: string | null;
  setHighlightedGroup: (group: string | null) => void;
  returnTo: string;
  onGroupSelect: (group: string) => void;
  subject: ExpandedSubject;
  shouldRunCheck: boolean;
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
  onGroupSelect,
  subject,
  shouldRunCheck,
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
        showToggle={policies.length > 1}
        allExpanded={allExpanded}
        onToggleAll={onToggleAll}
        testId={modelId ? `variation-v3-policies-expand-toggle-${modelId}` : 'expand-all-policies'}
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
          const actionToggleId = modelId
            ? `variation-v3-actions-menu-${modelId}-policy-${index}-toggle`
            : `overview-policy-actions-${policy.name}-toggle`;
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
              actions={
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
              }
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
  modelId?: string;
  subscriptions: Array<ModelOverviewSubscription & { modelRefs?: ModelSubscriptionRef[] }>;
  policies: ModelOverviewPolicy[];
  returnTo: string;
  isExpanded?: boolean;
  subject?: ExpandedSubject;
};

type DeleteTarget<T> = { resource: T; token: number };

const ExpandedModelContent: React.FC<ExpandedModelContentProps> = ({
  modelId,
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
      <Grid hasGutter>
        <GridItem
          span={6}
          style={{
            borderRight: '1px solid var(--pf-t--global--border--color--default)',
            paddingRight: 'var(--pf-t--global--spacer--lg)',
          }}
        >
          <SubscriptionsSection
            modelId={modelId}
            subscriptions={subscriptions}
            expandedSubs={expandedSubs}
            onToggleSub={toggleSub}
            onToggleAll={toggleAllSubs}
            highlightedGroup={highlightedGroup}
            setHighlightedGroup={setHighlightedGroup}
            returnTo={returnTo}
            onGroupSelect={onGroupSelect}
            subject={subject}
            shouldRunCheck={isExpanded}
            setDeleteSubscription={openDeleteSubscription}
          />
        </GridItem>
        <GridItem span={6}>
          <PoliciesSection
            modelId={modelId}
            policies={policies}
            expandedPolicies={expandedPolicies}
            onTogglePolicy={togglePolicy}
            onToggleAll={toggleAllPolicies}
            highlightedGroup={highlightedGroup}
            setHighlightedGroup={setHighlightedGroup}
            returnTo={returnTo}
            onGroupSelect={onGroupSelect}
            subject={subject}
            shouldRunCheck={isExpanded}
            setDeletePolicy={openDeletePolicy}
          />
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
