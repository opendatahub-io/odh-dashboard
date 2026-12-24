import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { getPodContainerLogText } from '#~/api';
import usePod from '#~/concepts/k8s/pods/usePod';
import useFetchLogs from '#~/concepts/k8s/pods/useFetchLogs';
import LogsTab from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/runLogs/LogsTab';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: () => ({ namespace: 'test-project' }),
}));
jest.mock('#~/concepts/k8s/pods/usePod');
jest.mock('#~/concepts/k8s/pods/useFetchLogs');
jest.mock('#~/api', () => ({ getPodContainerLogText: jest.fn() }));
jest.mock('@patternfly/react-log-viewer', () => ({ LogViewerSearch: () => null }));
jest.mock('#~/concepts/dashboard/DashboardLogViewer', () => ({
  __esModule: true,
  default: ({ data, toolbar }: { data: string; toolbar: React.ReactNode }) => (
    <div>
      {toolbar}
      <pre>{data}</pre>
    </div>
  ),
}));

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => {
  global.ResizeObserver = jest.fn(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
});
afterAll(() => {
  global.ResizeObserver = originalResizeObserver;
});

const task = {
  type: 'task',
  name: 'task',
  status: { podName: 'task-pod', startTime: '' },
} as const;

const makeTaskPod = () => {
  const pod = mockPodK8sResource({ name: 'task-pod' });
  pod.spec.containers = [
    { name: 'main', image: 'test', env: [] },
    { name: 'sidecar', image: 'test', env: [] },
  ];
  return pod;
};

beforeEach(() => {
  jest.mocked(usePod).mockReturnValue([makeTaskPod(), true, undefined, jest.fn()]);
  jest.mocked(useFetchLogs).mockReturnValue(['main output', true, undefined, jest.fn()]);
});

const downloadAll = () => {
  fireEvent.click(screen.getByTestId('download-steps-toggle'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Download all step logs' }));
};

it('should keep logs and the container selector available when an all-step download fails', async () => {
  jest.mocked(getPodContainerLogText).mockImplementation(async (_namespace, _pod, container) => {
    if (container === 'sidecar') {
      throw new Error('HTTP 400: sidecar has not started');
    }
    return 'main output';
  });
  render(<LogsTab isCached={false} task={task} />);
  downloadAll();

  expect(await screen.findByText('HTTP 400: sidecar has not started')).toBeVisible();
  expect(screen.getByText('main output')).toBeVisible();
  expect(screen.getByTestId('logs-step-select')).toBeEnabled();
  expect(screen.getByTestId('download-steps-toggle')).toBeEnabled();
});

it('should allow switching back after a container log request fails', async () => {
  const user = userEvent.setup();
  jest
    .mocked(useFetchLogs)
    .mockImplementation((_pod, container) =>
      container === 'sidecar'
        ? ['main output', true, new Error('sidecar has not started'), jest.fn()]
        : ['main output', true, undefined, jest.fn()],
    );
  render(<LogsTab isCached={false} task={task} />);
  const select = async (container: string) => {
    await user.click(screen.getByTestId('logs-step-select'));
    await user.click(
      within(screen.getByTestId(`dropdown-item ${container}`)).getByRole('menuitem'),
    );
  };
  await select('sidecar');
  expect(screen.queryByText('main output')).not.toBeInTheDocument();
  expect(screen.queryByTestId('download-steps-toggle')).not.toBeInTheDocument();
  await select('main');
  expect(screen.getByText('main output')).toBeVisible();
});

const logStatusError = (code: number, reason: string, message: string) =>
  new K8sStatusError({
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    code,
    reason,
    message,
  });

it.each([
  [
    false,
    logStatusError(400, 'BadRequest', 'container "main" is waiting to start: PodInitializing'),
  ],
  [true, logStatusError(403, 'Forbidden', 'pods/log is forbidden for this user')],
])(
  'should show the real log failure without implying Pod pruning or startup (waiting: %s)',
  (waiting, logError) => {
    const pod = makeTaskPod();
    pod.status = {
      phase: 'Pending',
      containerStatuses: waiting
        ? [{ name: 'main', ready: false, state: { waiting: { reason: 'PodInitializing' } } }]
        : [],
    };
    jest.mocked(usePod).mockReturnValue([pod, true, undefined, jest.fn()]);
    jest.mocked(useFetchLogs).mockReturnValue(['', true, logError, jest.fn()]);
    render(<LogsTab isCached={false} task={task} />);
    expect(
      screen.getByRole('heading', {
        name: /An error occurred while retrieving the requested logs/,
      }),
    ).toBeVisible();
    expect(screen.getByText(logError.message)).toBeVisible();
    expect(screen.queryByText(/may have been pruned/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry logs' })).toBeEnabled();
  },
);

it('should explain a waiting container and allow a retry even when polling is paused', async () => {
  const user = userEvent.setup();
  const pod = makeTaskPod();
  pod.status = {
    ...pod.status,
    phase: 'Running',
    containerStatuses: [
      { name: 'sidecar', ready: false, state: { waiting: { reason: 'PodInitializing' } } },
    ],
  };
  jest.mocked(usePod).mockReturnValue([pod, true, undefined, jest.fn()]);
  const refresh = jest.fn().mockResolvedValue(undefined);
  jest
    .mocked(useFetchLogs)
    .mockImplementation((_pod, container) =>
      container === 'sidecar'
        ? [
            '',
            true,
            logStatusError(
              400,
              'BadRequest',
              'container "sidecar" is waiting to start: PodInitializing',
            ),
            refresh,
          ]
        : ['main output', true, undefined, refresh],
    );
  render(<LogsTab isCached={false} task={task} />);
  await user.click(screen.getByTestId('logs-pause-refresh-button'));
  await user.click(screen.getByTestId('logs-step-select'));
  await user.click(within(screen.getByTestId('dropdown-item sidecar')).getByRole('menuitem'));

  expect(
    screen.getByRole('heading', { name: /waiting for the container to start/i }),
  ).toBeVisible();
  expect(screen.getByTestId('logs-step-select')).toBeEnabled();
  expect(screen.queryByTestId('download-steps-toggle')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Retry logs' }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  'should not show a prior task’s download error (pending: %s)',
  async (pending) => {
    let rejectLog!: (error: Error) => void;
    jest.mocked(getPodContainerLogText).mockImplementation(async (_namespace, _pod, container) => {
      if (container === 'sidecar') {
        return new Promise<string>((_resolve, reject) => {
          rejectLog = reject;
        });
      }
      return 'main output';
    });
    const { rerender } = render(<LogsTab isCached={false} task={task} />);
    downloadAll();
    const failDownload = async () => {
      await act(async () => rejectLog(new Error('download failed for first task')));
    };
    if (!pending) {
      await failDownload();
      expect(screen.getByText('download failed for first task')).toBeVisible();
    }
    rerender(<LogsTab isCached={false} task={{ ...task, name: 'second-task' }} />);
    if (pending) {
      await failDownload();
    }
    expect(screen.queryByText('download failed for first task')).not.toBeInTheDocument();
    expect(screen.getByTestId('download-steps-toggle')).toBeEnabled();
  },
);
