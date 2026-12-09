import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import AutomlInvalidProject from '~/app/components/empty-states/AutomlInvalidProject';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => {
  const { Link: RouterLink } =
    jest.requireActual<typeof import('react-router-dom')>('react-router-dom');

  return {
    __esModule: true,
    default: ({
      getSelectionHref,
      invalidDropdownPlaceholder,
      namespace,
      namespacesOverride,
      onSelection,
    }: {
      getSelectionHref: (projectName: string) => string;
      invalidDropdownPlaceholder: string;
      namespace: string;
      namespacesOverride: Array<{ name: string; displayName?: string }>;
      onSelection: (projectName: string) => void;
    }) => (
      <div>
        <span data-testid="selected-project">{namespace}</span>
        <span data-testid="selector-placeholder">{invalidDropdownPlaceholder}</span>
        {namespacesOverride.map((project) => (
          <RouterLink
            key={project.name}
            to={getSelectionHref(project.name)}
            onClick={() => onSelection(project.name)}
          >
            {project.displayName ?? project.name}
          </RouterLink>
        ))}
      </div>
    ),
  };
});

const mockUseWorkingProject = jest.mocked(useWorkingProject);

const LocationCapture: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
};

describe('AutomlInvalidProject', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should allow selecting another UPS project from an invalid-project page', async () => {
    const selectProject = jest.fn();
    const projects = [
      { name: 'project-a', displayName: 'Project A' },
      { name: 'project-b', displayName: 'Project B' },
    ];
    mockUseWorkingProject.mockReturnValue({
      projects,
      activeProject: null,
      selectProject,
      status: 'route-invalid',
    });

    render(
      <MemoryRouter initialEntries={['/develop-train/automl/experiments/missing-project']}>
        <AutomlInvalidProject
          projectName="missing-project"
          getProjectPath={(projectName) => `/develop-train/automl/experiments/${projectName}`}
        />
        <LocationCapture />
      </MemoryRouter>,
    );

    expect(screen.getByText('Project missing-project was not found.')).toBeInTheDocument();
    expect(screen.getByTestId('selector-placeholder')).toHaveTextContent('Select project');
    expect(screen.getByRole('link', { name: 'Project B' })).toHaveAttribute(
      'href',
      '/develop-train/automl/experiments/project-b',
    );

    fireEvent.click(screen.getByRole('link', { name: 'Project B' }));

    expect(selectProject).toHaveBeenCalledWith(projects[1]);
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/develop-train/automl/experiments/project-b',
      );
    });
  });
});
