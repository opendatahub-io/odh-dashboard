import React from 'react';
import {
  act,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { fetchPodLogSnapshot, PodLogHttpError } from '@odh-dashboard/k8s-core/api/podLogs';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import type { Deployment } from '../../../../../extension-points';
import { TrackingProvider } from '../../../../__tests__/TrackingProvider';
import DeploymentLogsTab from '../DeploymentLogsTab';

const track = jest.fn();
const render = (ui: React.ReactNode) =>
  rtlRender(ui, {
    wrapper: ({ children }) => <TrackingProvider trackEvent={track}>{children}</TrackingProvider>,
  });
const recorded = () => track.mock.calls.map(([event, properties]) => [event, properties]);

jest.mock('@odh-dashboard/k8s-core/api/accessReview');
jest.mock('@odh-dashboard/k8s-core/api/podLogs', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/podLogs'),
  fetchPodLogSnapshot: jest.fn(),
}));
jest.mock('../DeploymentLogViewer', () => ({
  __esModule: true,
  DEPLOYMENT_LOG_VIEWER_HEIGHT: '40vh',
  default: ({ text }: { text: string }) => <pre>{text}</pre>,
}));

const access = jest.mocked(checkAccess);
const fetchLogs = jest.mocked(fetchPodLogSnapshot);
const pod = mockPodK8sResource({ name: 'predictor', namespace: 'test-project' });
const deployment: Deployment = {
  modelServingPlatformId: 'kserve',
  model: {
    apiVersion: 'serving.kserve.io/v1beta1',
    kind: 'InferenceService',
    metadata: { name: 'model', namespace: 'test-project' },
  },
  podDiscovery: { pods: [pod], loaded: true },
};

beforeEach(() => {
  track.mockClear();
  access.mockReset().mockResolvedValue(true);
  fetchLogs.mockReset().mockResolvedValue('hello logs');
});

it('checks namespaced log access and refreshes a bounded snapshot', async () => {
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('hello logs')).toBeVisible();
  expect(access).toHaveBeenCalledWith(
    { group: '', resource: 'pods', subresource: 'log', verb: 'get', namespace: 'test-project' },
    { failureMode: 'reject' },
  );
  expect(fetchLogs).toHaveBeenCalledWith(
    expect.objectContaining({ namespace: 'test-project', podName: 'predictor', previous: false }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(fetchLogs).toHaveBeenCalledTimes(2));
  expect(recorded()).toEqual([
    ['Model Serving Log Refresh Clicked', { instance: 'current', newOutputIndicated: false }],
  ]);
});

it('should track opening a single-option Pod menu without tracking a reselect', async () => {
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('hello logs')).toBeVisible();
  const toggle = screen.getByRole('button', { name: 'Pod' });
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('option', { name: 'predictor' }));
  expect(recorded()).toEqual([
    ['Model Serving Log Selector Opened', { selector: 'pod', hasMultipleOptions: false }],
  ]);
});

it('should offer a manual refresh and indicate a newer snapshot without applying it', async () => {
  jest.useFakeTimers();
  try {
    render(<DeploymentLogsTab deployment={deployment} />);
    await act(async () => {
      await Promise.resolve();
    });
    const button = screen.getByRole('button', { name: 'Refresh' });
    expect(button).toBeEnabled();
    expect(button).toHaveClass('pf-m-secondary');
    expect(screen.queryByText('New log output is available.')).not.toBeInTheDocument();
    fetchLogs.mockResolvedValueOnce('newer logs');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    expect(screen.getByText('hello logs')).toBeVisible();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent('New log output is available.');
    expect(button).toHaveClass('pf-m-primary');
    const onEscape = jest.fn();
    document.addEventListener('keydown', onEscape, { once: true });
    try {
      fireEvent.keyDown(button, { key: 'Escape' });
      expect(onEscape).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', onEscape);
    }
    let finishRefresh!: (text: string) => void;
    fetchLogs.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
    );
    expect(track).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(recorded()).toEqual([
      ['Model Serving Log Refresh Clicked', { instance: 'current', newOutputIndicated: true }],
    ]);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(button).toHaveClass('pf-m-secondary');
    expect(screen.getByText('hello logs')).toBeVisible();
    await act(async () => {
      finishRefresh('fresh logs');
    });
    expect(screen.getByText('fresh logs')).toBeVisible();
    expect(screen.getByText(/Snapshot · last refreshed/)).toBeVisible();
  } finally {
    jest.useRealTimers();
  }
});

it('should download the displayed Previous snapshot without fetching logs again', async () => {
  const download = jest
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function checkDownloadName(this: HTMLAnchorElement) {
      expect(this.download).toMatch(/^predictor-predictor-previous-.*\.log$/);
    });
  const createObjectURL = jest.fn<string, [Blob]>(() => 'blob:test-logs');
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = jest.fn();
  try {
    render(<DeploymentLogsTab deployment={deployment} />);
    const unavailable = screen.getByRole('button', { name: 'Download snapshot' });
    expect(unavailable).toHaveAttribute('aria-disabled', 'true');
    expect(unavailable).not.toBeDisabled();
    fireEvent.click(unavailable);
    expect(download).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    await screen.findByText('hello logs');
    fetchLogs.mockResolvedValueOnce('terminated instance output');
    fireEvent.click(screen.getByRole('button', { name: 'Container instance' }));
    fireEvent.click(screen.getByText('Previous'));
    await screen.findByText('terminated instance output');
    fireEvent.click(screen.getByRole('button', { name: 'Download snapshot' }));
    expect(download).toHaveBeenCalledTimes(1);
    expect(recorded()).toEqual([
      ['Model Serving Log Selector Opened', { selector: 'instance', hasMultipleOptions: true }],
      ['Model Serving Log Instance Selected', { instance: 'previous' }],
      ['Model Serving Log Snapshot Download Clicked', { instance: 'previous' }],
    ]);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    const reader = new FileReader();
    const text = await new Promise((resolve) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(reader.error);
      reader.readAsText(blob);
    });
    expect(text).toBe('terminated instance output');
    expect(fetchLogs).toHaveBeenCalledTimes(2);
  } finally {
    download.mockRestore();
    URL.createObjectURL = originalCreate;
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
    URL.revokeObjectURL = originalRevoke;
  }
});

it('should announce fresh output when Refresh is already focused', async () => {
  jest.useFakeTimers();
  try {
    render(<DeploymentLogsTab deployment={deployment} />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.focus(screen.getByRole('button', { name: 'Refresh' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fetchLogs.mockResolvedValueOnce('new logs');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    expect(screen.getByRole('status')).toHaveTextContent('New log output is available.');
    expect(screen.getByRole('tooltip')).toHaveTextContent('New log output is available.');
  } finally {
    jest.useRealTimers();
  }
});

it('should dismiss the freshness tooltip when switching to Previous', async () => {
  jest.useFakeTimers();
  try {
    render(<DeploymentLogsTab deployment={deployment} />);
    await act(async () => {
      await Promise.resolve();
    });
    fetchLogs.mockResolvedValueOnce('new logs');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    fireEvent.focus(screen.getByRole('button', { name: 'Refresh' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent('New log output is available.');
    fireEvent.click(screen.getByRole('button', { name: 'Container instance' }));
    fireEvent.click(screen.getByText('Previous'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it('should show known Pod role descriptions and keep complete names available', async () => {
  const named = mockPodK8sResource({
    name: 'z-extremely-long-pod-name-to-distinguish-the-selected-predictor',
    namespace: 'test-project',
  });
  named.metadata.uid = 'role-pod';
  named.metadata.labels = { 'app.kubernetes.io/component': 'decode' };
  const worker = mockPodK8sResource({ name: 'worker-pod' });
  worker.metadata.labels = { 'app.kubernetes.io/component': 'unknown', component: 'worker' };
  const unlabelled = mockPodK8sResource({ name: 'my-model-prefill', namespace: 'test-project' });
  unlabelled.metadata.labels = { 'app.kubernetes.io/component': 'decode', component: 'epp' };
  render(
    <DeploymentLogsTab
      deployment={{
        ...deployment,
        podDiscovery: {
          pods: [named, unlabelled, worker],
          loaded: true,
          rolesByUid: { 'role-pod': 'Prefill' },
        },
      }}
    />,
  );
  await screen.findByText('hello logs');
  fireEvent.click(screen.getByRole('button', { name: 'Pod' }));
  expect(screen.getByRole('heading', { name: 'Pods' })).toBeInTheDocument();
  expect(screen.getByText('Prefill')).toBeInTheDocument();
  expect(screen.getByText('Worker')).toBeInTheDocument();
  expect(screen.queryByText('Decode')).not.toBeInTheDocument();
  expect(screen.queryByText('EPP')).not.toBeInTheDocument();
  expect(screen.getAllByText('my-model-prefill').length).toBeGreaterThan(0);
  expect(screen.getByText(named.metadata.name)).toHaveAttribute('title', named.metadata.name);
  fireEvent.click(screen.getByText(named.metadata.name));
  expect(
    within(screen.getByRole('button', { name: 'Pod' })).getByTitle(named.metadata.name),
  ).toBeVisible();
});

it('should retain the pane shell from discovery through access and snapshot loading', async () => {
  let resolveAccess!: (allowed: boolean) => void;
  let resolveSnapshot!: (text: string) => void;
  access.mockReturnValue(
    new Promise((resolve) => {
      resolveAccess = resolve;
    }),
  );
  fetchLogs.mockReturnValue(
    new Promise((resolve) => {
      resolveSnapshot = resolve;
    }),
  );
  const { rerender } = render(
    <DeploymentLogsTab deployment={{ ...deployment, podDiscovery: { pods: [], loaded: false } }} />,
  );
  const pane = screen.getByTestId('deployment-log-pane');
  expect(within(pane).getByLabelText('Loading container logs')).toBeVisible();
  rerender(<DeploymentLogsTab deployment={deployment} />);
  expect(screen.getByTestId('deployment-log-pane')).toBe(pane);
  await act(async () => {
    resolveAccess(true);
  });
  expect(within(pane).getByLabelText('Loading container logs')).toBeVisible();
  await act(async () => {
    resolveSnapshot('loaded');
  });
  expect(within(pane).getByText('loaded')).toBeVisible();
  expect(screen.getByText(/Snapshot · last refreshed/)).toBeVisible();
  fetchLogs.mockReturnValue(
    new Promise((resolve) => {
      resolveSnapshot = resolve;
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Container instance' }));
  fireEvent.click(screen.getByText('Previous'));
  expect(screen.getByTestId('deployment-log-pane')).toBe(pane);
  expect(screen.queryByText('loaded')).not.toBeInTheDocument();
  expect(screen.queryByText(/Snapshot · last refreshed/)).not.toBeInTheDocument();
  expect(within(pane).getByLabelText('Loading container logs')).toBeVisible();
  await act(async () => {
    resolveSnapshot('previous');
  });
  expect(within(pane).getByText('previous')).toBeVisible();
});

it('should show full Pod and container names and offer collapse when expanded', async () => {
  const onToggleExpand = jest.fn();
  const { rerender } = render(
    <DeploymentLogsTab deployment={deployment} onToggleExpand={onToggleExpand} />,
  );
  await screen.findByText('hello logs');
  fireEvent.click(screen.getByRole('button', { name: 'Expand logs' }));
  expect(onToggleExpand).toHaveBeenCalledTimes(1);
  rerender(
    <DeploymentLogsTab deployment={deployment} onToggleExpand={onToggleExpand} isExpanded />,
  );
  expect(screen.getByRole('button', { name: 'Collapse logs' })).toBeEnabled();
  expect(
    within(screen.getByRole('button', { name: 'Pod' })).getByTitle(pod.metadata.name),
  ).toHaveClass('pf-v6-u-text-wrap');
  expect(
    within(screen.getByRole('button', { name: 'Container' })).getByTitle(
      pod.spec.containers[0].name,
    ),
  ).toHaveClass('pf-v6-u-text-wrap');
  expect(screen.getByText('hello logs')).toBeVisible();
  expect(fetchLogs).toHaveBeenCalledTimes(1);
});

it('should use form-style toggles for all log selectors', async () => {
  render(<DeploymentLogsTab deployment={deployment} />);
  await screen.findByText('hello logs');
  expect(screen.getByRole('button', { name: 'Pod' })).toHaveClass('pf-m-form', 'pf-v6-u-max-width');
  expect(screen.getByRole('button', { name: 'Container' })).toHaveClass('pf-m-form');
  expect(screen.getByRole('button', { name: 'Container instance' })).toHaveClass('pf-m-form');
});

it('never fetches after a denied access review', async () => {
  access.mockResolvedValue(false);
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('Insufficient permissions to view container logs.')).toBeVisible();
  expect(fetchLogs).not.toHaveBeenCalled();
});

it('shows the same permission state on a post-allow 403', async () => {
  fetchLogs.mockRejectedValue(new PodLogHttpError(403));
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('Insufficient permissions to view container logs.')).toBeVisible();
  expect(screen.queryByText('No logs found')).not.toBeInTheDocument();
});

it('does not fetch while access is pending or after a failed review', async () => {
  let rejectReview!: (error: Error) => void;
  access.mockReturnValue(
    new Promise((_resolve, reject) => {
      rejectReview = reject;
    }),
  );
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(screen.getByLabelText('Loading container logs')).toBeVisible();
  expect(fetchLogs).not.toHaveBeenCalled();
  rejectReview(new Error('unavailable'));
  expect(
    await screen.findByText('Could not check permission to view container logs.'),
  ).toBeVisible();
  expect(fetchLogs).not.toHaveBeenCalled();
});

it('resolves previous snapshots independently of a pending Current request', async () => {
  let resolveCurrent!: (text: string) => void;
  fetchLogs
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCurrent = resolve;
      }),
    )
    .mockResolvedValueOnce('previous log');
  render(<DeploymentLogsTab deployment={deployment} />);
  await waitFor(() => expect(fetchLogs).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Container instance' }));
  fireEvent.click(screen.getByText('Previous'));
  expect(await screen.findByText('previous log')).toBeVisible();
  expect(fetchLogs).toHaveBeenLastCalledWith(expect.objectContaining({ previous: true }));
  await act(async () => {
    resolveCurrent('obsolete current log');
  });
  expect(screen.queryByText('obsolete current log')).not.toBeInTheDocument();
});

it.each([
  [404, 'not found', 'The selected Pod or container is no longer available.'],
  [400, 'unrelated bad request', 'Could not fetch container logs.'],
])('distinguishes fetch failure %s', async (code, message, title) => {
  fetchLogs.mockRejectedValue(
    new K8sStatusError({
      apiVersion: 'v1',
      kind: 'Status',
      code,
      message,
      reason: 'Failure',
      status: 'Failure',
    }),
  );
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText(title)).toBeVisible();
  expect(screen.queryByText('No logs found')).not.toBeInTheDocument();
});

it('selects regular and init containers and resets Previous on container change', async () => {
  const spec = {
    ...pod.spec,
    initContainers: [{ name: 'storage-initializer', image: 'example', env: [] }],
  };
  const annotated = {
    ...pod,
    metadata: {
      ...pod.metadata,
      annotations: { 'kubectl.kubernetes.io/default-container': spec.containers[1].name },
    },
    spec,
  };
  fetchLogs.mockResolvedValue('{"kind":"Status","code":403}');
  render(
    <DeploymentLogsTab
      deployment={{ ...deployment, podDiscovery: { pods: [annotated], loaded: true } }}
    />,
  );
  expect(await screen.findByText('{"kind":"Status","code":403}')).toBeVisible();
  expect(fetchLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ containerName: spec.containers[1].name }),
  );
  const message = 'previous terminated container "model" in pod "predictor" not found';
  fetchLogs.mockRejectedValueOnce(new PodLogHttpError(400, message));
  fireEvent.click(screen.getByRole('button', { name: 'Container instance' }));
  fireEvent.click(screen.getByText('Previous'));
  expect(await screen.findByText('No logs found')).toBeVisible();
  expect(screen.getByText(message)).toBeVisible();
  expect(fetchLogs).toHaveBeenCalledTimes(2);
  expect(fetchLogs).toHaveBeenLastCalledWith(expect.objectContaining({ previous: true }));
  expect(access).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Container' }));
  fireEvent.click(screen.getByText('storage-initializer'));
  await waitFor(() =>
    expect(fetchLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ containerName: 'storage-initializer', previous: false }),
    ),
  );
  expect(recorded()).toEqual([
    ['Model Serving Log Selector Opened', { selector: 'instance', hasMultipleOptions: true }],
    ['Model Serving Log Instance Selected', { instance: 'previous' }],
    ['Model Serving Log Selector Opened', { selector: 'container', hasMultipleOptions: true }],
    ['Model Serving Log Target Changed', { selector: 'container' }],
  ]);
});

it('preserves the selected Pod as another Pod is discovered', async () => {
  const second = mockPodK8sResource({ name: 'replica' });
  const { rerender } = render(
    <DeploymentLogsTab
      deployment={{ ...deployment, podDiscovery: { pods: [pod, second], loaded: true } }}
    />,
  );
  expect(await screen.findByText('hello logs')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Pod' }));
  fireEvent.click(screen.getByText('replica'));
  await waitFor(() =>
    expect(fetchLogs).toHaveBeenLastCalledWith(expect.objectContaining({ podName: 'replica' })),
  );
  rerender(
    <DeploymentLogsTab
      deployment={{
        ...deployment,
        podDiscovery: { pods: [mockPodK8sResource({ name: 'aaa' }), pod, second], loaded: true },
      }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Pod' })).toHaveTextContent('replica');
  expect(fetchLogs).toHaveBeenCalledTimes(2);
  expect(recorded()).toEqual([
    ['Model Serving Log Selector Opened', { selector: 'pod', hasMultipleOptions: true }],
    ['Model Serving Log Target Changed', { selector: 'pod' }],
  ]);
});

const startupMessage = 'container "main" in pod "predictor" is waiting to start: PodInitializing';

it.each([
  {
    errorType: 'K8sStatusError',
    error: new K8sStatusError({
      apiVersion: 'v1',
      kind: 'Status',
      status: 'Failure',
      code: 400,
      reason: 'BadRequest',
      message: startupMessage,
    }),
  },
  { errorType: 'PodLogHttpError', error: new PodLogHttpError(400, startupMessage) },
])(
  'offers Refresh while the selected container is waiting to start ($errorType)',
  async ({ error }) => {
    fetchLogs.mockRejectedValueOnce(error);
    render(<DeploymentLogsTab deployment={deployment} />);
    expect(await screen.findByText('No logs found')).toBeVisible();
    expect(screen.getByText(startupMessage)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('hello logs')).toBeVisible();
    expect(screen.queryByText('No logs found')).not.toBeInTheDocument();
  },
);

it('distinguishes an empty successful snapshot', async () => {
  fetchLogs.mockResolvedValue('');
  render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('The selected container produced no log output.')).toBeVisible();
});

it('distinguishes no Pods from an unavailable Pod discovery result', async () => {
  const { rerender } = render(
    <DeploymentLogsTab deployment={{ ...deployment, podDiscovery: { pods: [], loaded: true } }} />,
  );
  expect(await screen.findByText('No Pods are available for this deployment yet.')).toBeVisible();
  rerender(
    <DeploymentLogsTab
      deployment={{
        ...deployment,
        podDiscovery: { pods: [], loaded: false, error: new Error('unavailable') },
      }}
    />,
  );
  expect(screen.getByText('Could not load Pods for this deployment.')).toBeVisible();
  expect(fetchLogs).not.toHaveBeenCalled();
});

it('does not transfer the selection to a same-name replacement Pod', async () => {
  const { rerender } = render(<DeploymentLogsTab deployment={deployment} />);
  expect(await screen.findByText('hello logs')).toBeVisible();
  rerender(
    <DeploymentLogsTab
      deployment={{
        ...deployment,
        podDiscovery: {
          pods: [{ ...pod, metadata: { ...pod.metadata, uid: 'replacement' } }],
          loaded: true,
        },
      }}
    />,
  );
  expect(screen.getByText('The selected Pod or container is no longer available.')).toBeVisible();
  expect(screen.queryByText('hello logs')).not.toBeInTheDocument();
  expect(fetchLogs).toHaveBeenCalledTimes(1);
});
