import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import type { ProjectRouteLocation } from '@odh-dashboard/plugin-core/routing';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import InvalidDataConnectHubProject from '~/app/pages/InvalidDataConnectHubProject';

jest.mock('react-router-dom', () => ({
  useNavigate: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/components/EmptyStateErrorMessage', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => ({
  __esModule: true,
  default: ({ onSelection }: { onSelection: (name: string) => void }) => (
    <button type="button" onClick={() => onSelection('project-b')}>
      Select project-b
    </button>
  ),
}));

const mockUseNavigate = jest.mocked(useNavigate);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

describe('InvalidDataConnectHubProject', () => {
  it('should select the project and replace the invalid route', () => {
    const navigate = jest.fn();
    const selectProject = jest.fn();
    const location: ProjectRouteLocation = {
      pathname: '/ai-hub/connections/connections',
      search: '?project=project-b',
      hash: '#connections',
    };

    mockUseNavigate.mockReturnValue(navigate);
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [{ name: 'project-a' }, { name: 'project-b' }],
      selectProject,
      status: 'listed',
    } as unknown as ReturnType<typeof useWorkingProject>);

    render(
      <InvalidDataConnectHubProject
        projectName="missing-project"
        getProjectLocation={() => location}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select project-b' }));

    expect(selectProject).toHaveBeenCalledWith({ name: 'project-b' });
    expect(navigate).toHaveBeenCalledWith(location, { replace: true });
  });
});
