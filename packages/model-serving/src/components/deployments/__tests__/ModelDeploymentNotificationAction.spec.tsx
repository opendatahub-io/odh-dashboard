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

jest.mock('../../deploymentWizard/useNavigateToDeploymentWizard', () => ({
  useNavigateToDeploymentWizard: jest.fn(),
}));
const Location: React.FC = () => <div data-testid="location">{useLocation().search}</div>;
const model = (): Deployment => ({
  modelServingPlatformId: 'kserve',
  model: mockInferenceServiceK8sResource({ name: 'model', namespace: 'project' }),
  status: { state: ModelDeploymentState.PENDING, message: 'Waiting for quota' },
});

const wrapperFor = (uid = '', redeploy = true): React.FC<React.PropsWithChildren> => {
  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <MemoryRouter
      initialEntries={[
        redeploy
          ? `/projects/project?section=model-server&modelAction=redeploy&modelUID=${uid}`
          : `/ai-hub/models/deployments/project?modelUID=${uid}`,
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

  it('should wait for its platform snapshot before redeploying while other watchers load', () => {
    const deployment = model();
    const { rerender } = render(<ModelDeploymentNotificationAction loaded={false} />, {
      wrapper: wrapperFor(deployment.model.metadata.uid),
    });
    expect(navigateToWizard).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(<ModelDeploymentNotificationAction loaded={false} deployments={[deployment]} />);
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

  it('should show a warning for View details only after the deployment is confirmed missing', () => {
    const deployment = model();
    const { rerender } = render(<ModelDeploymentNotificationAction loaded={false} />, {
      wrapper: wrapperFor(deployment.model.metadata.uid, false),
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(<ModelDeploymentNotificationAction loaded hasErrors />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(navigateToWizard).not.toHaveBeenCalled();
    rerender(<ModelDeploymentNotificationAction loaded deployments={[]} />);
    expect(screen.getByText('Model deployment not found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close Warning alert/ }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toBeEmptyDOMElement();
  });

  it('should not open a recreated deployment from an old notification', () => {
    const deployment = model();
    const recreated = model();
    render(<ModelDeploymentNotificationAction loaded deployments={[recreated]} />, {
      wrapper: wrapperFor(deployment.model.metadata.uid),
    });
    expect(navigateToWizard).not.toHaveBeenCalled();
    expect(screen.getByText('Model deployment not found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close Warning alert/ }));
    expect(screen.queryByText('Model deployment not found')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?section=model-server');
    expect(screen.getByTestId('location')).not.toHaveTextContent('modelAction');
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
        wrapper: wrapperFor(deployment.model.metadata.uid),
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
    jest.mocked(useAccessReview).mockReturnValue([false, true]);
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(navigateToWizard).not.toHaveBeenCalled();
    expect(
      screen.getByText('You do not have permission to edit this model deployment.'),
    ).toBeInTheDocument();
    jest.mocked(useAccessReview).mockReturnValue([true, true]);
    rerender(<ModelDeploymentNotificationAction loaded deployments={[deployment]} />);
    expect(navigateToWizard).toHaveBeenCalledTimes(1);
  });
});
