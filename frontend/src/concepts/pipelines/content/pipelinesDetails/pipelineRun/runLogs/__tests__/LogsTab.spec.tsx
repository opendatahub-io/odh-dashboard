import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

it('should keep logs and the container selector available when an all-step download fails', async () => {
  const pod = mockPodK8sResource({ name: 'task-pod' });
  pod.spec.containers = [
    { name: 'main', image: 'test', env: [] },
    { name: 'sidecar', image: 'test', env: [] },
  ];
  jest.mocked(usePod).mockReturnValue([pod, true, undefined, jest.fn()]);
  jest.mocked(useFetchLogs).mockReturnValue(['main output', true, undefined, jest.fn()]);
  jest.mocked(getPodContainerLogText).mockImplementation(async (_namespace, _pod, container) => {
    if (container === 'sidecar') {
      throw new Error('HTTP 400: sidecar has not started');
    }
    return 'main output';
  });
  render(
    <LogsTab
      isCached={false}
      task={{ type: 'task', name: 'task', status: { podName: 'task-pod', startTime: '' } }}
    />,
  );

  fireEvent.click(screen.getByTestId('download-steps-toggle'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Download all step logs' }));

  expect(await screen.findByText('HTTP 400: sidecar has not started')).toBeVisible();
  expect(screen.getByText('main output')).toBeVisible();
  expect(screen.getByTestId('logs-step-select')).toBeEnabled();
  expect(screen.getByTestId('download-steps-toggle')).toBeEnabled();
});
