import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import EditExternalModelPage from '../EditExternalModelPage';

const mockUseParams = jest.fn(() => ({ modelName: 'test-model' }));

jest.mock('react-router-dom', () => ({
  ...jest.requireActual<typeof import('react-router-dom')>('react-router-dom'),
  useParams: () => mockUseParams(),
}));

let projectChangeConfirmationProps: {
  getProjectPath: (projectName: string) => string;
  description: (projectName: string) => React.ReactNode;
} | null = null;

jest.mock('~/app/hooks/useExternalModelsNamespace');
jest.mock('~/app/context/ExternalModelsContext');
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  useWorkingProjectRouteSync: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));
jest.mock('~/app/components/ProjectChangeConfirmation', () => ({
  __esModule: true,
  default: (props: typeof projectChangeConfirmationProps) => {
    projectChangeConfirmationProps = props;
    return null;
  },
}));
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({
    children,
    empty,
    emptyStatePage,
    loadError,
    errorMessage,
  }: React.PropsWithChildren<{
    empty?: boolean;
    emptyStatePage?: React.ReactNode;
    loadError?: Error;
    errorMessage?: string;
  }>) => (
    <div data-testid="applications-page">
      {loadError ? errorMessage : null}
      {empty ? emptyStatePage : null}
      {children}
    </div>
  ),
  EmptyStateErrorMessage: ({ title, bodyText }: { title: string; bodyText: string }) => (
    <div data-testid="empty-state-error-message">
      <span>{title}</span>
      <span>{bodyText}</span>
    </div>
  ),
  InvalidProject: ({ namespace }: { namespace?: string }) => (
    <div data-testid="invalid-project">Invalid project: {namespace}</div>
  ),
}));
jest.mock('../CreateExternalModel/CreateExternalModelForm', () => ({
  __esModule: true,
  default: () => <div data-testid="edit-external-model-form" />,
}));
jest.mock('../NoProjectsPage', () => ({
  __esModule: true,
  default: () => <div data-testid="no-projects-page" />,
}));

const mockUseExternalModelsNamespace = jest.mocked(useExternalModelsNamespace);
const mockUseExternalModelsContext = jest.mocked(useExternalModelsContext);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

describe('EditExternalModelPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    projectChangeConfirmationProps = null;
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'active-project' },
      projects: [{ name: 'claudia-kueue-test' }],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'claudia-kueue-test',
      resolvedNamespace: 'claudia-kueue-test',
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });
    mockUseExternalModelsContext.mockReturnValue({
      externalProvidersLoaded: true,
      externalProvidersError: undefined,
      externalModelsLoaded: true,
      externalModelsError: undefined,
      externalModels: [{ name: 'test-model', displayName: 'Test model' }],
    } as never);
  });

  it('registers discard confirmation for project changes', () => {
    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/claudia-kueue-test/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(projectChangeConfirmationProps).not.toBeNull();
    expect(projectChangeConfirmationProps?.description('new-project')).toBe(
      'Switching to new-project will discard your progress in the external model form.',
    );
    expect(projectChangeConfirmationProps?.getProjectPath('new-project')).toBe(
      '/ai-hub/models/deployments/external/new-project',
    );
  });

  it('should render the edit form for a valid project route', () => {
    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/claudia-kueue-test/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('edit-external-model-form')).toBeTruthy();
  });

  it('should synchronize the valid URL project when UPS is enabled', () => {
    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/claudia-kueue-test/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    const { useWorkingProjectRouteSync } = jest.requireMock(
      '@odh-dashboard/plugin-core/routing',
    ) as {
      useWorkingProjectRouteSync: jest.Mock;
    };
    expect(useWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({
        activeProjectName: 'active-project',
        routeProjectName: 'claudia-kueue-test',
        enabled: true,
        getProjectPath: expect.any(Function),
      }),
    );
  });

  it('should render invalid project state for an invalid UPS route', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'missing-project',
      resolvedNamespace: undefined,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: true,
    });

    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/missing-project/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('invalid-project').textContent).toContain('missing-project');
    expect(screen.queryByTestId('edit-external-model-form')).toBeNull();
  });

  it('should disable route synchronization when UPS is disabled', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);

    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/claudia-kueue-test/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    const { useWorkingProjectRouteSync } = jest.requireMock(
      '@odh-dashboard/plugin-core/routing',
    ) as {
      useWorkingProjectRouteSync: jest.Mock;
    };
    expect(useWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });

  it('should render select-project state when no project is selected', () => {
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

    render(
      <MemoryRouter initialEntries={['/ai-hub/models/deployments/external/test-model/edit']}>
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('empty-state-error-message').textContent).toContain(
      'Select a project to begin',
    );
  });

  it('should render no-project state when no projects exist', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: undefined,
      resolvedNamespace: undefined,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: true,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    render(
      <MemoryRouter initialEntries={['/ai-hub/models/deployments/external/test-model/edit']}>
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('no-projects-page')).toBeTruthy();
  });

  it('should render model-not-found state when the project exists but the model is missing', () => {
    mockUseExternalModelsContext.mockReturnValue({
      externalProvidersLoaded: true,
      externalProvidersError: undefined,
      externalModelsLoaded: true,
      externalModelsError: undefined,
      externalModels: [],
    } as never);
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'test-project',
      resolvedNamespace: 'test-project',
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/test-project/missing-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('empty-state-error-message').textContent).toContain(
      'External model not found',
    );
    expect(screen.queryByTestId('no-projects-page')).toBeNull();
    expect(screen.queryByTestId('edit-external-model-form')).toBeNull();
  });

  it('should render namespace load error', () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: 'test-project',
      resolvedNamespace: undefined,
      namespacesLoaded: false,
      namespacesLoadError: new Error('Unable to load projects'),
      shouldRedirect: false,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    render(
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/external/test-project/test-model/edit']}
      >
        <EditExternalModelPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('applications-page').textContent).toContain(
      'Unable to load external model.',
    );
  });
});
