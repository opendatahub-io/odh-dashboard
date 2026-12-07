import React from 'react';
import {
  Button,
  Flex,
  FlexItem,
  Icon,
  MenuToggle,
  Popover,
  Spinner,
  Tooltip,
} from '@patternfly/react-core';
import { ExclamationTriangleIcon, RhUiEllipsisVerticalFillIcon } from '@patternfly/react-icons';
import { Td, Tbody } from '@patternfly/react-table';
import {
  ResourceActionsColumn,
  ResourceTr,
  ResourceNameTooltip,
  StateActionToggle,
} from '@odh-dashboard/ui-core';
import { getDisplayNameFromK8sResource, SchedulingType } from '@odh-dashboard/k8s-core';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import {
  useHardwareProfileBindingState,
  MODEL_SERVING_VISIBILITY,
} from '@odh-dashboard/hardware-profiles/shared';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import UnderlinedTruncateButton from '@odh-dashboard/ui-core/components/UnderlinedTruncateButton';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import {
  ModelStatusIcon,
  getDeploymentStatusSubtitle,
  getDeploymentStatusSubtitleColor,
} from '@odh-dashboard/model-serving/shared/components';
import { DeploymentHardwareProfileCell } from './DeploymentHardwareProfileCell';
import { DeploymentRowExpandedSection } from './DeploymentsTableRowExpandedSection';
import { useNavigateToDeploymentWizard } from '../../deploymentWizard/useNavigateToDeploymentWizard';
import DeploymentCapabilities from '../DeploymentCapabilities';
import DeploymentLastDeployed from '../DeploymentLastDeployed';
import DeploymentStatus from '../DeploymentStatus';
import DeployedModelsVersion from '../DeployedModelsVersion';
import ModelServingStopModal from '../ModelServingStopModal';
import DeploymentStatusModal from '../DeploymentStatusModal';
import {
  useDeploymentExtension,
  useResolvedDeploymentExtension,
} from '../../../concepts/extensionUtils';
import {
  Deployment,
  DeploymentsTableColumn,
  isModelServingMetricsExtension,
  isModelServingStartStopAction,
  type DeployedModelServingDetails,
} from '../../../../extension-points';
import { isModelServingDeploymentFormDataExtension } from '../../../../extension-points/deployment-wizard';
import { useModelDeploymentNotification } from '../../../concepts/useModelDeploymentNotification';
import { useModelResourceAccess } from '../../../concepts/useModelResourceAccess';
import { DeploymentMetricsLink } from '../../metrics/DeploymentMetricsLink';
import { shouldShowDeploymentMetricsLink } from '../../../concepts/deploymentUtils';
import useStopModalPreference from '../../../concepts/useStopModalPreference';
import { ExtensionDataEntry } from '../../../concepts/extensionHelpers/usePlatformExtensionDataMap';
import {
  DeploymentTrackingEvent,
  fireDeploymentStatusEvent,
} from '../../../shared/tracking/deploymentTracking';

export const DeploymentRow: React.FC<{
  deployment: Deployment;
  platformColumns: DeploymentsTableColumn[];
  onDelete: (deployment: Deployment) => void;
  rowIndex: number;
  showExpandedToggle?: boolean;
  showCapabilities?: boolean;
  servingDetailsEntry?: ExtensionDataEntry<DeployedModelServingDetails>;
}> = ({
  deployment,
  platformColumns,
  onDelete,
  rowIndex,
  showExpandedToggle,
  showCapabilities,
  servingDetailsEntry,
}) => {
  const isDeleting = Boolean(deployment.model.metadata.deletionTimestamp);
  const metricsExtension = useDeploymentExtension(isModelServingMetricsExtension, deployment);

  const startStopActionExtension = useDeploymentExtension(
    isModelServingStartStopAction,
    deployment,
  );
  const [isExpanded, setExpanded] = React.useState(false);
  const [dontShowModalValue] = useStopModalPreference();
  const [isOpenConfirm, setOpenConfirm] = React.useState(false);
  const [isStatusModalOpen, setStatusModalOpen] = React.useState(false);
  const [isEditLoading, setEditLoading] = React.useState(false);
  const [hasOpenedActions, setHasOpenedActions] = React.useState(false);

  const { watchDeployment } = useModelDeploymentNotification(deployment);

  const { projects } = React.useContext(ProjectsContext);
  const { namespace, name } = deployment.model.metadata;
  const resource = { platformId: deployment.modelServingPlatformId, namespace, name };
  const stoppedStates = deployment.status?.stoppedStates;
  const { podDiscovery } = deployment;
  const runtimeStateUnknown =
    !stoppedStates && podDiscovery !== undefined && (!podDiscovery.loaded || !!podDiscovery.error);
  const editAccess = useModelResourceAccess({
    ...resource,
    verb: 'update',
    enabled: hasOpenedActions || isStatusModalOpen,
  });
  const deleteAccess = useModelResourceAccess({
    ...resource,
    verb: 'delete',
    enabled: hasOpenedActions,
  });
  const patchAccess = useModelResourceAccess({
    ...resource,
    verb: 'patch',
    enabled: Boolean(
      startStopActionExtension &&
        !runtimeStateUnknown &&
        (stoppedStates || isStatusModalOpen || isOpenConfirm),
    ),
  });
  const project = projects.find((p) => p.metadata.name === namespace);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(project);
  const trackEvent = useTrackEvent();
  const [bindingStateInfo, bindingStateLoaded, bindingStateLoadError] =
    useHardwareProfileBindingState(deployment.model, MODEL_SERVING_VISIBILITY);
  const isStoppedOrStopping = Boolean(
    deployment.status?.stoppedStates?.isStopped || deployment.status?.stoppedStates?.isStopping,
  );
  const hardwareProfile = bindingStateInfo?.profile;
  const directQueueName = deployment.model.metadata.labels?.[KUEUE_QUEUE_LABEL];
  const hasLocalQueueAssigned = hardwareProfile
    ? hardwareProfile.spec.scheduling?.type === SchedulingType.QUEUE &&
      Boolean(hardwareProfile.spec.scheduling.kueue?.localQueueName)
    : Boolean(directQueueName);
  const showKueueAnomalyIndicator =
    !isDeleting &&
    isKueueFeatureEnabled &&
    isProjectKueueEnabled &&
    !isStoppedOrStopping &&
    bindingStateLoaded &&
    !bindingStateLoadError &&
    !hasLocalQueueAssigned;

  const navigateToDeploymentWizard = useNavigateToDeploymentWizard(deployment);
  const statusSubtitle = getDeploymentStatusSubtitle(deployment.status);
  const retryPatchAccess = patchAccess.retry;

  const openStatusModal = React.useCallback(() => {
    retryPatchAccess?.();
    fireDeploymentStatusEvent(trackEvent, DeploymentTrackingEvent.STATUS_LOG_VIEWED, deployment);
    setStatusModalOpen(true);
  }, [deployment, retryPatchAccess, trackEvent]);

  const [formDataExtension, formDataResolved] = useResolvedDeploymentExtension(
    isModelServingDeploymentFormDataExtension,
    deployment,
  );
  const hardwareProfilePaths = formDataExtension?.properties.hardwareProfilePaths;
  const pathsLoaded = formDataResolved && !!hardwareProfilePaths;

  const onStart = React.useCallback(() => {
    if (!startStopActionExtension) return;
    startStopActionExtension.properties
      .patchDeploymentStoppedStatus()
      .then(async (resolvedFunction) => {
        await resolvedFunction(deployment, false);
        // Start watching for deployment status changes
        watchDeployment();
      });
  }, [deployment, startStopActionExtension, watchDeployment]);

  const onStop = React.useCallback(() => {
    if (dontShowModalValue) {
      startStopActionExtension?.properties
        .patchDeploymentStoppedStatus()
        .then((resolvedFunction) => resolvedFunction(deployment, true));
    } else {
      setOpenConfirm(true);
    }
  }, [dontShowModalValue, deployment, startStopActionExtension]);

  let stateToggle: React.ReactNode = '-';
  if (startStopActionExtension && stoppedStates) {
    if (!patchAccess.loaded) {
      stateToggle = <Spinner size="md" aria-label="Checking access to start or stop deployment" />;
    } else if (patchAccess.allowed) {
      stateToggle = (
        <StateActionToggle
          currentState={stoppedStates}
          onStart={onStart}
          onStop={onStop}
          isDisabled={isDeleting}
        />
      );
    } else if (retryPatchAccess) {
      stateToggle = (
        <Tooltip content={patchAccess.reason}>
          <Button variant="link" isInline onClick={retryPatchAccess}>
            Retry access check
          </Button>
        </Tooltip>
      );
    }
  }

  const row = (
    <>
      <ResourceTr resource={deployment.model}>
        {showExpandedToggle &&
          (pathsLoaded ? (
            <Td
              {...{
                'data-testid': `${deployment.modelServingPlatformId}-model-row-item`,
                expand: {
                  rowIndex,
                  expandId: `${deployment.modelServingPlatformId}-model-row-item`,
                  isExpanded,
                  onToggle: () => setExpanded(!isExpanded),
                },
              }}
            />
          ) : (
            <Td />
          ))}
        <Td dataLabel="Name">
          <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
            <FlexItem>
              <ResourceNameTooltip resource={deployment.model}>
                {!isDeleting && shouldShowDeploymentMetricsLink(deployment, metricsExtension) ? (
                  <DeploymentMetricsLink deployment={deployment} />
                ) : (
                  <span data-testid="deployed-model-name">
                    {getDisplayNameFromK8sResource(deployment.model)}
                  </span>
                )}
              </ResourceNameTooltip>
            </FlexItem>
            {showKueueAnomalyIndicator && (
              <FlexItem>
                <Popover
                  aria-label="Kueue scheduling not enabled"
                  bodyContent="This model deployment doesn't use Kueue scheduling. To enable it, edit the deployment and assign a hardware profile with a local queue."
                  data-testid="kueue-anomaly-popover"
                >
                  <Icon
                    role="button"
                    status="warning"
                    data-testid="kueue-anomaly-indicator"
                    aria-label="Model deployment bypasses Kueue queue management"
                    tabIndex={0}
                    style={{ cursor: 'pointer' }}
                  >
                    <ExclamationTriangleIcon />
                  </Icon>
                </Popover>
              </FlexItem>
            )}
          </Flex>
        </Td>
        {platformColumns.map((column) => (
          <Td key={column.field} dataLabel={column.label}>
            {column.cellRenderer(deployment, column.field)}
          </Td>
        ))}
        <Td dataLabel="Deployment resource">
          <DeployedModelsVersion
            deployment={deployment}
            servingDetailsEntry={servingDetailsEntry}
          />
        </Td>
        <Td dataLabel="Inference endpoints">
          <DeploymentStatus
            deployment={deployment}
            stoppedStates={deployment.status?.stoppedStates}
          />
        </Td>
        {formDataResolved ? (
          <DeploymentHardwareProfileCell
            deployment={deployment}
            bindingStateInfo={bindingStateInfo}
            bindingStateLoaded={bindingStateLoaded}
            bindingStateLoadError={bindingStateLoadError}
          />
        ) : (
          <Td dataLabel="Hardware profile">
            <Spinner size="md" />
          </Td>
        )}
        {showCapabilities && (
          <Td dataLabel="Capabilities">
            <DeploymentCapabilities deployment={deployment} />
          </Td>
        )}
        <Td dataLabel="Last deployed">
          <DeploymentLastDeployed deployment={deployment} />
        </Td>
        <Td dataLabel="Status">
          <Flex direction={{ default: 'column' }} gap={{ default: 'gapXs' }}>
            <FlexItem>
              <ModelStatusIcon
                state={deployment.status?.state ?? ModelDeploymentState.UNKNOWN}
                bodyContent={deployment.status?.message}
                defaultHeaderContent="Inference Service Status"
                stoppedStates={deployment.status?.stoppedStates}
                kueueStatus={deployment.status?.kueueStatus}
                onClick={openStatusModal}
                isCompact
              />
            </FlexItem>
            {statusSubtitle != null && (
              <FlexItem>
                <UnderlinedTruncateButton
                  data-testid="deployment-status-subtitle"
                  content={statusSubtitle}
                  color={getDeploymentStatusSubtitleColor(deployment.status)}
                  onClick={openStatusModal}
                />
              </FlexItem>
            )}
          </Flex>
        </Td>
        <Td dataLabel="State toggle">{stateToggle}</Td>
        <Td isActionCell>
          <ResourceActionsColumn
            resource={deployment.model}
            actionsToggle={({ onToggle, isOpen, isDisabled, toggleRef }) => (
              <MenuToggle
                aria-label="Kebab toggle"
                ref={toggleRef}
                isExpanded={isOpen}
                isDisabled={isDisabled}
                variant="plain"
                icon={<RhUiEllipsisVerticalFillIcon />}
                onClick={(event) => {
                  if (!isOpen) {
                    setHasOpenedActions(true);
                    editAccess.retry?.();
                    deleteAccess.retry?.();
                  }
                  onToggle(event);
                }}
              />
            )}
            items={[
              {
                title: <span data-testid="edit-inference-service-action">Edit</span>,
                isAriaDisabled: !editAccess.allowed,
                tooltipProps: editAccess.reason ? { content: editAccess.reason } : undefined,
                onClick: () => {
                  if (editAccess.allowed) {
                    navigateToDeploymentWizard(namespace);
                  }
                },
              },
              { isSeparator: true },
              {
                title: <span data-testid="delete-inference-service-action">Delete</span>,
                isAriaDisabled: !deleteAccess.allowed,
                tooltipProps: deleteAccess.reason ? { content: deleteAccess.reason } : undefined,
                onClick: () => {
                  if (deleteAccess.allowed) {
                    onDelete(deployment);
                  }
                },
              },
            ]}
          />
        </Td>
      </ResourceTr>
      {showExpandedToggle && pathsLoaded && (
        <DeploymentRowExpandedSection
          deployment={deployment}
          isVisible={isExpanded}
          hardwareProfilePaths={hardwareProfilePaths}
          hardwareProfile={hardwareProfile}
        />
      )}
      {isOpenConfirm && startStopActionExtension && (
        <ModelServingStopModal
          modelName={getDisplayNameFromK8sResource(deployment.model)}
          title="Stop model deployment?"
          onClose={(confirmStatus: boolean) => {
            setOpenConfirm(false);
            if (
              confirmStatus &&
              patchAccess.allowed &&
              !runtimeStateUnknown &&
              !stoppedStates?.isStopped
            ) {
              startStopActionExtension.properties
                .patchDeploymentStoppedStatus()
                .then((resolvedFunction) => resolvedFunction(deployment, true));
            }
          }}
        />
      )}
      {isStatusModalOpen && (
        <DeploymentStatusModal
          deployment={deployment}
          onClose={() => {
            setStatusModalOpen(false);
            setEditLoading(false);
          }}
          onStopDeployment={
            !isDeleting &&
            patchAccess.allowed &&
            startStopActionExtension &&
            !runtimeStateUnknown &&
            !stoppedStates?.isStopped
              ? () => {
                  setStatusModalOpen(false);
                  onStop();
                }
              : undefined
          }
          onEditDeployment={
            !isDeleting && editAccess.allowed
              ? () => {
                  setEditLoading(true);
                  navigateToDeploymentWizard(deployment.model.metadata.namespace);
                }
              : undefined
          }
          isEditLoading={isEditLoading}
        />
      )}
    </>
  );

  return showExpandedToggle ? <Tbody isExpanded={isExpanded}>{row}</Tbody> : row;
};
