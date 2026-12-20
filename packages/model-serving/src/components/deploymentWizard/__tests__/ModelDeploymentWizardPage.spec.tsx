import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useDeploymentWizardTracking } from '../DeploymentWizardTrackingContext';
import { ModelDeploymentWizardPage } from '../ModelDeploymentWizardPage';

let latestTracking: ReturnType<typeof useDeploymentWizardTracking> | undefined;
let wizardMountCount = 0;

/** Stands in for the wizard. Its Refresh re-navigates the way `useRefreshWizardPage` does. */
const MockWizard: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  latestTracking = useDeploymentWizardTracking();
  latestTracking.yamlUsage.mark({ viewMode: 'form', isYAMLViewerEnabled: true });
  React.useEffect(() => {
    wizardMountCount += 1;
  }, []);
  return (
    <button
      data-testid="refresh"
      onClick={() =>
        navigate(location.pathname, {
          replace: true,
          state: { ...location.state, refreshKey: Date.now() },
        })
      }
    >
      Refresh
    </button>
  );
};

jest.mock('../ModelDeploymentWizard', () => ({
  __esModule: true,
  default: () => <MockWizard />,
}));
jest.mock('../../../concepts/ModelDeploymentsContext', () => ({
  ModelDeploymentsProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
jest.mock('../../../concepts/useAvailableClusterPlatforms', () => ({
  useAvailableClusterPlatforms: () => ({ clusterPlatforms: [], clusterPlatformsLoaded: true }),
}));
jest.mock('../../../concepts/useProjectServingPlatform', () => ({
  useProjectServingPlatform: () => ({ activePlatform: undefined }),
}));

const projectsContextValue = {
  projects: [],
  loaded: true,
  preferredProject: null,
  modelServingProjects: [],
  nonActiveProjects: [],
  updatePreferredProject: () => undefined,
  waitForProject: () => Promise.resolve(),
  loadError: undefined,
};

describe('ModelDeploymentWizardPage', () => {
  beforeEach(() => {
    latestTracking = undefined;
    wizardMountCount = 0;
  });

  it('should keep what was tracked when Refresh remounts the wizard', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/deploy', state: {} }]}>
        <ProjectsContext.Provider value={projectsContextValue}>
          <ModelDeploymentWizardPage />
        </ProjectsContext.Provider>
      </MemoryRouter>,
    );
    latestTracking?.yamlUsage.mark('yamlOpened');

    fireEvent.click(screen.getByTestId('refresh'));

    expect(wizardMountCount).toBe(2);
    expect(latestTracking?.yamlUsage.getProperties()).toEqual({
      yamlOpened: true,
      yamlEdited: false,
      yamlReverted: false,
      finalViewMode: 'form',
    });
  });
});
