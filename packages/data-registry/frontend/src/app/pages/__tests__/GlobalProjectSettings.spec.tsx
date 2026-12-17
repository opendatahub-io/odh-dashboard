import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import GlobalProjectSettings from '~/app/pages/GlobalProjectSettings';
import {
  DataRegistryApiError,
  fetchGlobalProjectSetting,
  updateGlobalProjectSetting,
} from '~/app/api/dataRegistry';

const mockUseIsDataRegistryAdmin = jest.fn();
const mockUseResolvedExtensions = jest.mocked(useResolvedExtensions);

jest.mock('~/app/hooks/useIsDataRegistryAdmin', () => ({
  __esModule: true,
  default: () => mockUseIsDataRegistryAdmin(),
}));

jest.mock('@odh-dashboard/plugin-core', () => ({
  useResolvedExtensions: jest.fn(),
}));

jest.mock('~/app/api/dataRegistry', () => ({
  DataRegistryApiError: class MockDataRegistryApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  fetchGlobalProjectSetting: jest.fn(),
  updateGlobalProjectSetting: jest.fn(),
}));

const setting = {
  state: 'selected' as const,
  projects: [{ namespace: 'shared-catalog' }],
  uid: 'config-uid',
  resourceVersion: '12',
};

const project = (k8sName: string, displayName: string): ProjectsContextType['projects'][number] =>
  ({
    kind: 'Project',
    apiVersion: 'project.openshift.io/v1',
    metadata: {
      name: k8sName,
      annotations: { 'openshift.io/display-name': displayName },
    },
    status: { phase: 'Active' },
  }) as ProjectsContextType['projects'][number];

const sharedCatalogProject = project('shared-catalog', 'Shared catalog');

const renderSettings = (
  initialProjects: ProjectsContextType['projects'] = [sharedCatalogProject],
) => {
  const createContextValue = (projects: ProjectsContextType['projects']): ProjectsContextType => ({
    projects,
    modelServingProjects: projects,
    nonActiveProjects: [],
    preferredProject: null,
    updatePreferredProject: jest.fn(),
    waitForProject: jest.fn().mockResolvedValue(undefined),
    loaded: true,
    loadError: undefined,
  });

  const projectContext: ProjectsContextType = {
    ...createContextValue(initialProjects),
  };

  const view = render(
    <MemoryRouter>
      <ProjectsContext.Provider value={projectContext}>
        <GlobalProjectSettings />
      </ProjectsContext.Provider>
    </MemoryRouter>,
  );

  return {
    ...view,
    setProjects: (projects: ProjectsContextType['projects']) =>
      view.rerender(
        <MemoryRouter>
          <ProjectsContext.Provider value={createContextValue(projects)}>
            <GlobalProjectSettings />
          </ProjectsContext.Provider>
        </MemoryRouter>,
      ),
  };
};

describe('GlobalProjectSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsDataRegistryAdmin.mockReturnValue(true);
    mockUseResolvedExtensions.mockReturnValue([[], true, []]);
    jest.mocked(fetchGlobalProjectSetting).mockResolvedValue(setting);
  });

  it('restricts direct route access for non-admin users', () => {
    mockUseIsDataRegistryAdmin.mockReturnValue(false);

    renderSettings();

    expect(screen.getByText('Settings access restricted')).toBeInTheDocument();
    expect(fetchGlobalProjectSetting).not.toHaveBeenCalled();
  });

  it('saves removal through the caller-authorized compare-and-swap request', async () => {
    jest.mocked(updateGlobalProjectSetting).mockResolvedValue({
      state: 'unset',
      projects: [],
      uid: 'config-uid',
      resourceVersion: '13',
    });

    renderSettings();

    await screen.findByText('Shared catalog');
    fireEvent.click(screen.getByRole('button', { name: 'Remove as global project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(updateGlobalProjectSetting).toHaveBeenCalledWith({
        projects: [],
        expectedUID: 'config-uid',
        expectedResourceVersion: '12',
      }),
    );
    expect(await screen.findByText('Global data settings saved')).toBeInTheDocument();
  });

  it('warns when the saved source is not in ProjectsContext and allows removal', async () => {
    renderSettings([project('another-project', 'Another project')]);

    expect(await screen.findByText('Saved source is not currently selectable')).toBeInTheDocument();
    expect(screen.getByText(/not in your caller-visible Active Projects/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove as global project' })).toBeEnabled();
  });

  it('checks a selected project against the current ProjectsContext before sending', async () => {
    const anotherProject = project('another-project', 'Another project');
    const view = renderSettings([sharedCatalogProject, anotherProject]);

    await screen.findByText('Shared catalog');
    fireEvent.click(screen.getByTestId('project-selector-toggle'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Another project' }));
    view.setProjects([sharedCatalogProject]);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/selected project is no longer available/i)).toBeInTheDocument();
    expect(updateGlobalProjectSetting).not.toHaveBeenCalled();
  });

  it('does not claim the latest setting loaded when conflict refresh fails', async () => {
    jest
      .mocked(updateGlobalProjectSetting)
      .mockRejectedValue(new DataRegistryApiError('conflict', 409));
    jest
      .mocked(fetchGlobalProjectSetting)
      .mockResolvedValueOnce(setting)
      .mockRejectedValueOnce(new Error('read failed'));

    renderSettings();

    await screen.findByText('Shared catalog');
    fireEvent.click(screen.getByRole('button', { name: 'Remove as global project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText(/latest value could not be loaded: read failed/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('The latest stored selection has been loaded. Review it before saving.'),
    ).not.toBeInTheDocument();
  });
});
