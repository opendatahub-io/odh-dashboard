import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Alert,
  Button,
  Flex,
  FlexItem,
  Spinner,
  Stack,
  StackItem,
  Tooltip,
} from '@patternfly/react-core';
import { CompressIcon, DownloadIcon, ExpandIcon, InfoCircleIcon } from '@patternfly/react-icons';
import type { PodKind } from '@odh-dashboard/k8s-core';
import { SimpleSelect } from '@odh-dashboard/ui-core';
import DeploymentLogViewer, { DEPLOYMENT_LOG_VIEWER_HEIGHT } from './DeploymentLogViewer';
import { PodLogSnapshotStatus, useDeploymentLogSnapshot } from './useDeploymentLogSnapshot';
import {
  DeploymentDiagnosticsEvent,
  fireDeploymentDiagnosticsEvent,
  type DiagnosticsTrackingPayloads,
  type LogSelector,
} from '../../../shared/tracking/deploymentDiagnosticsTracking';
import type { Deployment } from '../../../../extension-points';

const unavailable = 'The selected Pod or container is no longer available.';
const denied = 'Insufficient permissions to view container logs.';

const commonPodRoles = new Map([
  ['leader', 'Leader'],
  ['worker', 'Worker'],
]);

const getCommonPodRole = (labels: PodKind['metadata']['labels']): string | undefined => {
  for (const key of ['app.kubernetes.io/component', 'component']) {
    const value = labels?.[key];
    const role = value ? commonPodRoles.get(value) : undefined;
    if (role) {
      return role;
    }
  }
  return undefined;
};
type MaxWidthStyle = React.CSSProperties & Record<'--pf-v6-u-max-width--MaxWidth', string>;
const podWidth: MaxWidthStyle = { '--pf-v6-u-max-width--MaxWidth': 'min(18rem, 100%)' };
const expandedSelectWidth: MaxWidthStyle = { '--pf-v6-u-max-width--MaxWidth': '100%' };
const fullToggleLabel = (name: string) => (
  <span className="pf-v6-u-text-wrap pf-v6-u-text-break-word" title={name}>
    {name}
  </span>
);

type DeploymentLogsTabProps = {
  deployment: Deployment;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
};

const DeploymentLogsTab: React.FC<DeploymentLogsTabProps> = ({
  deployment,
  isExpanded = false,
  onToggleExpand,
}) => {
  // Reserve space for the modal header, tabs, toolbar, and footer.
  const paneHeight = isExpanded ? 'max(10rem, calc(92dvh - 20rem))' : DEPLOYMENT_LOG_VIEWER_HEIGHT;
  const expandLabel = isExpanded ? 'Collapse logs' : 'Expand logs';
  const trackEvent = useTrackEvent();
  const [selectedUid, setSelectedUid] = React.useState<string>();
  const [selectedContainer, setSelectedContainer] = React.useState<string>();
  const [previous, setPrevious] = React.useState(false);
  const discovery = deployment.podDiscovery;
  const pods = (discovery?.pods ?? []).toSorted((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );
  const uid = selectedUid ?? pods[0]?.metadata.uid;
  // Preserve the first choice across watch updates as well as a user's explicit choice.
  if (!selectedUid && uid) {
    setSelectedUid(uid);
  }
  const pod = pods.find((candidate) => candidate.metadata.uid === uid);
  const regular = pod?.spec.containers ?? [];
  const init = pod?.spec.initContainers ?? [];
  const annotation = pod?.metadata.annotations?.['kubectl.kubernetes.io/default-container'];
  const defaultContainer =
    regular.find(({ name }) => name === annotation)?.name ??
    regular.at(0)?.name ??
    init.at(0)?.name;
  const container = selectedContainer ?? defaultContainer;
  if (!selectedContainer && container) {
    setSelectedContainer(container);
  }
  const hasContainer =
    regular.some(({ name }) => name === container) || init.some(({ name }) => name === container);
  const target =
    uid && pod && container && hasContainer && !discovery?.error
      ? { podUid: uid, podName: pod.metadata.name, containerName: container, previous }
      : undefined;
  const { state, refresh } = useDeploymentLogSnapshot(deployment.model.metadata.namespace, target);
  const appliedText = state.status === PodLogSnapshotStatus.READY ? state.text : undefined;
  const viewer = React.useMemo(
    () =>
      appliedText ? (
        <DeploymentLogViewer text={appliedText} height={paneHeight} />
      ) : (
        <>The selected container produced no log output.</>
      ),
    [appliedText, paneHeight],
  );

  const checking =
    state.status === PodLogSnapshotStatus.CHECKING_ACCESS ||
    (!discovery?.loaded && !discovery?.error && !target);
  const restricted =
    state.status === PodLogSnapshotStatus.DENIED ||
    state.status === PodLogSnapshotStatus.ACCESS_ERROR;

  const options = (containers: typeof regular) =>
    containers.map(({ name }) => ({ key: name, label: name }));
  const groupedOptions = [
    { key: 'regular', label: 'Containers', options: options(regular) },
    { key: 'init', label: 'Init containers', options: options(init) },
  ].filter((group) => group.options.length > 0);

  const loading = (
    <Flex
      justifyContent={{ default: 'justifyContentCenter' }}
      alignItems={{ default: 'alignItemsCenter' }}
      style={{ minHeight: paneHeight }}
    >
      <Spinner aria-label="Loading container logs" />
    </Flex>
  );
  const renderSnapshot = () => {
    if (restricted) {
      return (
        <Alert
          isInline
          variant="danger"
          title={
            state.status === PodLogSnapshotStatus.DENIED
              ? denied
              : 'Could not check permission to view container logs.'
          }
        />
      );
    }
    if (checking) return loading;
    if (discovery?.error) {
      return <Alert isInline variant="danger" title="Could not load Pods for this deployment." />;
    }
    if (!pods.length && !uid) return <>No Pods are available for this deployment yet.</>;
    switch (state.status) {
      case PodLogSnapshotStatus.NO_TARGET:
      case PodLogSnapshotStatus.UNAVAILABLE:
        return <Alert isInline variant="warning" title={unavailable} />;
      case PodLogSnapshotStatus.NOT_STARTED:
        return (
          <Alert
            isInline
            variant="info"
            title="This container has not started yet. Refresh to check for logs again."
          />
        );
      case PodLogSnapshotStatus.PREVIOUS_UNAVAILABLE:
        return (
          <Alert
            isInline
            variant="info"
            title="No previous container instance logs are available."
          />
        );
      case PodLogSnapshotStatus.FETCH_ERROR:
        return <Alert isInline variant="danger" title="Could not fetch container logs." />;
      case PodLogSnapshotStatus.LOADING:
        return loading;
      case PodLogSnapshotStatus.READY:
        return viewer;
      default:
        return null;
    }
  };

  const downloadSnapshot = () => {
    if (!target || state.status !== PodLogSnapshotStatus.READY || !state.text) {
      return;
    }
    const timestamp = new Date(state.lastRefreshedAt).toISOString().replace(/[:.]/g, '-');
    const instance = target.previous ? 'previous' : 'current';
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([state.text], { type: 'text/plain' }));
    link.href = url;
    link.download = `${target.podName}-${target.containerName}-${instance}-${timestamp}.log`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    fireDeploymentDiagnosticsEvent(
      trackEvent,
      DeploymentDiagnosticsEvent.LOG_SNAPSHOT_DOWNLOAD_CLICKED,
      {
        instance,
      } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_SNAPSHOT_DOWNLOAD_CLICKED],
    );
  };

  const refreshing = state.status === PodLogSnapshotStatus.READY && state.refreshing;
  const hasNewOutput =
    state.status === PodLogSnapshotStatus.READY && !refreshing && !previous && state.hasNewOutput;

  const trackSelectorOpen = (selector: LogSelector, optionCount: number) => {
    fireDeploymentDiagnosticsEvent(trackEvent, DeploymentDiagnosticsEvent.LOG_SELECTOR_OPENED, {
      selector,
      hasMultipleOptions: optionCount > 1,
    } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_SELECTOR_OPENED]);
  };

  return (
    <Stack hasGutter>
      <StackItem>
        <Flex gap={{ default: 'gapSm' }}>
          <FlexItem
            className="pf-v6-u-min-width pf-v6-u-max-width"
            style={isExpanded ? expandedSelectWidth : podWidth}
          >
            <SimpleSelect
              ariaLabel="Pod"
              dataTestId="deployment-log-pod"
              previewDescription={false}
              isDisabled={checking || restricted || Boolean(discovery?.error)}
              toggleProps={{
                className: 'pf-v6-u-max-width',
                style: isExpanded ? expandedSelectWidth : podWidth,
                isInForm: true,
              }}
              toggleLabel={isExpanded && pod ? fullToggleLabel(pod.metadata.name) : undefined}
              popperProps={{ maxWidth: 'calc(100vw - 2rem)' }}
              placeholder="Select a Pod"
              value={pod?.metadata.uid}
              groupedOptions={[
                {
                  key: 'pods',
                  label: 'Pods',
                  options: pods.flatMap(({ metadata }) =>
                    metadata.uid
                      ? [
                          {
                            key: metadata.uid,
                            label: metadata.name,
                            dropdownLabel: <span title={metadata.name}>{metadata.name}</span>,
                            description:
                              discovery?.rolesByUid?.[metadata.uid] ??
                              getCommonPodRole(metadata.labels),
                          },
                        ]
                      : [],
                  ),
                },
              ]}
              onMenuOpen={() =>
                trackSelectorOpen(
                  'pod',
                  pods.filter(({ metadata }) => Boolean(metadata.uid)).length,
                )
              }
              onChange={(value) => {
                if (value !== uid) {
                  fireDeploymentDiagnosticsEvent(
                    trackEvent,
                    DeploymentDiagnosticsEvent.LOG_TARGET_CHANGED,
                    {
                      selector: 'pod',
                    } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_TARGET_CHANGED],
                  );
                }
                setSelectedUid(value);
                setSelectedContainer(undefined);
                setPrevious(false);
              }}
              autoSelectOnlyOption={false}
            />
          </FlexItem>
          <FlexItem
            className={isExpanded ? 'pf-v6-u-min-width pf-v6-u-max-width' : undefined}
            style={isExpanded ? expandedSelectWidth : undefined}
          >
            <SimpleSelect
              ariaLabel="Container"
              dataTestId="deployment-log-container"
              toggleProps={{
                isInForm: true,
                ...(isExpanded
                  ? { className: 'pf-v6-u-max-width', style: expandedSelectWidth }
                  : {}),
              }}
              toggleLabel={
                isExpanded && hasContainer && container ? fullToggleLabel(container) : undefined
              }
              popperProps={{ maxWidth: 'calc(100vw - 2rem)' }}
              placeholder="Select a container"
              value={hasContainer ? container : undefined}
              groupedOptions={groupedOptions}
              isDisabled={!pod || checking || restricted || Boolean(discovery?.error)}
              onMenuOpen={() => trackSelectorOpen('container', regular.length + init.length)}
              onChange={(value) => {
                if (value !== container) {
                  fireDeploymentDiagnosticsEvent(
                    trackEvent,
                    DeploymentDiagnosticsEvent.LOG_TARGET_CHANGED,
                    {
                      selector: 'container',
                    } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_TARGET_CHANGED],
                  );
                }
                setSelectedContainer(value);
                setPrevious(false);
              }}
              autoSelectOnlyOption={false}
            />
          </FlexItem>
          <FlexItem>
            <SimpleSelect
              ariaLabel="Container instance"
              dataTestId="deployment-log-instance"
              toggleProps={{ isInForm: true }}
              popperProps={{ maxWidth: 'calc(100vw - 2rem)' }}
              value={previous ? 'previous' : 'current'}
              options={[
                { key: 'current', label: 'Current' },
                { key: 'previous', label: 'Previous' },
              ]}
              isDisabled={!target || checking || restricted}
              onMenuOpen={() => trackSelectorOpen('instance', 2)}
              onChange={(value) => {
                if (
                  (value === 'current' || value === 'previous') &&
                  (value === 'previous') !== previous
                ) {
                  setPrevious(value === 'previous');
                  fireDeploymentDiagnosticsEvent(
                    trackEvent,
                    DeploymentDiagnosticsEvent.LOG_INSTANCE_SELECTED,
                    {
                      instance: value,
                    } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_INSTANCE_SELECTED],
                  );
                }
              }}
            />
          </FlexItem>
          <FlexItem>
            <Tooltip
              // Popper doesn't reposition when the modal resizes without a viewport resize.
              key={isExpanded ? 'expanded' : 'default'}
              content="New log output is available."
              data-testid="deployment-log-refresh-cue"
              trigger="manual"
              isVisible={hasNewOutput}
            >
              <Button
                variant={hasNewOutput ? 'primary' : 'secondary'}
                data-testid="deployment-log-refresh"
                onClick={() => {
                  refresh();
                  fireDeploymentDiagnosticsEvent(
                    trackEvent,
                    DeploymentDiagnosticsEvent.LOG_REFRESH_CLICKED,
                    {
                      instance: previous ? 'previous' : 'current',
                      newOutputIndicated: hasNewOutput,
                    } satisfies DiagnosticsTrackingPayloads[DeploymentDiagnosticsEvent.LOG_REFRESH_CLICKED],
                  );
                }}
                isLoading={refreshing}
                isDisabled={
                  !target ||
                  checking ||
                  restricted ||
                  state.status === PodLogSnapshotStatus.LOADING ||
                  refreshing
                }
                icon={hasNewOutput ? <InfoCircleIcon aria-hidden /> : undefined}
              >
                Refresh
              </Button>
            </Tooltip>
            <span className="pf-v6-screen-reader" role="status" aria-live="polite">
              {hasNewOutput ? 'New log output is available.' : ''}
            </span>
          </FlexItem>
          <FlexItem align={{ default: 'alignRight' }}>
            <Tooltip content="Download snapshot">
              <Button
                variant="plain"
                aria-label="Download snapshot"
                data-testid="deployment-log-download"
                icon={<DownloadIcon />}
                isAriaDisabled={!target || !appliedText}
                onClick={downloadSnapshot}
              />
            </Tooltip>
          </FlexItem>
          {onToggleExpand && (
            <FlexItem>
              <Tooltip content={expandLabel}>
                <Button
                  variant="plain"
                  aria-label={expandLabel}
                  icon={isExpanded ? <CompressIcon /> : <ExpandIcon />}
                  onClick={onToggleExpand}
                />
              </Tooltip>
            </FlexItem>
          )}
        </Flex>
      </StackItem>
      <StackItem>
        {state.status === PodLogSnapshotStatus.READY && !checking ? (
          <>Snapshot · last refreshed {new Date(state.lastRefreshedAt).toLocaleTimeString()}</>
        ) : (
          <span aria-hidden="true">&nbsp;</span>
        )}
      </StackItem>
      <StackItem>
        <div data-testid="deployment-log-pane" style={{ minHeight: paneHeight }}>
          {renderSnapshot()}
        </div>
      </StackItem>
    </Stack>
  );
};

export default DeploymentLogsTab;
