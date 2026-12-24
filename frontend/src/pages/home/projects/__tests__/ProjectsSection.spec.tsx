import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import type { ProjectsContextType } from '@odh-dashboard/ui-core/context/ProjectsContext';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';
import ProjectsSection from '#~/pages/home/projects/ProjectsSection';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/host-api', () => ({ useAccessReview: jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { DS_PROJECTS_VIEW: 'ds-projects' },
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
  default: ({
    project,
    onProjectClick,
  }: {
    project: ProjectKind;
    onProjectClick: (project: ProjectKind) => void;
  }) => (
    <button type="button" onClick={() => onProjectClick(project)}>
      {project.metadata.name}
    </button>
  ),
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
  const requestProjectChange = jest.fn();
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
      requestProjectChange,
    });
    jest.mocked(useIsAreaAvailable).mockImplementation((area) => ({
      status: area === 'ds-projects',
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
  });

  const renderSection = (projects: ProjectKind[] = []) =>
    render(
      <ProjectsContext.Provider value={{ ...projectsContext, projects } as never}>
        <MemoryRouter>
          <ProjectsSection />
        </MemoryRouter>
      </ProjectsContext.Provider>,
    );

  it('should request confirmation before navigating to a different working project', () => {
    renderSection([mockProjectK8sResource({ k8sName: 'another-project' })]);

    fireEvent.click(screen.getByRole('button', { name: 'another-project' }));

    expect(requestProjectChange).toHaveBeenCalledWith({
      name: 'another-project',
      displayName: 'Test Project',
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('should navigate directly to the current working project', () => {
    renderSection([mockProjectK8sResource({ k8sName: 'existing-project' })]);

    fireEvent.click(screen.getByRole('button', { name: 'existing-project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/existing-project');
    expect(requestProjectChange).not.toHaveBeenCalled();
  });

  it('should navigate directly when no working project is selected', () => {
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: null,
      projects: [],
      status: 'listed',
      selectProject: jest.fn(),
      requestProjectChange,
    });
    renderSection([mockProjectK8sResource({ k8sName: 'another-project' })]);

    fireEvent.click(screen.getByRole('button', { name: 'another-project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/another-project');
    expect(requestProjectChange).not.toHaveBeenCalled();
  });

  it('should open working-project review after creating a different project', () => {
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

  it('should hide projects when the projects area is unavailable', () => {
    jest.mocked(useIsAreaAvailable).mockImplementation(() => ({
      status: false,
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
    renderSection();

    expect(screen.queryByTestId('landing-page-projects')).not.toBeInTheDocument();
  });

  it('navigates directly when the created project is already active', () => {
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
