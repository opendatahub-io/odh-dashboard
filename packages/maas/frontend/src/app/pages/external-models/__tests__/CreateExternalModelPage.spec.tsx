import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import CreateExternalModelPage from '../CreateExternalModelPage';

jest.mock('~/app/hooks/useExternalModelsNamespace');
jest.mock('~/app/context/ExternalModelsContext');
jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  useWorkingProjectRouteSync: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  requiresWorkingProjectSelection: (status: string) =>
    ['loading', 'project-source-error', 'no-project-selected'].includes(status),
  WorkingProjectStatusValue: {
    Loading: 'loading',
    ProviderAbsent: 'provider-absent',
  },
}));
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({
    children,
    empty,
    emptyStatePage,
    loaded,
  }: React.PropsWithChildren<{
    empty?: boolean;
    emptyStatePage?: React.ReactNode;
    loaded?: boolean;
  }>) => (
    <div data-testid="applications-page">
      {!loaded ? 'Loading' : empty ? emptyStatePage : children}
    </div>
  ),
  InvalidProject: ({ namespace }: { namespace?: string }) => (
    <div data-testid="invalid-project">Project {namespace} was not found.</div>
  ),
  EmptyStateErrorMessage: ({ title, bodyText }: { title: string; bodyText: string }) => (
    <div data-testid="empty-state-error-message">
      <span>{title}</span>
      <span>{bodyText}</span>
    </div>
  ),
}));
jest.mock('../CreateExternalModel/CreateExternalModelForm', () => ({
  __esModule: true,
  default: () => <div data-testid="create-external-model-form" />,
}));
jest.mock('../NoProjectsPage', () => ({
  __esModule: true,
  default: () => <div data-testid="no-projects-page" />,
}));
jest.mock('~/app/components/ProjectChangeConfirmation', () => ({
  __esModule: true,
  default: () => null,
}));

const mockUseExternalModelsNamespace = jest.mocked(useExternalModelsNamespace);
const mockUseExternalModelsContext = jest.mocked(useExternalModelsContext);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/ai-hub/models/deployments/external/asda/register']}>
      <CreateExternalModelPage />
    </MemoryRouter>,
  );

describe('CreateExternalModelPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseExternalModelsContext.mockReturnValue({
      externalProvidersLoaded: true,
      externalProvidersError: undefined,
    } as ReturnType<typeof useExternalModelsContext>);
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);
  });

  it('renders invalid project state for an invalid URL namespace', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'asda',
      resolvedNamespace: undefined,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: true,
    });

    renderPage();

    expect(screen.getByTestId('invalid-project').textContent).toContain(
      'Project asda was not found.',
    );
    expect(screen.queryByTestId('create-external-model-form')).toBeNull();
  });

  it('renders no-project state when no project is selected', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: undefined,
      resolvedNamespace: undefined,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: true,
      isRouteInvalid: false,
    });

    renderPage();

    expect(screen.getByTestId('empty-state-error-message').textContent).toContain(
      'Select a project to begin',
    );
    expect(screen.queryByTestId('create-external-model-form')).toBeNull();
  });

  it('should preserve standalone form behavior without a working-project provider', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: 'provider-absent',
    } as ReturnType<typeof useWorkingProject>);
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'legacy-project',
      resolvedNamespace: 'legacy-project',
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    renderPage();

    expect(screen.getByTestId('create-external-model-form')).toBeTruthy();
    expect(useWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });

  it('should synchronize the project route without a feature flag', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'active-project',
      resolvedNamespace: 'active-project',
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    renderPage();

    expect(useWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, routeProjectName: 'active-project' }),
    );
    expect(screen.getByTestId('create-external-model-form')).toBeTruthy();
  });
});
