import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Deployment } from '../../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import { ModelDeploymentState } from '../../../shared/types';
import ModelDeploymentNotificationAction from '../ModelDeploymentNotificationAction';
import { useNavigateToDeploymentWizard } from '../../deploymentWizard/useNavigateToDeploymentWizard';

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

describe('ModelDeploymentNotificationAction', () => {
  const navigateToWizard = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useNavigateToDeploymentWizard).mockReturnValue(navigateToWizard);
  });

  it('should wait for live data, open the requested model, and clear the action on close', () => {
    const deployment = model();
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MemoryRouter
        initialEntries={[
          `/projects/project?section=model-server&modelAction=details&modelUID=${
            deployment.model.metadata.uid ?? ''
          }`,
        ]}
      >
        {children}
        <Location />
      </MemoryRouter>
    );
    const { rerender } = render(<ModelDeploymentNotificationAction loaded={false} />, { wrapper });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('model: Waiting for quota');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?section=model-server');
    expect(screen.getByTestId('location')).not.toHaveTextContent('modelAction');
  });

  it('should open the existing deployment in the redeploy wizard once', () => {
    const deployment = model();
    render(
      <MemoryRouter
        initialEntries={[
          `/projects/project?section=model-server&modelAction=redeploy&modelUID=${
            deployment.model.metadata.uid ?? ''
          }`,
        ]}
      >
        <ModelDeploymentNotificationAction loaded deployments={[deployment]} />
      </MemoryRouter>,
    );
    expect(useNavigateToDeploymentWizard).toHaveBeenCalledWith(deployment);
    expect(navigateToWizard).toHaveBeenCalledTimes(1);
    expect(navigateToWizard).toHaveBeenCalledWith('project');
  });

  it('should not open a recreated deployment from an old notification', () => {
    const deployment = model();
    const recreated = model();
    render(
      <MemoryRouter
        initialEntries={[
          `/projects/project?section=model-server&modelAction=details&modelUID=${
            deployment.model.metadata.uid ?? ''
          }`,
        ]}
      >
        <ModelDeploymentNotificationAction loaded deployments={[recreated]} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Model deployment is no longer available')).toBeInTheDocument();
  });
});
