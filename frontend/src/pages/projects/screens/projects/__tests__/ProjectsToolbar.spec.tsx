import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useNavigate } from 'react-router-dom';
import { useIsAreaAvailable, type IsAreaAvailableStatus } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ProjectsToolbar from '#~/pages/projects/screens/projects/ProjectsToolbar';
import { WORKING_PROJECT_REVIEW_EVENT } from '#~/const';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unifiedProjectSelector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  useProjectChangeHandler: jest.fn(),
}));
jest.mock('../NewProjectButton', () => ({
  __esModule: true,
  default: ({ onProjectCreated }: { onProjectCreated: (name: string) => void }) => (
    <button type="button" onClick={() => onProjectCreated('new-project')}>
      Create project
    </button>
  ),
}));

describe('ProjectsToolbar', () => {
  const navigate = jest.fn();
  const props = {
    allowCreate: true,
    filterData: { Name: '', User: '' },
    onFilterUpdate: jest.fn(),
    aiProjectNum: 1,
    fullProjectNum: 1,
    projectFilter: 'All',
    setProjectFilter: jest.fn(),
  };
  const areaStatus = (status: boolean): IsAreaAvailableStatus => ({
    status,
    devFlags: null,
    featureFlags: null,
    reliantAreas: null,
    requiredCapabilities: null,
    requiredComponents: null,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useNavigate).mockReturnValue(navigate);
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'existing-project' },
      projects: [{ name: 'existing-project' }],
      status: 'listed',
      selectProject: jest.fn(),
    });
  });

  it('dispatches review request when UPS is enabled', () => {
    jest.mocked(useIsAreaAvailable).mockReturnValue(areaStatus(true));
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');

    render(<ProjectsToolbar {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: WORKING_PROJECT_REVIEW_EVENT,
        detail: { projectName: 'new-project' },
      }),
    );
    expect(navigate).not.toHaveBeenCalled();
    dispatchSpy.mockRestore();
  });

  it('navigates directly when UPS is disabled', () => {
    jest.mocked(useIsAreaAvailable).mockReturnValue(areaStatus(false));

    render(<ProjectsToolbar {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/new-project');
  });

  it('navigates directly when the created project is already active', () => {
    jest.mocked(useIsAreaAvailable).mockReturnValue(areaStatus(true));
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'new-project' },
      projects: [],
      status: 'listed',
      selectProject: jest.fn(),
    });

    render(<ProjectsToolbar {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    expect(navigate).toHaveBeenCalledWith('/projects/new-project');
  });
});
