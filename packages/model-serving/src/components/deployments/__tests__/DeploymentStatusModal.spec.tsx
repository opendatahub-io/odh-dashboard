import * as React from 'react';
import '@testing-library/jest-dom';
import {
  screen,
  fireEvent,
  within,
  render as rtlRender,
  type RenderOptions,
} from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import type { Deployment, DeploymentCondition } from '../../../../extension-points';
import { ModelDeploymentState } from '../../../shared/types';
import DeploymentStatusModal from '../DeploymentStatusModal';
import { TrackingProvider } from '../../../__tests__/TrackingProvider';

const MockLogsPanel = ({ onToggleExpand }: { onToggleExpand: () => void }) => {
  const [count, setCount] = React.useState(0);
  return (
    <>
      <button type="button" onClick={() => setCount(count + 1)}>{`Logs instance ${count}`}</button>
      <button type="button" onClick={onToggleExpand}>
        Toggle logs size
      </button>
    </>
  );
};

jest.mock('../logs/DeploymentLogsTab', () => ({
  __esModule: true,
  default: (props: React.ComponentProps<typeof MockLogsPanel>) =>
    jest.requireActual<typeof React>('react').createElement(MockLogsPanel, props),
}));

const mockTrackEvent = jest.fn();
const emptyStore = new PluginStore({});
const DefaultWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <PluginStoreProvider store={emptyStore}>{children}</PluginStoreProvider>
);
const render = (
  ui: React.ReactNode,
  { wrapper: Wrapper = DefaultWrapper, ...options }: RenderOptions = {},
) =>
  rtlRender(ui, {
    ...options,
    wrapper: ({ children }) => (
      <Wrapper>
        <TrackingProvider trackEvent={mockTrackEvent}>{children}</TrackingProvider>
      </Wrapper>
    ),
  });

const createMockDeployment = (
  conditions: DeploymentCondition[],
  overrides?: Partial<Deployment['status']>,
): Deployment => ({
  modelServingPlatformId: 'kserve',
  model: {
    apiVersion: 'serving.kserve.io/v1beta1',
    kind: 'InferenceService',
    metadata: {
      name: 'test-model',
      namespace: 'test-project',
      annotations: {
        'openshift.io/display-name': 'Test Model',
      },
    },
  },
  status: {
    state: ModelDeploymentState.LOADED,
    conditions,
    ...overrides,
  },
});

describe('DeploymentStatusModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('offers lazy, identity-scoped Logs for deployments with Pod discovery', () => {
    const deployment = createMockDeployment([]);
    const onClose = jest.fn();
    const { rerender } = render(
      <DeploymentStatusModal deployment={deployment} onClose={onClose} />,
    );
    expect(screen.queryByRole('tab', { name: 'Logs' })).not.toBeInTheDocument();
    const supported = { ...deployment, podDiscovery: { pods: [], loaded: false } };
    rerender(<DeploymentStatusModal deployment={supported} onClose={onClose} />);
    expect(screen.getByRole('tab', { name: /progress/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Logs instance 0' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveClass('pf-m-md');
    expect(mockTrackEvent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      'Model Deploying Status Logs Tab Selected',
      { deploymentKind: 'InferenceService', primaryDeploymentStatus: 'Loaded' },
      { pageContextPolicy: expect.any(Function) },
    );
    expect(screen.getByRole('dialog')).toHaveClass('pf-m-lg');
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.getPropertyValue('--pf-v6-c-modal-box--Width')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Logs instance 0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle logs size' }));
    expect(dialog).toHaveStyle('--pf-v6-c-modal-box--Width: 94vw');
    expect(screen.getByRole('button', { name: 'Logs instance 1' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle logs size' }));
    expect(dialog.style.getPropertyValue('--pf-v6-c-modal-box--Width')).toBe('');
    expect(screen.getByRole('button', { name: 'Logs instance 1' })).toBeVisible();
    const other = {
      ...supported,
      model: { ...supported.model, metadata: { ...supported.model.metadata, uid: 'replacement' } },
    };
    rerender(<DeploymentStatusModal deployment={other} onClose={onClose} />);
    expect(screen.getByRole('button', { name: 'Logs instance 0' })).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /progress/i }));
    expect(screen.getByRole('dialog')).toHaveClass('pf-m-md');
    expect(screen.getByRole('dialog').style.getPropertyValue('--pf-v6-c-modal-box--Width')).toBe(
      '',
    );
    expect(screen.queryByRole('button', { name: 'Logs instance 0' })).not.toBeInTheDocument();
  });

  it('should show deletion progress instead of stale readiness conditions', () => {
    const deployment = createMockDeployment(
      [{ type: 'Ready', label: 'Deployment ready', status: 'True' }],
      {
        state: ModelDeploymentState.DELETING,
        message: 'Waiting for serving controllers to delete.',
      },
    );
    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);
    expect(screen.getByTestId('deployment-deletion-progress')).toHaveTextContent(
      'Waiting for serving controllers to delete.',
    );
    expect(screen.queryByText('Deployment ready')).not.toBeInTheDocument();
    expect(screen.queryByTestId('deployment-failure-message')).not.toBeInTheDocument();
  });

  it('should show the failure message alongside controller conditions', () => {
    const deployment = createMockDeployment(
      [{ type: 'PredictorReady', label: 'Predictor ready', status: 'Unknown' }],
      {
        state: ModelDeploymentState.FAILED_TO_LOAD,
        message:
          'Container predictor failed: CrashLoopBackOff: Back-off restarting failed container.',
      },
    );

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByTestId('deployment-failure-message')).toBeVisible();
    expect(screen.getByTestId('deployment-failure-message')).toHaveTextContent(
      'Container predictor failed: CrashLoopBackOff: Back-off restarting failed container.',
    );
    expect(screen.getByTestId('deployment-condition-PredictorReady')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-status-progress-disclaimer')).toBeInTheDocument();
  });

  it('should associate the Progress and Logs tabs with the rendered panel', () => {
    const deployment: Deployment = {
      ...createMockDeployment([], {
        state: ModelDeploymentState.FAILED_TO_LOAD,
        message: 'Container predictor failed: CrashLoopBackOff.',
      }),
      podDiscovery: { pods: [], loaded: false },
    };

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    const progressTab = screen.getByRole('tab', { name: 'progress' });
    const progressPanel = screen.getByRole('tabpanel', { name: 'progress' });
    expect(progressPanel).toHaveAttribute('id', progressTab.getAttribute('aria-controls'));
    expect(progressPanel).toHaveAttribute('tabindex', '0');
    expect(within(progressPanel).getByTestId('deployment-failure-message')).toBeVisible();

    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    fireEvent.click(logsTab);
    expect(screen.getByRole('tabpanel', { name: 'Logs' })).toHaveAttribute(
      'id',
      logsTab.getAttribute('aria-controls'),
    );
  });

  it('should not show a stale failure message when the deployment is serving', () => {
    const deployment = createMockDeployment(
      [{ type: 'PredictorReady', label: 'Predictor ready', status: 'True' }],
      {
        state: ModelDeploymentState.LOADED,
        message: 'Container predictor failed: CrashLoopBackOff.',
      },
    );

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.queryByTestId('deployment-failure-message')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Container predictor failed: CrashLoopBackOff.'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-PredictorReady')).toBeInTheDocument();
  });

  it('should render the modal with deployment name and status', () => {
    const deployment = createMockDeployment([
      {
        type: 'DeploymentRequested',
        label: 'Deployment requested',
        status: 'True',
        lastTransitionTime: '2026-04-22T15:44:32Z',
      },
    ]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByText('Test Model')).toBeInTheDocument();
    expect(screen.getByText('Deployment requested')).toBeInTheDocument();
  });

  it('should associate the Events tab with its panel for a registered platform', () => {
    const store = new PluginStore({
      kserve: [
        {
          type: 'model-serving.platform/events-discovery',
          properties: {
            platform: 'kserve',
            modelNameLabel: 'serving.kserve.io/inferenceservice',
            resources: [],
          },
        },
      ],
    });
    render(<DeploymentStatusModal deployment={createMockDeployment([])} onClose={jest.fn()} />, {
      wrapper: ({ children }) => (
        <PluginStoreProvider store={store}>{children}</PluginStoreProvider>
      ),
    });
    const eventsTab = screen.getByRole('tab', { name: 'Events' });
    expect(eventsTab).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(eventsTab);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      'Model Deploying Status Events Tab Selected',
      { deploymentKind: 'InferenceService', primaryDeploymentStatus: 'Loaded' },
      { pageContextPolicy: expect.any(Function) },
    );
    expect(screen.getByRole('dialog')).toHaveClass('pf-m-md');
    expect(screen.getByRole('tabpanel', { name: 'Events' })).toHaveAttribute(
      'id',
      eventsTab.getAttribute('aria-controls'),
    );
  });

  it('should render all conditions as progress steps', () => {
    const deployment = createMockDeployment([
      {
        type: 'DeploymentRequested',
        label: 'Deployment requested',
        status: 'True',
        lastTransitionTime: '2026-04-22T15:44:32Z',
      },
      {
        type: 'PredictorReady',
        label: 'Predictor ready',
        status: 'True',
        lastTransitionTime: '2026-05-26T13:49:27Z',
      },
      {
        type: 'IngressReady',
        label: 'Ingress ready',
        status: 'True',
        lastTransitionTime: '2026-05-26T13:49:01Z',
      },
      {
        type: 'LatestDeploymentReady',
        label: 'Deployment ready',
        status: 'True',
        lastTransitionTime: '2026-05-26T13:49:27Z',
      },
    ]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByTestId('deployment-condition-DeploymentRequested')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-PredictorReady')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-IngressReady')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-LatestDeploymentReady')).toBeInTheDocument();
  });

  it('should show error message for failed conditions', () => {
    const deployment = createMockDeployment(
      [
        {
          type: 'PredictorReady',
          label: 'Predictor ready',
          status: 'False',
          reason: 'ProgressDeadlineExceeded',
          message: 'ReplicaSet has timed out progressing.',
          lastTransitionTime: '2026-05-25T02:23:56Z',
        },
      ],
      { state: ModelDeploymentState.FAILED_TO_LOAD },
    );

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByText('ReplicaSet has timed out progressing.')).toBeInTheDocument();
    expect(screen.queryByTestId('deployment-failure-message')).not.toBeInTheDocument();
  });

  it('should bold the queue name in a queued Create pod message', () => {
    const deployment = createMockDeployment(
      [
        {
          type: 'CreatePod',
          label: 'Create pod',
          status: 'False',
          message: 'Waiting for quota in my-queue',
          lastTransitionTime: '2026-05-25T02:23:56Z',
        },
      ],
      { kueueStatus: { status: KueueWorkloadStatus.Queued, queueName: 'my-queue' } },
    );

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    const createPodStep = screen.getByTestId('deployment-condition-CreatePod');
    expect(createPodStep).toHaveTextContent('Waiting for quota in my-queue');
    expect(within(createPodStep).getByText('my-queue').tagName).toBe('STRONG');
  });

  it('should render nested children conditions', () => {
    const deployment = createMockDeployment([
      {
        type: 'RouterReady',
        label: 'Router / scheduler',
        status: 'True',
        lastTransitionTime: '2026-05-26T13:51:21Z',
        children: [
          {
            type: 'HTTPRoutesReady',
            label: 'HTTP routes ready',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'InferencePoolReady',
            label: 'Inference pool ready',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:50:40Z',
          },
        ],
      },
    ]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByText('Router / scheduler')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-HTTPRoutesReady')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-condition-InferencePoolReady')).toBeInTheDocument();
  });

  it('should show stop button when onStopDeployment is provided', () => {
    const onStop = jest.fn();
    const deployment = createMockDeployment([]);

    render(
      <DeploymentStatusModal
        deployment={deployment}
        onClose={jest.fn()}
        onStopDeployment={onStop}
      />,
    );

    const stopButton = screen.getByTestId('deployment-status-stop-button');
    expect(stopButton).toBeInTheDocument();
    fireEvent.click(stopButton);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('should show edit button when onEditDeployment is provided', () => {
    const onEdit = jest.fn();
    const deployment = createMockDeployment([]);

    render(
      <DeploymentStatusModal
        deployment={deployment}
        onClose={jest.fn()}
        onEditDeployment={onEdit}
      />,
    );

    const editButton = screen.getByTestId('deployment-status-edit-button');
    expect(editButton).toBeInTheDocument();
    fireEvent.click(editButton);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('should not show stop/edit buttons when callbacks are not provided', () => {
    const deployment = createMockDeployment([]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.queryByTestId('deployment-status-stop-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('deployment-status-edit-button')).not.toBeInTheDocument();
  });

  it('should call onClose when modal is closed', () => {
    const onClose = jest.fn();
    const deployment = createMockDeployment([]);

    render(<DeploymentStatusModal deployment={deployment} onClose={onClose} />);

    const closeButton = screen.getByRole('button', { name: 'Close' });
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('should show progress disclaimer on the Progress tab', () => {
    const deployment = createMockDeployment([
      {
        type: 'DeploymentRequested',
        label: 'Deployment requested',
        status: 'True',
        lastTransitionTime: '2026-04-22T15:44:32Z',
      },
    ]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByTestId('deployment-status-progress-disclaimer')).toBeInTheDocument();
    expect(
      screen.getByText('Steps may occur in any order, depending on the deployment type.'),
    ).toBeInTheDocument();
  });

  it('should show the queued Kueue state and position in an inline alert', () => {
    const deployment = createMockDeployment([], {
      kueueStatus: {
        status: KueueWorkloadStatus.Queued,
        queueName: 'constrained-queue',
        queuePosition: 2,
      },
    });

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    const alert = screen.getByTestId('deployment-status-kueue-alert');
    expect(alert).toHaveTextContent('Queued: Waiting for quota in constrained-queue');
    expect(alert).toHaveTextContent('2nd in constrained-queue');
    expect(
      alert.compareDocumentPosition(screen.getByTestId('deployment-status-tabs')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('should use the workload reason for the queued alert', () => {
    const deployment = createMockDeployment([], {
      kueueStatus: {
        status: KueueWorkloadStatus.Queued,
        message: 'namespace does not match the ClusterQueue namespace selector',
        queueName: 'constrained-queue',
      },
    });

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByTestId('deployment-status-kueue-alert')).toHaveTextContent(
      'Queued: Waiting for resources in constrained-queue',
    );
  });

  it('should use the model LocalQueue label when the workload queue name is missing', () => {
    const deployment = createMockDeployment([], {
      kueueStatus: { status: KueueWorkloadStatus.Queued, queuePosition: 2 },
    });
    deployment.model.metadata.labels = { [KUEUE_QUEUE_LABEL]: 'constrained-queue' };

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    const alert = screen.getByTestId('deployment-status-kueue-alert');
    expect(alert).toHaveTextContent('Queued: Waiting for quota in constrained-queue');
    expect(alert).not.toHaveTextContent('2nd');
  });

  it.each([
    ['Stopped', { isRunning: false, isStopped: true, isStarting: false, isStopping: false }],
    ['Stopping', { isRunning: false, isStopped: false, isStarting: false, isStopping: true }],
  ])('should not show a queued alert when the deployment is %s', (statusLabel, stoppedStates) => {
    const deployment = createMockDeployment([], {
      state: ModelDeploymentState.UNKNOWN,
      stoppedStates,
      kueueStatus: { status: KueueWorkloadStatus.Queued, queueName: 'constrained-queue' },
    });

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByText(statusLabel)).toBeInTheDocument();
    expect(screen.queryByTestId('deployment-status-kueue-alert')).not.toBeInTheDocument();
  });

  it.each([
    [ModelDeploymentState.LOADING, undefined],
    [ModelDeploymentState.STANDBY, undefined],
    [
      ModelDeploymentState.UNKNOWN,
      { isRunning: false, isStopped: false, isStarting: true, isStopping: false },
    ],
  ])('should show the admitted Kueue message when starting in state %s', (state, stoppedStates) => {
    const deployment = createMockDeployment([], {
      state,
      stoppedStates,
      kueueStatus: { status: KueueWorkloadStatus.Admitted, queueName: 'constrained-queue' },
    });

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    const alert = screen.getByTestId('deployment-status-kueue-alert');
    expect(screen.getByText('Starting')).toBeInTheDocument();
    expect(alert).toHaveTextContent(
      'Kueue has admitted this job, looking for available resources to start.',
    );
    expect(alert).not.toHaveTextContent('in constrained-queue');
  });

  it('should not show the starting message for a ready deployment', () => {
    const deployment = createMockDeployment([], {
      kueueStatus: { status: KueueWorkloadStatus.Admitted, queueName: 'constrained-queue' },
    });

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.queryByTestId('deployment-status-kueue-alert')).not.toBeInTheDocument();
  });

  it('should not show the Kueue alert without a waiting or admitted workload', () => {
    render(<DeploymentStatusModal deployment={createMockDeployment([])} onClose={jest.fn()} />);

    expect(screen.queryByTestId('deployment-status-kueue-alert')).not.toBeInTheDocument();
  });

  it('should always show the tab strip with a Progress tab, even when Kueue/Resources is not available', () => {
    const deployment = createMockDeployment([]);

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByTestId('deployment-status-tabs')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-status-progress-tab')).toBeInTheDocument();
    expect(screen.queryByTestId('deployment-status-resources-tab')).not.toBeInTheDocument();
  });

  it('should handle deployment with no conditions', () => {
    const deployment: Deployment = {
      modelServingPlatformId: 'kserve',
      model: {
        apiVersion: 'serving.kserve.io/v1beta1',
        kind: 'InferenceService',
        metadata: {
          name: 'test-model',
          namespace: 'test-project',
          annotations: {
            'openshift.io/display-name': 'Test Model',
          },
        },
      },
      status: {
        state: ModelDeploymentState.UNKNOWN,
      },
    };

    render(<DeploymentStatusModal deployment={deployment} onClose={jest.fn()} />);

    expect(screen.getByText('Test Model')).toBeInTheDocument();
    expect(screen.getByTestId('deployment-status-steps')).toBeInTheDocument();
  });
});
