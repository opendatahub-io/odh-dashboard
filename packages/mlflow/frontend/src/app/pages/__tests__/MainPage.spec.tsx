import '@testing-library/jest-dom';
import * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import MainPage from '~/app/pages/MainPage';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  WorkingProjectStatusValue: { Loading: 'loading' },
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

const mockUseWorkingProject = jest.mocked(useWorkingProject);

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
    </div>
  );
};

describe('MainPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'project-a' },
      projects: [{ name: 'project-a' }],
      status: 'listed',
      selectProject: jest.fn(),
    } as ReturnType<typeof useWorkingProject>);
  });

  it('should use the active project and synchronize it into the workspace query', async () => {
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

  it('should wait for projects to load before showing an invalid workspace', () => {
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

  it('should not render the experiment selector when no project is active', () => {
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

  it('should show the active project name in the project row', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'project-a', displayName: 'Project A' },
      projects: [{ name: 'project-a' }],
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);

    render(
      <MemoryRouter initialEntries={['/main-view']}>
        <MainPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mlflow-working-project')).toHaveTextContent('Project A');
  });
});
