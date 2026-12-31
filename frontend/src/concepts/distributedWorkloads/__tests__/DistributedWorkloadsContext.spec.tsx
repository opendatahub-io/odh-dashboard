import * as React from 'react';
import { AxiosError, AxiosHeaders } from 'axios';
import { render, screen } from '@testing-library/react';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockClusterQueueK8sResource } from '#~/__mocks__/mockClusterQueueK8sResource';
import { mockLocalQueueK8sResource } from '#~/__mocks__/mockLocalQueueK8sResource';
import {
  DistributedWorkloadsContext,
  DistributedWorkloadsContextProvider,
} from '#~/concepts/distributedWorkloads/DistributedWorkloadsContext';
import useClusterQueues from '#~/concepts/distributedWorkloads/useClusterQueues';
import useLocalQueues from '#~/concepts/distributedWorkloads/useLocalQueues';
import useWorkloads from '#~/concepts/distributedWorkloads/useWorkloads';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/host-api'),
  useAccessReview: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/components/conditionalArea', () => ({
  conditionalArea: () => (component: React.FC) => component,
}));
jest.mock('#~/api', () => ({
  ...jest.requireActual('#~/api'),
  useDWProjectCurrentMetrics: jest.fn(
    () => jest.requireActual('#~/api').DEFAULT_DW_PROJECT_CURRENT_METRICS,
  ),
}));
jest.mock('#~/concepts/projects/useSyncPreferredProject', () => jest.fn());
jest.mock('#~/concepts/distributedWorkloads/useClusterQueues', () => jest.fn());
jest.mock('#~/concepts/distributedWorkloads/useLocalQueues', () => jest.fn());
jest.mock('#~/concepts/distributedWorkloads/useWorkloads', () => jest.fn());

const useAccessReviewMock = jest.mocked(useAccessReview);
const useClusterQueuesMock = jest.mocked(useClusterQueues);
const useLocalQueuesMock = jest.mocked(useLocalQueues);
const useWorkloadsMock = jest.mocked(useWorkloads);

const ContextState: React.FC = () => {
  const { clusterQueues, cqExists } = React.useContext(DistributedWorkloadsContext);
  return (
    <output>
      {JSON.stringify({ queues: clusterQueues.data.map((cq) => cq.metadata?.name), cqExists })}
    </output>
  );
};

const renderContext = () => {
  render(
    <ProjectsContext.Provider
      value={{
        projects: [mockProjectK8sResource({ k8sName: 'test-project' })],
        modelServingProjects: [],
        nonActiveProjects: [],
        preferredProject: null,
        updatePreferredProject: jest.fn(),
        waitForProject: jest.fn(),
        loaded: true,
        loadError: undefined,
      }}
    >
      <DistributedWorkloadsContextProvider namespace="test-project">
        <ContextState />
      </DistributedWorkloadsContextProvider>
    </ProjectsContext.Provider>,
  );
};

const clusterQueue = mockClusterQueueK8sResource({ name: 'test-cluster-queue' });
const localQueue = mockLocalQueueK8sResource({ name: 'lq', namespace: 'test-project' });

describe('DistributedWorkloadsContextProvider', () => {
  beforeEach(() => {
    useAccessReviewMock.mockReturnValue([false, true]);
    useClusterQueuesMock.mockReturnValue([[clusterQueue], true, undefined, jest.fn()]);
    useLocalQueuesMock.mockReturnValue([[localQueue], true, undefined, jest.fn()]);
    useWorkloadsMock.mockReturnValue([[], true, undefined, jest.fn()]);
  });

  it('should review cluster-wide access and provide the project cluster queues', () => {
    renderContext();

    expect(useAccessReviewMock).toHaveBeenCalledWith({
      group: 'kueue.x-k8s.io',
      resource: 'clusterqueues',
      verb: 'list',
      namespace: undefined,
    });
    expect(useClusterQueuesMock).toHaveBeenCalledWith('test-project', false, true, 300000);
    expect(screen.getByRole('status')).toHaveTextContent(
      '{"queues":["test-cluster-queue"],"cqExists":true}',
    );
  });

  it.each([
    { canListAll: false, localQueues: [], cqExists: true },
    { canListAll: false, localQueues: [localQueue], cqExists: false },
    { canListAll: true, localQueues: [], cqExists: false },
  ])(
    'should set cqExists to $cqExists without cluster queues when canListAll is $canListAll and there are $localQueues.length local queues',
    ({ canListAll, localQueues, cqExists }) => {
      useAccessReviewMock.mockReturnValue([canListAll, true]);
      useClusterQueuesMock.mockReturnValue([[], true, undefined, jest.fn()]);
      useLocalQueuesMock.mockReturnValue([localQueues, true, undefined, jest.fn()]);

      renderContext();

      expect(screen.getByRole('status')).toHaveTextContent(`{"queues":[],"cqExists":${cqExists}}`);
    },
  );

  it('should ask the user to request access when the backend forbids the project', () => {
    const config = { headers: new AxiosHeaders() };
    const error = new AxiosError('Forbidden', undefined, config, undefined, {
      status: 403,
      statusText: 'Forbidden',
      data: {},
      headers: {},
      config,
    });
    useClusterQueuesMock.mockReturnValue([[], false, error, jest.fn()]);

    renderContext();

    expect(screen.getByText('Request Distributed Workloads access')).toBeInTheDocument();
  });
});
