import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import AllExternalModelsPage from '../AllExternalModelsPage';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import { getExternalModelsPageLoaded } from '../utils';

jest.mock('~/app/context/ExternalModelsContext');
jest.mock('~/app/hooks/useExternalModelsNamespace');
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/analytics/react', () => ({ useTrackEvent: () => jest.fn() }));
jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  InvalidProject: () => null,
}));
jest.mock('../ExternalModelsTable', () => ({ ExternalModelsTable: () => null }));
jest.mock('../ExternalModelsToolBar', () => () => null);
jest.mock('../MaaSExternalResourcesProjectSelector', () => () => null);
jest.mock('../DeleteExternalModelModal', () => () => null);
jest.mock('../EmptyExternalModelsPage', () => () => null);
jest.mock('../NoProjectsPage', () => () => null);
jest.mock('~/odh/modelServingExtensions/MaaSPublishedPostDeployAlert', () => ({
  MaaSPublishedExternalPostDeployAlert: () => null,
}));

const mockUseExternalModelsContext = jest.mocked(useExternalModelsContext);
const mockUseExternalModelsNamespace = jest.mocked(useExternalModelsNamespace);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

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
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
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
});
