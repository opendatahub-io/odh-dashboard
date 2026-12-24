import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import GenAiCoreHeader from '~/app/GenAiCoreHeader';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => {
  const actual = jest.requireActual<
    typeof import('@odh-dashboard/ui-core/context/WorkingProjectContext')
  >('@odh-dashboard/ui-core/context/WorkingProjectContext');
  return {
    ...actual,
    useWorkingProject: jest.fn(),
  };
});

jest.mock('~/app/HeaderIcon', () => ({
  __esModule: true,
  default: () => <span data-testid="header-icon" />,
}));

jest.mock('~/app/GenAiCoreProjectSelector', () => ({
  __esModule: true,
  default: ({
    namespace,
    getRedirectPath,
  }: {
    namespace?: string;
    getRedirectPath: (namespace: string) => string;
  }) => (
    <button type="button" data-testid="project-selector">
      {getRedirectPath(namespace ?? '')}
    </button>
  ),
}));

jest.mock('@odh-dashboard/internal/concepts/projects/ProjectIconWithSize', () => ({
  ProjectIconWithSize: () => <span data-testid="project-icon" />,
}));

const mockUseWorkingProject = jest.mocked(useWorkingProject);

const TestIcon = () => <svg />;

const mockWorkingProjectStatus = (
  status: (typeof WorkingProjectStatusValue)[keyof typeof WorkingProjectStatusValue],
) => {
  mockUseWorkingProject.mockReturnValue({
    status,
    projects: [],
    activeProject: null,
    selectProject: jest.fn(),
    hasProjectChangeHandler: false,
  });
};

const renderHeader = ({
  icon,
  status = WorkingProjectStatusValue.Listed,
  getRedirectPath,
  namespace = 'ns-x',
}: {
  icon?: typeof TestIcon;
  status?: (typeof WorkingProjectStatusValue)[keyof typeof WorkingProjectStatusValue];
  getRedirectPath?: (namespace: string) => string;
  namespace?: string;
} = {}) => {
  mockWorkingProjectStatus(status);

  return render(
    <MemoryRouter initialEntries={[`/${namespace}`]}>
      <Routes>
        <Route
          path="/:namespace"
          element={
            <GenAiCoreHeader title="Playground" icon={icon} getRedirectPath={getRedirectPath} />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
};

describe('GenAiCoreHeader', () => {
  it('should render the title', () => {
    renderHeader();

    expect(screen.getByTestId('page-title')).toHaveTextContent('Playground');
  });

  it('should render the header icon when one is provided', () => {
    renderHeader({ icon: TestIcon });

    expect(screen.getByTestId('header-icon')).toBeInTheDocument();
  });

  it('should render the legacy project selector when the working project provider is absent', () => {
    const getRedirectPath = jest.fn((namespace: string) => `/gen-ai/playground/${namespace}`);

    renderHeader({ status: WorkingProjectStatusValue.ProviderAbsent, getRedirectPath });

    expect(screen.getByTestId('project-selector')).toBeInTheDocument();
    expect(screen.getByTestId('project-icon')).toBeInTheDocument();
    expect(screen.getByText('Project')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toHaveTextContent('/gen-ai/playground/ns-x');
    expect(getRedirectPath).toHaveBeenCalledWith('ns-x');
  });

  it('should not render the legacy project selector in hosted mode', () => {
    renderHeader({
      status: WorkingProjectStatusValue.Listed,
      getRedirectPath: () => '/gen-ai/playground',
    });

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
    expect(screen.queryByTestId('project-icon')).not.toBeInTheDocument();
    expect(screen.queryByText('Project')).not.toBeInTheDocument();
  });

  it('should not render the legacy project selector when no redirect path is provided', () => {
    renderHeader({ status: WorkingProjectStatusValue.ProviderAbsent });

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
    expect(screen.queryByText('Project')).not.toBeInTheDocument();
  });
});
