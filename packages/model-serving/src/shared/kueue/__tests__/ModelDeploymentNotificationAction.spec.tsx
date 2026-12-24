import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import { ModelDeploymentsContext } from '../../../concepts/ModelDeploymentsContext';
import { useNavigateToDeploymentWizard } from '../../../components/deploymentWizard/useNavigateToDeploymentWizard';
import ModelDeploymentNotificationAction from '../ModelDeploymentNotificationAction';

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({ useAccessReview: jest.fn() }));
jest.mock('../../../components/deploymentWizard/useNavigateToDeploymentWizard', () => ({
  useNavigateToDeploymentWizard: jest.fn(),
}));
const model = mockInferenceServiceK8sResource({ namespace: 'project' });
const navigate = jest.fn();
const content = (loaded = true, uid = model.metadata.uid, errors?: Error[]) => (
  <MemoryRouter key={uid} initialEntries={[`/?modelAction=redeploy&modelUID=${uid ?? ''}`]}>
    <ModelDeploymentsContext.Provider
      value={{ deployments: [{ model, modelServingPlatformId: 'kserve' }], loaded, errors }}
    >
      <ModelDeploymentNotificationAction projectsLoaded={loaded} />
    </ModelDeploymentsContext.Provider>
  </MemoryRouter>
);
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useNavigateToDeploymentWizard).mockReturnValue(navigate);
  jest.mocked(useAccessReview).mockReturnValue([true, true]);
});
it.each([true, false])('should require update permission to redeploy (%s)', (allowed) => {
  jest.mocked(useAccessReview).mockReturnValue([allowed, true]);
  render(content());
  expect(navigate).toHaveBeenCalledTimes(allowed ? 1 : 0);
  expect(useAccessReview).toHaveBeenCalledWith(
    expect.objectContaining({ verb: 'update', namespace: 'project', name: model.metadata.name }),
    true,
  );
  if (!allowed) expect(screen.getByRole('heading', { name: /permission/ })).toBeInTheDocument();
});

it('should still resolve a target when another platform reports an error', () => {
  render(content(true, model.metadata.uid, [new Error('unrelated platform failed')]));
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading', { name: /not found/ })).not.toBeInTheDocument();
});
it('should wait for loading and reject a replacement UID', () => {
  const { rerender } = render(content(false));
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  rerender(content(true, 'deleted-uid'));
  expect(screen.getByRole('heading', { name: /Model deployment not found/ })).toBeInTheDocument();
  expect(navigate).not.toHaveBeenCalled();
});

it('should dismiss notification parameters with history replacement', () => {
  const Location = () => {
    const location = useLocation();
    const back = useNavigate();
    return (
      <>
        <output data-testid="location">
          {location.pathname}
          {location.search}
        </output>
        <button onClick={() => back(-1)}>Back</button>
      </>
    );
  };
  render(
    <MemoryRouter
      initialEntries={[
        '/previous',
        '/deployments/project?keep=yes&modelUID=deleted&modelAction=redeploy',
      ]}
    >
      <ModelDeploymentsContext.Provider value={{ deployments: [], loaded: true }}>
        <ModelDeploymentNotificationAction projectsLoaded />
        <Location />
      </ModelDeploymentsContext.Provider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Close Warning alert/ }));
  expect(
    screen.queryByRole('heading', { name: /Model deployment not found/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByTestId('location')).toHaveTextContent('/deployments/project?keep=yes');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByTestId('location')).toHaveTextContent('/previous');
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
});
