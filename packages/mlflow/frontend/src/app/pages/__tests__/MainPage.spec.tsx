import '@testing-library/jest-dom';
import * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import MainPage from '~/app/pages/MainPage';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  WorkingProjectStatusValue: { Loading: 'loading' },
}));
jest.mock('~/app/hooks/useNamespaceSelectorWithPersistence', () => ({
  useNamespaceSelectorWithPersistence: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="applications-page">{children}</div>
  ),
  DashboardPopupIconButton: () => <button type="button" aria-label="Filter help" />,
}));
jest.mock('@odh-dashboard/internal/concepts/mlflow', () => ({
  MlflowExperimentSelector: ({ workspace }: { workspace: string }) => (
    <div data-testid="experiment-selector" data-workspace={workspace} />
  ),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseNamespaceSelector = jest.mocked(useNamespaceSelectorWithPersistence);

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
    </div>
  );
};

const legacyNamespaces = {
  namespaces: [{ name: 'legacy-a' }, { name: 'legacy-b' }],
  namespacesLoaded: true,
  preferredNamespace: { name: 'legacy-a' },
  updatePreferredNamespace: jest.fn(),
  clearStoredNamespace: jest.fn(),
  namespacesLoadError: undefined,
  initializationError: undefined,
};

describe('MainPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'project-a' },
      projects: [{ name: 'project-a' }],
      status: 'listed',
      selectProject: jest.fn(),
    } as ReturnType<typeof useWorkingProject>);
    mockUseNamespaceSelector.mockReturnValue(legacyNamespaces);
  });

  it('should use the active UPS project and synchronize it into the workspace query', async () => {
    render(
      <MemoryRouter initialEntries={['/main-view']}>
        <MainPage />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('experiment-selector')).toHaveAttribute(
      'data-workspace',
      'project-a',
    );
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/main-view?workspace=project-a'),
    );
  });

  it('should wait for UPS projects to load before showing an invalid workspace', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      status: WorkingProjectStatusValue.Loading,
      selectProject: jest.fn(),
    } as ReturnType<typeof useWorkingProject>);

    render(
      <MemoryRouter initialEntries={['/main-view?workspace=project-b']}>
        <MainPage />
      </MemoryRouter>,
    );

    expect(screen.queryByText('Project project-b was not found.')).not.toBeInTheDocument();
  });

  it('should use the legacy workspace and render the legacy selector when UPS is disabled', async () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);

    render(
      <MemoryRouter initialEntries={['/main-view']}>
        <MainPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('legacy-a')).toBeInTheDocument();
    expect(screen.getByTestId('experiment-selector')).toHaveAttribute('data-workspace', 'legacy-a');
  });

  it('should not render the experiment selector when no UPS project is active', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [{ name: 'project-a' }],
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);

    render(
      <MemoryRouter initialEntries={['/main-view']}>
        <MainPage />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('experiment-selector')).not.toBeInTheDocument();
  });

  it('should update the workspace and reset experiment state when the legacy project changes', async () => {
    const user = userEvent.setup();
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);

    render(
      <MemoryRouter initialEntries={['/main-view']}>
        <MainPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'legacy-a' }));
    await user.click(screen.getByText('legacy-b'));

    expect(legacyNamespaces.updatePreferredNamespace).toHaveBeenCalledWith({ name: 'legacy-b' });
    expect(screen.getByTestId('experiment-selector')).toHaveAttribute('data-workspace', 'legacy-b');
  });
});
