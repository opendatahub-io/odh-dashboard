import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import AllExternalModelsPage from '../AllExternalModelsPage';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import { getExternalModelsPageLoaded } from '../utils';

jest.mock('~/app/context/ExternalModelsContext');
jest.mock('~/app/hooks/useExternalModelsNamespace');
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  WorkingProjectStatusValue: { ProviderAbsent: 'provider-absent' },
}));
jest.mock('@odh-dashboard/analytics/react', () => ({ useTrackEvent: () => jest.fn() }));
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  InvalidProject: () => null,
}));
jest.mock('../ExternalModelsTable', () => ({ ExternalModelsTable: () => null }));
jest.mock('../ExternalModelsToolBar', () => () => null);
jest.mock('../MaaSExternalResourcesProjectSelector', () => ({
  __esModule: true,
  default: () => <div data-testid="standalone-project-selector" />,
}));
jest.mock('../DeleteExternalModelModal', () => () => null);
jest.mock('../EmptyExternalModelsPage', () => () => null);
jest.mock('../NoProjectsPage', () => () => null);
jest.mock('~/odh/modelServingExtensions/MaaSPublishedPostDeployAlert', () => ({
  MaaSPublishedExternalPostDeployAlert: () => null,
}));

const mockUseExternalModelsContext = jest.mocked(useExternalModelsContext);
const mockUseExternalModelsNamespace = jest.mocked(useExternalModelsNamespace);

const LocationObserver = () => {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
};

describe('getExternalModelsPageLoaded', () => {
  it('should mark page loaded for a terminal namespace state before namespaces finish loading', () => {
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: false,
        hasTerminalNamespaceState: true,
        hasFinishedExternalModelsRequest: false,
      }),
    ).toBe(true);
  });

  it('should wait for both namespace and external model requests in a non-terminal state', () => {
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: false,
        hasTerminalNamespaceState: false,
        hasFinishedExternalModelsRequest: true,
      }),
    ).toBe(false);
    expect(
      getExternalModelsPageLoaded({
        namespacesLoaded: true,
        hasTerminalNamespaceState: false,
        hasFinishedExternalModelsRequest: true,
      }),
    ).toBe(true);
  });
});

describe('AllExternalModelsPage routing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'active-project' },
      projects: [{ name: 'active-project' }],
      selectProject: jest.fn(),
      status: 'listed',
    });
    mockUseExternalModelsContext.mockReturnValue({
      externalModels: [],
      externalModelsLoaded: true,
      externalModelsError: undefined,
      refreshExternalModels: jest.fn(),
      isEmpty: true,
      externalProviders: [],
      externalProvidersLoaded: true,
      externalProvidersError: undefined,
      refreshExternalProviders: jest.fn(),
      secrets: [],
      secretsLoaded: true,
      secretsError: undefined,
      refreshSecrets: jest.fn(),
    } as ReturnType<typeof useExternalModelsContext>);
  });

  it('redirects namespace-less UPS route to resolved active project', async () => {
    mockUseExternalModelsNamespace.mockReturnValue({
      urlNamespace: undefined,
      resolvedNamespace: 'ups-project',
      shouldRedirect: true,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      noProjects: false,
      noProjectSelected: false,
      isRouteInvalid: false,
    });

    render(
      <MemoryRouter initialEntries={['/ai-hub/models/deployments/external']}>
        <Routes>
          <Route path="/ai-hub/models/deployments/external" element={<AllExternalModelsPage />} />
          <Route
            path="/ai-hub/models/deployments/external/:namespace"
            element={<LocationObserver />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect((await screen.findByTestId('location')).textContent).toBe(
      '/ai-hub/models/deployments/external/ups-project',
    );
  });

  it.each(['listed', 'provider-absent'] as const)(
    'should show a page-level selector only without the working-project provider (%s)',
    (status) => {
      jest.mocked(useWorkingProject).mockReturnValue({
        activeProject: null,
        projects: [],
        selectProject: jest.fn(),
        status,
      });
      mockUseExternalModelsNamespace.mockReturnValue({
        urlNamespace: 'active-project',
        resolvedNamespace: 'active-project',
        shouldRedirect: false,
        namespacesLoaded: true,
        namespacesLoadError: undefined,
        noProjects: false,
        noProjectSelected: false,
        isRouteInvalid: false,
      });

      render(
        <MemoryRouter>
          <AllExternalModelsPage />
        </MemoryRouter>,
      );

      expect(screen.queryByTestId('standalone-project-selector') !== null).toBe(
        status === 'provider-absent',
      );
    },
  );
});
