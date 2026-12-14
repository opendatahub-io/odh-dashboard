import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ModelDeploymentsContext } from '../../../concepts/ModelDeploymentsContext';
import GlobalDeploymentsView, {
  shouldShowGlobalDeploymentsEmptyState,
} from '../GlobalDeploymentsView';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core', () => {
  const actual = jest.requireActual('@odh-dashboard/ui-core');
  const ApplicationsPage = ({
    children,
    emptyStatePage,
    empty,
  }: React.PropsWithChildren<{
    empty?: boolean;
    emptyStatePage?: React.ReactNode;
  }>) => <div data-testid="applications-page">{empty ? emptyStatePage : children}</div>;

  return {
    ...actual,
    ApplicationsPage,
  };
});
jest.mock('../GlobalDeploymentsTable', () => ({
  __esModule: true,
  default: () => <div data-testid="deployments-table" />,
}));
jest.mock('../GlobalModelsLoading', () => ({ __esModule: true, default: () => null }));
jest.mock('../ModelServingProjectSelection', () => ({ __esModule: true, default: () => null }));
jest.mock('../../deployments/DeploymentsBannerSlot', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../NoProjectsPage', () => ({ __esModule: true, default: () => <div>No projects</div> }));
jest.mock('../GlobalNoModelsView', () => ({
  __esModule: true,
  GlobalNoModelsView: () => <div>No deployed models</div>,
}));
jest.mock('../../projectDetails/EmptyModelServingPlatform', () => ({
  __esModule: true,
  default: () => <div>No serving platform</div>,
}));
jest.mock('../../../concepts/useModelServingDeployMethods', () => ({
  useModelServingDeployMethods: () => ({ hasDeployMethods: true, deployMethods: [] }),
}));
jest.mock('../utils', () => ({
  ...jest.requireActual('../utils'),
  getWorkingProjectLoadError: () => undefined,
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

const mockProject = { metadata: { name: 'project-a' } } as never;

const renderDeploymentsView = (isUnifiedProjectSelectorEnabled: boolean) => {
  mockUseIsAreaAvailable.mockReturnValue({
    status: isUnifiedProjectSelectorEnabled,
  } as ReturnType<typeof useIsAreaAvailable>);
  mockUseWorkingProject.mockReturnValue({
    activeProject: { name: 'project-a' },
    projects: [{ name: 'project-a' }],
    status: 'listed',
    selectProject: jest.fn(),
  } as ReturnType<typeof useWorkingProject>);

  return render(
    <MemoryRouter>
      <ProjectsContext.Provider
        value={
          {
            projects: [mockProject],
            loaded: true,
            preferredProject: mockProject,
          } as never
        }
      >
        <ModelDeploymentsContext.Provider
          value={{
            deployments: [],
            loaded: true,
            errors: [new Error('watcher failed')],
            projects: [mockProject],
          }}
        >
          <GlobalDeploymentsView projects={[mockProject]} projectsLoaded />
        </ModelDeploymentsContext.Provider>
      </ProjectsContext.Provider>
    </MemoryRouter>,
  );
};

describe('shouldShowGlobalDeploymentsEmptyState', () => {
  const baseOptions = {
    availableProjectsCount: 1,
    isLoading: false,
    hasDeployments: false,
    hasDeployMethods: true,
  };

  it('suppresses getting-started empty state for UPS deployment errors', () => {
    expect(
      shouldShowGlobalDeploymentsEmptyState({
        ...baseOptions,
        isUnifiedProjectSelectorEnabled: true,
        hasDeploymentErrors: true,
      }),
    ).toBe(false);
  });

  it('preserves legacy getting-started empty state for deployment errors', () => {
    expect(
      shouldShowGlobalDeploymentsEmptyState({
        ...baseOptions,
        isUnifiedProjectSelectorEnabled: false,
        hasDeploymentErrors: true,
      }),
    ).toBe(true);
  });

  it('shows empty state without deployment errors', () => {
    expect(
      shouldShowGlobalDeploymentsEmptyState({
        ...baseOptions,
        isUnifiedProjectSelectorEnabled: true,
        hasDeploymentErrors: false,
      }),
    ).toBe(true);
  });
});

describe('GlobalDeploymentsView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should render the error alert and empty table for UPS deployment errors', () => {
    renderDeploymentsView(true);

    expect(screen.getByTestId('error-loading-deployments')).toBeInTheDocument();
    expect(screen.getByTestId('deployments-table')).toBeInTheDocument();
    expect(screen.queryByText('No deployed models')).not.toBeInTheDocument();
  });

  it('should preserve the legacy getting-started view for deployment errors', () => {
    renderDeploymentsView(false);

    expect(screen.getByTestId('error-loading-deployments')).toBeInTheDocument();
    expect(screen.getByText('No deployed models')).toBeInTheDocument();
    expect(screen.queryByTestId('deployments-table')).not.toBeInTheDocument();
  });
});
