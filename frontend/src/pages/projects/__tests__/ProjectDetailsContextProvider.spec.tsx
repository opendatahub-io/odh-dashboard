import * as React from 'react';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  WorkingProjectProvider,
  type ProjectIdentity,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import ProjectDetailsContextProvider from '#~/pages/projects/ProjectDetailsContext';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  useAccessReview: jest.fn(() => [true, true]),
  useTemplates: jest.fn(() => [[], true, undefined]),
}));
jest.mock('#~/api', () => ({
  useGroups: jest.fn(() => ({ data: [], loaded: true, error: undefined })),
  useTemplates: jest.fn(() => ({ data: [], loaded: true, error: undefined })),
}));
jest.mock('#~/concepts/projects/useSyncPreferredProject', () => jest.fn());
jest.mock('#~/pages/projects/notebook/useProjectNotebookStates', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined, refresh: jest.fn() })),
);
jest.mock('#~/pages/projects/notebook/useKueueStatusForNotebooks', () => ({
  useKueueStatusForNotebooks: jest.fn(() => ({ kueueStatusByNotebookName: {}, isLoading: false })),
}));
jest.mock('#~/pages/projects/notebook/useQueuePositions', () => ({
  useQueuePositions: jest.fn(() => ({})),
}));
jest.mock('#~/pages/projects/screens/detail/storage/useProjectPvcs', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined, refresh: jest.fn() })),
);
jest.mock('#~/pages/projects/screens/detail/connections/useConnections', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined, refresh: jest.fn() })),
);
jest.mock('#~/pages/projects/useProjectKueueInfo', () =>
  jest.fn(() => ({ localQueues: { data: [], loaded: true, error: undefined } })),
);
jest.mock('#~/pages/modelServing/useServingRuntimes', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/pages/modelServing/useInferenceServices', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/pages/modelServing/screens/projects/useServingRuntimeSecrets', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/pages/projects/projectSharing/useProjectSharing', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/pages/modelServing/customServingRuntimes/useTemplateOrder', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/pages/modelServing/customServingRuntimes/useTemplateDisablement', () =>
  jest.fn(() => ({ data: [], loaded: true, error: undefined })),
);
jest.mock('#~/utilities/useWatchHardwareProfiles', () => ({
  useWatchHardwareProfiles: jest.fn(() => ({ data: [], loaded: true, error: undefined })),
}));
jest.mock('#~/redux/selectors', () => ({
  useDashboardNamespace: jest.fn(() => ({ dashboardNamespace: 'opendatahub' })),
}));
jest.mock('#~/concepts/pipelines/context', () => ({
  PipelineContextProvider: ({ children }: React.PropsWithChildren) => children,
}));

const Capture: React.FC = () => {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
};

const projects = [
  mockProjectK8sResource({ k8sName: 'project-a' }),
  mockProjectK8sResource({ k8sName: 'project-b' }),
];

describe('ProjectDetailsContextProvider route synchronization', () => {
  beforeEach(() => {
    jest.mocked(useIsAreaAvailable).mockImplementation((area) => ({
      status: area === 'unified-project-selector' || area === 'ds-projects',
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    }));
  });

  it('should redirect a trailing-slash overview to the active masthead project', async () => {
    const identities: ProjectIdentity[] = projects.map((project) => ({
      name: project.metadata.name,
    }));

    const { rerender } = render(
      <MemoryRouter initialEntries={['/projects/project-a/']}>
        <ProjectsContext.Provider value={{ projects } as never}>
          <WorkingProjectProvider
            projects={identities}
            activeProject={identities[0]}
            onProjectChange={jest.fn()}
          >
            <Routes>
              <Route path="/projects/:namespace/*" element={<ProjectDetailsContextProvider />}>
                <Route index element={<Capture />} />
              </Route>
            </Routes>
          </WorkingProjectProvider>
        </ProjectsContext.Provider>
      </MemoryRouter>,
    );

    rerender(
      <MemoryRouter initialEntries={['/projects/project-a/']}>
        <ProjectsContext.Provider value={{ projects } as never}>
          <WorkingProjectProvider
            projects={identities}
            activeProject={identities[1]}
            onProjectChange={jest.fn()}
          >
            <Routes>
              <Route path="/projects/:namespace/*" element={<ProjectDetailsContextProvider />}>
                <Route index element={<Capture />} />
              </Route>
            </Routes>
          </WorkingProjectProvider>
        </ProjectsContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-testid="location"]')).toHaveTextContent(
        '/projects/project-b',
      ),
    );
  });
});
