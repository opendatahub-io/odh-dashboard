import React from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
  type Location,
} from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyCodeRefComponent } from '@odh-dashboard/plugin-core';
import { isRouteExtension, type RouteExtension } from '@odh-dashboard/plugin-core/extension-points';
import {
  DEPLOYMENT_WIZARD_PATH,
  DEPLOYMENT_WIZARD_ROUTE_PATTERN,
  DEPLOYMENTS_PATH,
} from '../../routes';
import { withRhaiiDeploymentWizardDefaults } from '../RhaiiDeploymentWizardRoute';

const createWizardRoute = (onRender: (location: Location) => void): RouteExtension => {
  const Wizard: React.FC = () => {
    onRender(useLocation());
    return <span data-testid="deployment-wizard">Deployment wizard</span>;
  };

  return {
    type: 'app.route',
    flags: { required: ['model-serving-shell'] },
    properties: {
      path: DEPLOYMENT_WIZARD_ROUTE_PATTERN,
      component: () => Promise.resolve({ default: Wizard }),
    },
  };
};

const renderWizardRoute = (location: string | Partial<Location>, refreshState?: object) => {
  const onRender = jest.fn<void, [Location]>();
  const extension = withRhaiiDeploymentWizardDefaults(createWizardRoute(onRender));
  if (!isRouteExtension(extension)) {
    throw new Error('Expected a wizard route extension');
  }

  const HistoryControls: React.FC = () => {
    const navigate = useNavigate();
    const historyAction = useNavigationType();
    return (
      <>
        <span data-testid="history-action">{historyAction}</span>
        <button type="button" onClick={() => void navigate(-1)}>
          Back
        </button>
        {refreshState && (
          <button
            type="button"
            onClick={() =>
              void navigate(DEPLOYMENT_WIZARD_PATH, { replace: true, state: refreshState })
            }
          >
            Refresh edit
          </button>
        )}
      </>
    );
  };

  render(
    <MemoryRouter initialEntries={[DEPLOYMENTS_PATH, location]}>
      <HistoryControls />
      <Routes>
        <Route path={DEPLOYMENTS_PATH} element={<p>Deployments</p>} />
        <Route
          path={extension.properties.path}
          element={<LazyCodeRefComponent component={extension.properties.component} />}
        />
      </Routes>
    </MemoryRouter>,
  );

  return onRender;
};

describe('withRhaiiDeploymentWizardDefaults', () => {
  const connectionDefaults = { hideFields: true, saveConnection: false };

  it('should leave other routes and the wizard feature gate intact', () => {
    const wizard = createWizardRoute(jest.fn());
    const otherRoute: RouteExtension = {
      ...wizard,
      properties: { ...wizard.properties, path: DEPLOYMENTS_PATH },
    };

    expect(withRhaiiDeploymentWizardDefaults(otherRoute)).toBe(otherRoute);
    expect(withRhaiiDeploymentWizardDefaults(wizard).flags).toEqual(wizard.flags);
  });

  it('should seed a direct link before mounting the wizard and keep its URL', async () => {
    const onRender = renderWizardRoute(`${DEPLOYMENT_WIZARD_PATH}?source=test#source`);
    await screen.findByTestId('deployment-wizard');

    const seededState = { initialData: { createConnectionData: connectionDefaults } };
    expect(onRender).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: DEPLOYMENT_WIZARD_PATH,
        search: '?source=test',
        hash: '#source',
        state: seededState,
      }),
    );
    expect(screen.getByTestId('history-action')).toHaveTextContent('REPLACE');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Deployments')).toBeInTheDocument();
  });

  it('should preserve project, return links, and the existing Secret reference on edit refresh', async () => {
    const existingDeployment = {
      model: { metadata: { name: 'my-model', namespace: 'my-project' } },
    };
    const state = {
      projectName: 'my-project',
      existingDeployment,
      returnRoute: DEPLOYMENTS_PATH,
      cancelReturnRoute: `${DEPLOYMENTS_PATH}/my-project`,
    };
    const refreshedData = {
      isEditing: true,
      modelLocationData: { type: 'existing', connection: 'existing-uri-secret' },
    };
    const onRender = renderWizardRoute(
      {
        pathname: DEPLOYMENT_WIZARD_PATH,
        state: { ...state, initialData: { createConnectionData: connectionDefaults } },
      },
      { ...state, refreshKey: 42, initialData: refreshedData },
    );
    await screen.findByTestId('deployment-wizard');
    expect(screen.getByTestId('history-action')).toHaveTextContent('POP');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh edit' }));

    const expectedState = {
      ...state,
      refreshKey: 42,
      initialData: { ...refreshedData, createConnectionData: connectionDefaults },
    };
    await waitFor(() =>
      expect(onRender).toHaveBeenLastCalledWith(expect.objectContaining({ state: expectedState })),
    );
  });
});
