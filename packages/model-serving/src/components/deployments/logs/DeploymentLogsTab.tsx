import React from 'react';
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
import { InfoCircleIcon } from '@patternfly/react-icons';
import { SimpleSelect } from '@odh-dashboard/ui-core';
import DeploymentLogViewer, { DEPLOYMENT_LOG_VIEWER_HEIGHT } from './DeploymentLogViewer';
import { PodLogSnapshotStatus, useDeploymentLogSnapshot } from './useDeploymentLogSnapshot';
import type { Deployment } from '../../../../extension-points';

const unavailable = 'The selected Pod or container is no longer available.';
const denied = 'Insufficient permissions to view container logs.';
const podWidth: React.CSSProperties & Record<'--pf-v6-u-max-width--MaxWidth', string> = {
  '--pf-v6-u-max-width--MaxWidth': 'min(18rem, 100%)',
};

const DeploymentLogsTab: React.FC<{ deployment: Deployment }> = ({ deployment }) => {
  const [selectedUid, setSelectedUid] = React.useState<string>();
  const [selectedContainer, setSelectedContainer] = React.useState<string>();
  const [previous, setPrevious] = React.useState(false);
  const [freshnessDismissed, setFreshnessDismissed] = React.useState(false);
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
        <DeploymentLogViewer text={appliedText} />
      ) : (
        <>The selected container produced no log output.</>
      ),
    [appliedText],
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
      style={{ minHeight: DEPLOYMENT_LOG_VIEWER_HEIGHT }}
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
    if (discovery?.error)
      return <Alert isInline variant="danger" title="Could not load Pods for this deployment." />;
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

  const refreshing = state.status === PodLogSnapshotStatus.READY && state.refreshing;
  const hasNewOutput =
    state.status === PodLogSnapshotStatus.READY && !refreshing && !previous && state.hasNewOutput;
  if (!hasNewOutput && freshnessDismissed) {
    setFreshnessDismissed(false);
  }
  const showFreshnessTooltip = hasNewOutput && !freshnessDismissed;
  React.useEffect(() => {
    if (!showFreshnessTooltip) {
      return undefined;
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setFreshnessDismissed(true);
      }
    };
    // Dismiss the tooltip before the status modal handles Escape.
    window.addEventListener('keydown', dismissOnEscape, true);
    return () => window.removeEventListener('keydown', dismissOnEscape, true);
  }, [showFreshnessTooltip]);

  return (
    <Stack hasGutter>
      <StackItem>
        <Flex gap={{ default: 'gapSm' }}>
          <FlexItem className="pf-v6-u-min-width pf-v6-u-max-width" style={podWidth}>
            <SimpleSelect
              ariaLabel="Pod"
              previewDescription={false}
              isDisabled={checking || restricted || Boolean(discovery?.error)}
              toggleProps={{ className: 'pf-v6-u-max-width', style: podWidth, isInForm: true }}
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
                            description: discovery?.rolesByUid?.[metadata.uid],
                          },
                        ]
                      : [],
                  ),
                },
              ]}
              onChange={(value) => {
                setSelectedUid(value);
                setSelectedContainer(undefined);
                setPrevious(false);
              }}
              autoSelectOnlyOption={false}
            />
          </FlexItem>
          <FlexItem>
            <SimpleSelect
              ariaLabel="Container"
              toggleProps={{ isInForm: true }}
              popperProps={{ maxWidth: 'calc(100vw - 2rem)' }}
              placeholder="Select a container"
              value={hasContainer ? container : undefined}
              groupedOptions={groupedOptions}
              isDisabled={!pod || checking || restricted || Boolean(discovery?.error)}
              onChange={(value) => {
                setSelectedContainer(value);
                setPrevious(false);
              }}
              autoSelectOnlyOption={false}
            />
          </FlexItem>
          <FlexItem>
            <SimpleSelect
              ariaLabel="Container instance"
              toggleProps={{ isInForm: true }}
              popperProps={{ maxWidth: 'calc(100vw - 2rem)' }}
              value={previous ? 'previous' : 'current'}
              options={[
                { key: 'current', label: 'Current' },
                { key: 'previous', label: 'Previous' },
              ]}
              isDisabled={!target || checking || restricted}
              onChange={(value) => setPrevious(value === 'previous')}
            />
          </FlexItem>
          <FlexItem>
            <Tooltip
              content="New log output is available."
              trigger="manual"
              isVisible={showFreshnessTooltip}
            >
              <Button
                variant="secondary"
                onClick={refresh}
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
        <div data-testid="deployment-log-pane" style={{ minHeight: DEPLOYMENT_LOG_VIEWER_HEIGHT }}>
          {renderSnapshot()}
        </div>
      </StackItem>
    </Stack>
  );
};

export default DeploymentLogsTab;
