import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { HostApiCoreServices, HostApiServices } from '@odh-dashboard/plugin-core/host-api';
import { HostApiContext, HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import NoProjectsPage from '../NoProjectsPage';
import { TrackingProvider } from '../../../__tests__/TrackingProvider';

const checkAccess = jest.fn<
  ReturnType<HostApiCoreServices['checkAccess']>,
  Parameters<HostApiCoreServices['checkAccess']>
>();
type CreateProject = NonNullable<HostApiServices['createProject']>;
const createProject = jest.fn<ReturnType<CreateProject>, Parameters<CreateProject>>();

const makeHostApi = (services: Pick<HostApiServices, 'createProject'>): HostApiServices => ({
  useTemplates: () => [[], true, undefined],
  setProjectServingPlatform: async (name) => name,
  useWatchConnectionTypes: () => [[], true, undefined, async () => []],
  useServingConnections: () => [[], true, undefined, async () => []],
  getDashboardConfigTemplateOrder: async () => [],
  getDashboardConfigTemplateDisablement: async () => [],
  isProjectNIMSupported: () => false,
  ...services,
  ConnectionTypeFormFields: () => null,
  contexts: {
    ProjectDetailsContext: React.createContext(null),
    ModelServingContext: React.createContext(null),
    ModelServingContextProvider: ({ children }) => <>{children}</>,
  },
});

const renderPage = (services?: Pick<HostApiServices, 'createProject'>) => {
  const coreApi: HostApiCoreServices = {
    dashboardNamespace: 'dashboard',
    checkAccess,
    fetchDashboardConfig: async () => {
      throw new Error('unused');
    },
    fetchClusterSettings: async () => {
      throw new Error('unused');
    },
    updateClusterSettings: async () => ({ success: true, error: '' }),
  };
  return render(
    <MemoryRouter>
      <TrackingProvider>
        <HostApiCoreContext.Provider value={coreApi}>
          {services ? (
            <HostApiContext.Provider value={makeHostApi(services)}>
              <NoProjectsPage />
            </HostApiContext.Provider>
          ) : (
            <NoProjectsPage />
          )}
        </HostApiCoreContext.Provider>
      </TrackingProvider>
    </MemoryRouter>,
  );
};

describe('NoProjectsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    checkAccess.mockResolvedValue(true);
  });

  it('should show namespace guidance and skip the review with the default host context', async () => {
    renderPage();

    expect(
      screen.getByText(
        'To deploy a model, ask your administrator for access to a deployment namespace.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('create-project')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('create-project-admin-help'));
    expect(
      await screen.findByText(
        'Ask your administrator for access to an existing deployment namespace.',
      ),
    ).toBeInTheDocument();
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it('should show Create project when the host provides a callback and the review allows it', async () => {
    renderPage({ createProject });

    expect(await screen.findByTestId('create-project')).toBeInTheDocument();
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        group: 'project.openshift.io',
        resource: 'projectrequests',
        verb: 'create',
      }),
    );
  });

  it('should retain administrator help when project creation is denied', async () => {
    checkAccess.mockResolvedValue(false);
    renderPage({ createProject });

    await waitFor(() => expect(checkAccess).toHaveBeenCalled());
    fireEvent.click(await screen.findByTestId('create-project-admin-help'));
    expect(
      await screen.findByText('To request a new project, contact your administrator.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('create-project')).not.toBeInTheDocument();
  });
});
