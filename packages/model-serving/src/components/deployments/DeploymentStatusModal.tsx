import React from 'react';
import {
  Alert,
  Button,
  Content,
  ContentVariants,
  Flex,
  FlexItem,
  HelperText,
  HelperTextItem,
  Icon,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports -- custom modal with ProgressStepper timeline and embedded status badge; ContentModal does not support this layout
  Modal,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalBody,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalFooter,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalHeader,
  // eslint-disable-next-line @odh-dashboard/no-restricted-imports
  ModalVariant,
  ProgressStep,
  ProgressStepVariant,
  ProgressStepper,
  Spinner,
  Stack,
  StackItem,
  Tab,
  Tabs,
  TabTitleText,
  Timestamp,
  TimestampTooltipVariant,
} from '@patternfly/react-core';
import { InProgressIcon, InfoCircleIcon } from '@patternfly/react-icons';
import {
  t_global_text_color_status_danger_default as DangerColor,
  t_global_color_status_warning_300 as WarningColor,
  t_global_color_nonstatus_purple_400 as PurpleColor,
  t_global_font_weight_body_bold as BoldWeight,
} from '@patternfly/react-tokens';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import { useExtensions } from '@odh-dashboard/plugin-core';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { ClusterQueueModel } from '@odh-dashboard/k8s-core/api/models';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { QueueNameText } from '@odh-dashboard/ui-core/kueue/KueueSubtitleText';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import {
  KueueWorkloadStatus,
  KUEUE_STATUSES_OVERRIDE_MODEL_DEPLOYMENT,
} from '@odh-dashboard/k8s-core/kueue/types';
import {
  formatQueuePosition,
  getHumanReadableKueueMessage,
  getQueuePosition,
} from '@odh-dashboard/k8s-core/kueue/messageUtils';
import {
  ModelStatusIcon,
  getDeploymentStatusSubtitleBoldText,
  getDeploymentStatusSubtitleColor,
} from '@odh-dashboard/model-serving/shared/components';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import DeploymentResourcesTab from './DeploymentResourcesTab';
import DeploymentEventsTabContainer from './events/DeploymentEventsTabContainer';
import DeploymentLogsTab from './logs/DeploymentLogsTab';
import {
  DeploymentDiagnosticsEvent,
  fireDeploymentDiagnosticsEvent,
  getDiagnosticsTabProperties,
  type DiagnosticsTrackingPayloads,
} from '../../shared/tracking/deploymentDiagnosticsTracking';
import { isModelServingEventsDiscovery } from '../../../extension-points';
import { isModelDeploymentStarting } from '../../shared/components/ModelStatusIcon';
import {
  DeploymentTrackingEvent,
  fireDeploymentStatusEvent,
} from '../../shared/tracking/deploymentTracking';
import type {
  Deployment,
  DeploymentCondition,
  DeploymentConditionStatus,
  DeploymentStatus,
} from '../../../extension-points';

type DeploymentStatusModalProps = {
  deployment: Deployment;
  onClose: () => void;
  onStopDeployment?: () => void;
  onEditDeployment?: () => void;
  isEditLoading?: boolean;
};

const getStepVariant = (status: DeploymentConditionStatus | undefined): ProgressStepVariant => {
  switch (status) {
    case 'True':
      return ProgressStepVariant.success;
    case 'False':
      return ProgressStepVariant.danger;
    case 'Warning':
      return ProgressStepVariant.warning;
    default:
      return ProgressStepVariant.pending;
  }
};

const ConditionTimestamp: React.FC<{ isoString?: string }> = ({ isoString }) => {
  if (!isoString) {
    return null;
  }
  const date = new Date(isoString);
  return (
    <Timestamp
      date={date}
      tooltip={{ variant: TimestampTooltipVariant.default }}
      dateFormat="long"
      timeFormat="long"
    />
  );
};

const getMessageColor = (status: DeploymentConditionStatus | undefined): string | undefined => {
  switch (status) {
    case 'False':
      return DangerColor.var;
    case 'Warning':
      return WarningColor.var;
    default:
      return undefined;
  }
};

const CREATE_POD_CONDITION = 'CreatePod';

const getConditionMessageColor = (
  condition: DeploymentCondition,
  deploymentStatus?: DeploymentStatus | null,
): string | undefined => {
  if (
    condition.type === CREATE_POD_CONDITION &&
    deploymentStatus?.kueueStatus?.status &&
    KUEUE_STATUSES_OVERRIDE_MODEL_DEPLOYMENT.includes(deploymentStatus.kueueStatus.status)
  ) {
    return getDeploymentStatusSubtitleColor(deploymentStatus);
  }
  const messageStatus = condition.messageStatus ?? condition.status;
  return getMessageColor(messageStatus);
};

/** In-progress steps (e.g. waiting on Kueue) render a spinner instead of the default variant icon. */
const InProgressStepIcon: React.FC = () => (
  <Icon isInline>
    <InProgressIcon
      className="ai-u-spin"
      style={{ color: 'var(--pf-t--global--icon--color--brand--default)' }}
    />
  </Icon>
);

const ConditionDescription: React.FC<{
  condition: DeploymentCondition;
  deploymentStatus?: DeploymentStatus | null;
}> = ({ condition, deploymentStatus }) => {
  const messageStatus = condition.messageStatus ?? condition.status;
  const messageColor = getConditionMessageColor(condition, deploymentStatus);
  const showMessage =
    Boolean(condition.message) &&
    (messageStatus === 'False' || messageStatus === 'Warning' || messageStatus === 'Unknown');
  return (
    <>
      <ConditionTimestamp isoString={condition.lastTransitionTime} />
      {showMessage && (
        <Content
          component={ContentVariants.small}
          style={messageColor ? { color: messageColor } : undefined}
        >
          {condition.message && condition.type === CREATE_POD_CONDITION ? (
            <QueueNameText
              text={condition.message}
              queue={getDeploymentStatusSubtitleBoldText(deploymentStatus)}
            />
          ) : (
            condition.message
          )}
        </Content>
      )}
    </>
  );
};

const ConditionChildren: React.FC<{
  children: DeploymentCondition[];
  deploymentStatus?: DeploymentStatus | null;
}> = ({ children, deploymentStatus }) => (
  <ProgressStepper isVertical style={{ paddingTop: 'var(--pf-t--global--spacer--sm)' }}>
    {children.map((child) => (
      <ProgressStep
        key={child.type}
        variant={getStepVariant(child.status)}
        icon={child.inProgress ? <InProgressStepIcon /> : undefined}
        aria-label={`${child.label}: ${child.status ?? 'pending'}`}
        id={`condition-child-${child.type}`}
        titleId={`condition-child-${child.type}-title`}
        description={<ConditionDescription condition={child} deploymentStatus={deploymentStatus} />}
        data-testid={`deployment-condition-${child.type}`}
      >
        {child.label}
      </ProgressStep>
    ))}
  </ProgressStepper>
);

const ConditionsProgressStepper: React.FC<{
  conditions: DeploymentCondition[];
  deploymentStatus?: DeploymentStatus | null;
}> = ({ conditions, deploymentStatus }) => (
  <ProgressStepper isVertical data-testid="deployment-status-steps">
    {conditions.map((condition) => (
      <ProgressStep
        key={condition.type}
        variant={getStepVariant(condition.status)}
        icon={condition.inProgress ? <InProgressStepIcon /> : undefined}
        aria-label={`${condition.label}: ${condition.status ?? 'pending'}`}
        id={`condition-${condition.type}`}
        titleId={`condition-${condition.type}-title`}
        description={
          <>
            <ConditionDescription condition={condition} deploymentStatus={deploymentStatus} />
            {condition.children && condition.children.length > 0 && (
              <ConditionChildren deploymentStatus={deploymentStatus}>
                {condition.children}
              </ConditionChildren>
            )}
          </>
        }
        data-testid={`deployment-condition-${condition.type}`}
      >
        {condition.label}
      </ProgressStep>
    ))}
  </ProgressStepper>
);

const PROGRESS_TAB = 'progress';
const RESOURCES_TAB = 'resources';
const EVENTS_TAB = 'events';
const LOGS_TAB = 'logs';

const DeploymentProgressDisclaimer: React.FC = () => (
  <HelperText data-testid="deployment-status-progress-disclaimer">
    <HelperTextItem
      variant="indeterminate"
      icon={<InfoCircleIcon style={{ color: PurpleColor.var }} />}
      style={{ fontWeight: BoldWeight.var }}
    >
      Steps may occur in any order, depending on the deployment type.
    </HelperTextItem>
  </HelperText>
);

const DeploymentKueueAlert: React.FC<{
  deploymentStatus?: DeploymentStatus | null;
  localQueueName?: string;
}> = ({ deploymentStatus, localQueueName }) => {
  const kueueStatus = deploymentStatus?.kueueStatus;
  if (
    !kueueStatus ||
    deploymentStatus.stoppedStates?.isStopped ||
    deploymentStatus.stoppedStates?.isStopping ||
    (kueueStatus.status !== KueueWorkloadStatus.Queued &&
      kueueStatus.status !== KueueWorkloadStatus.Admitted) ||
    (kueueStatus.status === KueueWorkloadStatus.Admitted &&
      !isModelDeploymentStarting(deploymentStatus.state, deploymentStatus.stoppedStates))
  ) {
    return null;
  }

  const { status, message, queueName } = kueueStatus;
  const title =
    status === KueueWorkloadStatus.Admitted
      ? 'Kueue has admitted this job, looking for available resources to start.'
      : `Queued: ${getHumanReadableKueueMessage(status, message, queueName ?? localQueueName)}`;
  const queuePosition = getQueuePosition(kueueStatus);

  return (
    <StackItem>
      <Alert variant="info" isInline title={title} data-testid="deployment-status-kueue-alert">
        {queuePosition && formatQueuePosition(queuePosition.position, queuePosition.queue)}
      </Alert>
    </StackItem>
  );
};

const DeploymentProgressTab: React.FC<{
  conditions: DeploymentCondition[];
  deploymentStatus?: DeploymentStatus | null;
}> = ({ conditions, deploymentStatus }) =>
  deploymentStatus?.state === ModelDeploymentState.DELETING ? (
    <Content component={ContentVariants.p} data-testid="deployment-deletion-progress">
      {deploymentStatus.message ||
        'Waiting for serving controllers to finish deleting this deployment.'}
    </Content>
  ) : (
    <Stack hasGutter>
      {deploymentStatus?.state === ModelDeploymentState.FAILED_TO_LOAD &&
      deploymentStatus.message ? (
        <StackItem>
          <Content component={ContentVariants.p} data-testid="deployment-failure-message">
            {deploymentStatus.message}
          </Content>
        </StackItem>
      ) : null}
      <StackItem>
        <DeploymentProgressDisclaimer />
      </StackItem>
      <StackItem>
        <ConditionsProgressStepper conditions={conditions} deploymentStatus={deploymentStatus} />
      </StackItem>
    </Stack>
  );

const DeploymentStatusModal: React.FC<DeploymentStatusModalProps> = ({
  deployment,
  onClose,
  onStopDeployment,
  onEditDeployment,
  isEditLoading,
}) => {
  const conditions = deployment.status?.conditions ?? [];
  const displayName = getDisplayNameFromK8sResource(deployment.model);
  const { namespace } = deployment.model.metadata;

  const { projects } = React.useContext(ProjectsContext);
  const project = projects.find((p) => p.metadata.name === namespace);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(project);
  const trackEvent = useTrackEvent();
  const localQueueName = deployment.model.metadata.labels?.[KUEUE_QUEUE_LABEL];
  const [canViewClusterQueue] = useAccessReview(
    { group: ClusterQueueModel.apiGroup, resource: ClusterQueueModel.plural, verb: 'get' },
    Boolean(isKueueFeatureEnabled && isProjectKueueEnabled),
  );
  // Tab visibility depends only on Kueue being enabled for this project — not on whether this
  // particular deployment has a queue label. A missing label is handled as an empty state inside
  // DeploymentResourcesTab, so the tab strip stays consistent across all deployment states.
  const showResourcesTab = Boolean(
    isKueueFeatureEnabled && isProjectKueueEnabled && canViewClusterQueue,
  );

  const showLogsTab = deployment.podDiscovery !== undefined;
  const logsIdentity = JSON.stringify([
    deployment.modelServingPlatformId,
    namespace,
    deployment.model.metadata.name,
    deployment.model.metadata.uid,
  ]);
  const [activeTab, setActiveTab] = React.useState<string>(PROGRESS_TAB);
  const logsVisible = showLogsTab && activeTab === LOGS_TAB;
  const [logsExpanded, setLogsExpanded] = React.useState(false);
  const eventDiscovery = useExtensions(isModelServingEventsDiscovery).find(
    ({ properties }) => properties.platform === deployment.modelServingPlatformId,
  )?.properties;
  const eventsPanelId = React.useId();
  // PatternFly prefixes the supplied Tab id when it renders the tab button.
  const eventsTabId = `${eventsPanelId}-tab`;
  const eventsVisible = activeTab === EVENTS_TAB && Boolean(eventDiscovery);
  // Progress, Resources, and Logs share one rendered panel; point their aria-controls at it so
  // PatternFly does not reference its default (never rendered) tab section ids.
  const contentPanelId = React.useId();
  const contentTabIdSuffix = React.useId();
  const contentPanelTab = logsVisible
    ? LOGS_TAB
    : showResourcesTab && activeTab === RESOURCES_TAB
    ? RESOURCES_TAB
    : PROGRESS_TAB;

  const trackModalAction = React.useCallback(
    (action: 'edit' | 'stop' | 'close') => {
      fireDeploymentStatusEvent(
        trackEvent,
        DeploymentTrackingEvent.STATUS_MODAL_ACTION_CLICKED,
        deployment,
        {
          action,
          outcome: action === 'close' ? TrackingOutcome.cancel : TrackingOutcome.submit,
          activeTab,
        },
      );
    },
    [activeTab, deployment, trackEvent],
  );

  const handleTabSelect = React.useCallback(
    (_event: React.MouseEvent<HTMLElement>, tabKey: string | number) => {
      const nextTab = String(tabKey);
      setActiveTab(nextTab);
      if (nextTab === PROGRESS_TAB) {
        fireDeploymentStatusEvent(
          trackEvent,
          DeploymentTrackingEvent.STATUS_PROGRESS_TAB_SELECTED,
          deployment,
        );
      } else if (nextTab === RESOURCES_TAB) {
        fireDeploymentStatusEvent(
          trackEvent,
          DeploymentTrackingEvent.STATUS_RESOURCES_TAB_SELECTED,
          deployment,
        );
      } else if (nextTab !== activeTab && (nextTab === EVENTS_TAB || nextTab === LOGS_TAB)) {
        const event =
          nextTab === EVENTS_TAB
            ? DeploymentDiagnosticsEvent.EVENTS_TAB_SELECTED
            : DeploymentDiagnosticsEvent.LOGS_TAB_SELECTED;
        fireDeploymentDiagnosticsEvent(
          trackEvent,
          event,
          getDiagnosticsTabProperties(
            deployment.model.kind,
            deployment.status?.state,
          ) satisfies DiagnosticsTrackingPayloads[typeof event],
        );
      }
    },
    [activeTab, deployment, trackEvent],
  );

  React.useEffect(() => {
    if (
      (!showResourcesTab && activeTab === RESOURCES_TAB) ||
      (!showLogsTab && activeTab === LOGS_TAB)
    ) {
      setActiveTab(PROGRESS_TAB);
    }
  }, [showResourcesTab, showLogsTab, activeTab]);

  return (
    <Modal
      appendTo={document.body}
      variant={logsVisible ? ModalVariant.large : ModalVariant.medium}
      width={logsVisible && logsExpanded ? '94vw' : undefined}
      isOpen
      onClose={() => {
        trackModalAction('close');
        onClose();
      }}
      data-testid="deployment-status-modal"
    >
      <ModalHeader
        data-testid="deployment-status-modal-header"
        title={
          <Flex gap={{ default: 'gapMd' }} alignItems={{ default: 'alignItemsCenter' }}>
            <FlexItem>{displayName}</FlexItem>
            <FlexItem>
              <ModelStatusIcon
                state={deployment.status?.state ?? ModelDeploymentState.UNKNOWN}
                stoppedStates={deployment.status?.stoppedStates}
                kueueStatus={deployment.status?.kueueStatus}
                isCompact
                variant="filled"
              />
            </FlexItem>
          </Flex>
        }
        description="Model deployment status"
      />
      <ModalBody>
        <Stack hasGutter>
          <DeploymentKueueAlert
            deploymentStatus={deployment.status}
            localQueueName={localQueueName}
          />
          <StackItem>
            <Tabs
              activeKey={activeTab}
              onSelect={handleTabSelect}
              aria-label="Deployment status tabs"
              data-testid="deployment-status-tabs"
            >
              <Tab
                id={contentTabIdSuffix}
                tabContentId={contentPanelId}
                eventKey={PROGRESS_TAB}
                aria-label={PROGRESS_TAB}
                title={<TabTitleText>Progress</TabTitleText>}
                data-testid="deployment-status-progress-tab"
              />
              {showResourcesTab && (
                <Tab
                  id={contentTabIdSuffix}
                  tabContentId={contentPanelId}
                  eventKey={RESOURCES_TAB}
                  aria-label={RESOURCES_TAB}
                  title={<TabTitleText>Resources</TabTitleText>}
                  data-testid="deployment-status-resources-tab"
                />
              )}
              {eventDiscovery && (
                <Tab
                  id={eventsTabId}
                  tabContentId={eventsPanelId}
                  eventKey={EVENTS_TAB}
                  title={<TabTitleText>Events</TabTitleText>}
                  data-testid="deployment-status-events-tab"
                />
              )}
              {showLogsTab && (
                <Tab
                  id={contentTabIdSuffix}
                  tabContentId={contentPanelId}
                  eventKey={LOGS_TAB}
                  title={<TabTitleText>Logs</TabTitleText>}
                />
              )}
            </Tabs>
          </StackItem>
          <StackItem
            role="tabpanel"
            // Match PatternFly's TabContent so text-only panels still get one Tab stop.
            tabIndex={0}
            id={contentPanelId}
            aria-labelledby={`pf-tab-${contentPanelTab}-${contentTabIdSuffix}`}
            hidden={eventsVisible}
          >
            {logsVisible ? (
              <DeploymentLogsTab
                key={logsIdentity}
                deployment={deployment}
                isExpanded={logsExpanded}
                onToggleExpand={() => setLogsExpanded((expanded) => !expanded)}
              />
            ) : showResourcesTab && activeTab === RESOURCES_TAB && namespace ? (
              <DeploymentResourcesTab
                localQueueName={localQueueName}
                namespace={namespace}
                deploymentName={deployment.model.metadata.name}
              />
            ) : (
              <DeploymentProgressTab conditions={conditions} deploymentStatus={deployment.status} />
            )}
          </StackItem>
          {/* Mount with the modal so fetching starts early and survives tab switches. */}
          {eventDiscovery && (
            <DeploymentEventsTabContainer
              // Reset watches, filters, and paused rows when the deployment changes, even if its name doesn't.
              key={JSON.stringify([
                deployment.modelServingPlatformId,
                namespace,
                deployment.model.metadata.uid,
              ])}
              deployment={deployment}
              discovery={eventDiscovery}
              visible={eventsVisible}
              panelId={eventsPanelId}
              tabId={`pf-tab-${EVENTS_TAB}-${eventsTabId}`}
            />
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Flex gap={{ default: 'gapMd' }}>
          {onStopDeployment && (
            <FlexItem>
              <Button
                variant="primary"
                isDanger
                onClick={() => {
                  trackModalAction('stop');
                  onStopDeployment();
                }}
                data-testid="deployment-status-stop-button"
              >
                Stop deployment
              </Button>
            </FlexItem>
          )}
          {onEditDeployment && (
            <FlexItem>
              <Button
                variant="link"
                onClick={() => {
                  trackModalAction('edit');
                  onEditDeployment();
                }}
                isDisabled={isEditLoading}
                icon={isEditLoading ? <Spinner size="sm" /> : undefined}
                data-testid="deployment-status-edit-button"
              >
                {isEditLoading ? 'Loading deployment...' : 'Edit deployment'}
              </Button>
            </FlexItem>
          )}
        </Flex>
      </ModalFooter>
    </Modal>
  );
};

export default DeploymentStatusModal;
