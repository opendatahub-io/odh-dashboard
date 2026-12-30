import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import type { ProjectsContextType } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';
import ProjectsSection from '#~/pages/home/projects/ProjectsSection';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/host-api', () => ({ useAccessReview: jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { DS_PROJECTS_VIEW: 'ds-projects', UNIFIED_PROJECT_SELECTOR: 'ups' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  useProjectChangeHandler: jest.fn(),
}));
jest.mock('react-cool-dimensions', () => ({
  __esModule: true,
  default: () => ({ observe: jest.fn() }),
}));
jest.mock('#~/pages/projects/screens/projects/ManageProjectModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: (name?: string) => void }) => (
    <button type="button" onClick={() => onClose('new-project')}>
      Finish creating project
    </button>
  ),
}));
jest.mock('#~/pages/home/projects/ProjectsLoading', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('#~/pages/home/projects/ProjectCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('#~/pages/home/projects/CreateProjectCard', () => ({
  default: ({ onCreateProject }: { onCreateProject: () => void }) => (
    <button type="button" onClick={onCreateProject}>
      Create project card
    </button>
  ),
  __esModule: true,
}));
jest.mock('#~/pages/home/projects/ProjectsSectionHeader', () => ({
  default: ({ onCreateProject }: { onCreateProject: () => void }) => (
    <button type="button" onClick={onCreateProject}>
      Create project header
    </button>
  ),
  __esModule: true,
}));

describe('ProjectsSection', () => {
  const navigate = jest.fn();
  const projectsContext: ProjectsContextType = {
    projects: [],
    modelServingProjects: [],
    nonActiveProjects: [],
    preferredProject: null,
    updatePreferredProject: jest.fn(),
    waitForProject: jest.fn(),
    loaded: true,
    loadError: undefined,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useNavigate).mockReturnValue(navigate);
    jest.mocked(useAccessReview).mockReturnValue([true, true]);
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'existing-project' },
      projects: [{ name: 'existing-project' }],
      status: 'listed',
      selectProject: jest.fn(),
    });
    jest.mocked(useIsAreaAvailable).mockImplementation((area) => ({
      status: area === 'ds-projects' || area === 'ups',
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
  });

  const renderSection = () =>
    render(
      <ProjectsContext.Provider value={projectsContext as never}>
        <MemoryRouter>
          <ProjectsSection />
        </MemoryRouter>
      </ProjectsContext.Provider>,
    );

  it('opens UPS review after creating a project when UPS is enabled', () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Create project header' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish creating project' }));

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: WORKING_PROJECT_REVIEW_EVENT,
        detail: { projectName: 'new-project' },
      }),
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Finish creating project' }),
    ).not.toBeInTheDocument();
    dispatchSpy.mockRestore();
  });

  it('navigates directly after creating a project when UPS is disabled', () => {
    jest.mocked(useIsAreaAvailable).mockImplementation((area) => ({
      status: area === 'ds-projects',
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Create project header' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish creating project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/new-project');
  });

  it('navigates directly when the created project is already active', () => {
    jest.mocked(useIsAreaAvailable).mockImplementation((area) => ({
      status: area === 'ds-projects' || area === 'ups',
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'new-project' },
      projects: [{ name: 'new-project' }],
      status: 'listed',
      selectProject: jest.fn(),
    });
    renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Create project header' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish creating project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/new-project');
  });
});
