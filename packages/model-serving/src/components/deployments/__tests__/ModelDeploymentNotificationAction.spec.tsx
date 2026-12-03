import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Deployment } from '../../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import { ModelDeploymentState } from '../../../shared/types';
import ModelDeploymentNotificationAction from '../ModelDeploymentNotificationAction';
import { useNavigateToDeploymentWizard } from '../../deploymentWizard/useNavigateToDeploymentWizard';

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({ useAccessReview: jest.fn() }));

jest.mock('../../../hooks/useKueueDeploymentAlerts', () => ({
  ...jest.requireActual('../../../hooks/useKueueDeploymentAlerts'),
  useKueueDeploymentAlerts: jest.fn(),
}));
jest.mock('../../deploymentWizard/useNavigateToDeploymentWizard', () => ({
  useNavigateToDeploymentWizard: jest.fn(),
}));
jest.mock('../DeploymentStatusModal', () => ({
  __esModule: true,
  default: ({ deployment, onClose }: { deployment: Deployment; onClose: () => void }) => (
    <div role="dialog">
      {deployment.model.metadata.name}: {deployment.status?.message}
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

const Location: React.FC = () => <div data-testid="location">{useLocation().search}</div>;
const model = (): Deployment => ({
  modelServingPlatformId: 'kserve',
  model: mockInferenceServiceK8sResource({ name: 'model', namespace: 'project' }),
  status: { state: ModelDeploymentState.PENDING, message: 'Waiting for quota' },
});

const wrapperFor = (action: string, uid = ''): React.FC<React.PropsWithChildren> => {
  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <MemoryRouter
      initialEntries={[
        `/projects/project?section=model-server&modelAction=${action}&modelUID=${uid}`,
      ]}
    >
      {children}
      <Location />
    </MemoryRouter>
  );
  return Wrapper;
};

describe('ModelDeploymentNotificationAction', () => {
  const navigateToWizard = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAccessReview).mockReturnValue([true, true]);
    jest.mocked(useNavigateToDeploymentWizard).mockReturnValue(navigateToWizard);
  });

  it('should wait for live data, open the requested model, and clear the action on close', () => {
    const deployment = model();
    const { rerender } = render(<ModelDeploymentNotificationAction loaded={false} />, {
      wrapper: wrapperFor('details', deployment.model.metadata.uid),
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('model: Waiting for quota');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?section=model-server');
    expect(screen.getByTestId('location')).not.toHaveTextContent('modelAction');
  });

  it('should open an available deployment in the redeploy wizard even if another watcher is unloaded', () => {
    const deployment = model();
    render(<ModelDeploymentNotificationAction loaded={false} deployments={[deployment]} />, {
      wrapper: wrapperFor('redeploy', deployment.model.metadata.uid),
    });
    expect(useNavigateToDeploymentWizard).toHaveBeenCalledWith(
      deployment,
      undefined,
      undefined,
      undefined,
      undefined,
      { replace: true },
    );
    expect(navigateToWizard).toHaveBeenCalledTimes(1);
    expect(navigateToWizard).toHaveBeenCalledWith('project');
  });

  it('should not open a recreated deployment from an old notification', () => {
    const deployment = model();
    const recreated = model();
    render(<ModelDeploymentNotificationAction loaded deployments={[recreated]} />, {
      wrapper: wrapperFor('details', deployment.model.metadata.uid),
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Model deployment not found')).toBeInTheDocument();
  });
  it.each([
    ['InferenceService', 'inferenceservices'],
    ['LLMInferenceService', 'llminferenceservices'],
  ])('should wait for a scoped update grant before redeploying %s', (kind, resource) => {
    const deployment = model();
    deployment.model.kind = kind;
    jest.mocked(useAccessReview).mockReturnValue([false, false]);
    const { rerender } = render(
      <ModelDeploymentNotificationAction loaded deployments={[deployment]} />,
      {
        wrapper: wrapperFor('redeploy', deployment.model.metadata.uid),
      },
    );
    expect(navigateToWizard).not.toHaveBeenCalled();
    expect(useAccessReview).toHaveBeenCalledWith({
      group: 'serving.kserve.io',
      resource,
      verb: 'update',
      namespace: 'project',
      name: 'model',
    });
    jest.mocked(useAccessReview).mockReturnValue([true, true]);
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(navigateToWizard).toHaveBeenCalledTimes(1);
  });

  it('should show a denied state without opening the edit wizard', () => {
    jest.mocked(useAccessReview).mockReturnValue([false, true]);
    const deployment = model();
    render(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />, {
      wrapper: wrapperFor('redeploy', deployment.model.metadata.uid),
    });
    expect(navigateToWizard).not.toHaveBeenCalled();
    expect(
      screen.getByText('You do not have permission to edit this model deployment.'),
    ).toBeInTheDocument();
  });
});
