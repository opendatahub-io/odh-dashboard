import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { AreaContext, type IsAreaAvailableStatus } from '@odh-dashboard/plugin-core/areas';
import MaaSGovernancePage from '~/app/pages/maas-governance/MaaSGovernancePage';

const mockNavigate = jest.fn();
let mockTab: string | undefined;
let mockIsEmpty = false;

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
  useParams: () => ({ tab: mockTab }),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({
    subscriptions: [{ name: 'sub-1' }],
    policies: [{ name: 'policy-1' }],
    modelRefs: [{ name: 'model-1' }],
    groups: [],
    overviewRows: [],
    isEmpty: mockIsEmpty,
    loaded: true,
    subscriptionsLoaded: true,
    policiesLoaded: true,
    modelRefsLoaded: true,
    groupsLoaded: true,
    overviewLoaded: true,
    error: undefined,
    overviewError: undefined,
    refresh: jest.fn(),
  }),
}));

jest.mock('~/app/pages/maas-governance/OverviewTab', () => {
  const MockOverviewTab = () => <div data-testid="mock-overview-tab">OverviewTab</div>;
  MockOverviewTab.displayName = 'MockOverviewTab';
  return { __esModule: true, default: MockOverviewTab };
});

jest.mock('~/app/pages/maas-governance/SubscriptionsTab', () => {
  const MockSubscriptionsTab = () => (
    <div data-testid="mock-subscriptions-tab">SubscriptionsTab</div>
  );
  MockSubscriptionsTab.displayName = 'MockSubscriptionsTab';
  return { __esModule: true, default: MockSubscriptionsTab };
});

jest.mock('~/app/pages/maas-governance/AuthPoliciesTab', () => {
  const MockAuthPoliciesTab = () => <div data-testid="mock-auth-policies-tab">AuthPoliciesTab</div>;
  MockAuthPoliciesTab.displayName = 'MockAuthPoliciesTab';
  return { __esModule: true, default: MockAuthPoliciesTab };
});

jest.mock('~/app/pages/maas-governance/ServiceTemplatesTab', () => {
  const MockServiceTemplatesTab = () => (
    <div data-testid="mock-service-templates-tab">ServiceTemplatesTab</div>
  );
  MockServiceTemplatesTab.displayName = 'MockServiceTemplatesTab';
  return { __esModule: true, default: MockServiceTemplatesTab };
});

const renderWithAreas = (areas: Record<string, boolean>, store = new PluginStore({})) => {
  const areasStatus = Object.fromEntries(
    Object.entries(areas).map(([area, status]): [string, IsAreaAvailableStatus] => [
      area,
      {
        status,
        devFlags: null,
        featureFlags: null,
        reliantAreas: null,
        requiredComponents: null,
        requiredCapabilities: null,
      },
    ]),
  );
  return render(
    <PluginStoreProvider store={store}>
      <AreaContext.Provider value={{ dscStatus: null, dsciStatus: null, areasStatus }}>
        <MemoryRouter>
          <MaaSGovernancePage />
        </MemoryRouter>
      </AreaContext.Provider>
    </PluginStoreProvider>,
  );
};

describe('MaaSGovernancePage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTab = undefined;
    mockIsEmpty = false;
  });

  it('should show title and description', () => {
    render(<MaaSGovernancePage />);

    expect(screen.getByTestId('app-page-title')).toHaveTextContent('MaaS governance');
    expect(screen.getByTestId('app-page-description')).toHaveTextContent(
      'Manage subscriptions and authorization policies',
    );
  });

  it('should render subscriptions, authorization policies, and overview tabs', () => {
    render(<MaaSGovernancePage />);

    expect(screen.queryByTestId('overview-tab')).toBeInTheDocument();
    expect(screen.getByTestId('subscriptions-tab')).toBeInTheDocument();
    expect(screen.getByTestId('auth-policies-tab')).toBeInTheDocument();
  });

  it('should default to the overview tab when no tab param is provided', () => {
    render(<MaaSGovernancePage />);

    expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('mock-overview-tab')).toBeInTheDocument();
  });

  it('should activate the subscriptions tab when tab param is "subscriptions"', () => {
    mockTab = 'subscriptions';
    render(<MaaSGovernancePage />);

    expect(screen.getByTestId('subscriptions-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should activate the auth policies tab when tab param is "auth-policies"', () => {
    mockTab = 'auth-policies';
    render(<MaaSGovernancePage />);

    expect(screen.getByTestId('auth-policies-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should fall back to overview tab for an invalid tab param', () => {
    mockTab = 'invalid-tab';
    render(<MaaSGovernancePage />);

    expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should navigate when a tab is clicked', () => {
    render(<MaaSGovernancePage />);

    fireEvent.click(screen.getByTestId('subscriptions-tab'));
    expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/subscriptions');

    fireEvent.click(screen.getByTestId('auth-policies-tab'));
    expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/auth-policies');
  });

  describe('service templates tab', () => {
    it('should show the tab when the feature is on', () => {
      renderWithAreas({ maasServiceTemplates: true });

      expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByTestId('mock-service-templates-tab')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('service-templates-tab'));
      expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/service-templates');
    });

    it('should open the tab from its address when the feature is on', () => {
      mockTab = 'service-templates';
      renderWithAreas({ maasServiceTemplates: true });

      expect(screen.getByTestId('service-templates-tab')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('mock-service-templates-tab')).toBeInTheDocument();
    });

    it('should show the overview instead of the tab when the feature is off', () => {
      mockTab = 'service-templates';
      renderWithAreas({ maasServiceTemplates: false });

      expect(screen.queryByTestId('service-templates-tab')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mock-service-templates-tab')).not.toBeInTheDocument();
      expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
    });

    it('should keep the tabs when everything else is empty and the feature is on', () => {
      mockIsEmpty = true;
      mockTab = 'service-templates';
      renderWithAreas({ maasServiceTemplates: true });

      expect(screen.getByTestId('overview-tab')).toBeInTheDocument();
      expect(screen.getByTestId('mock-service-templates-tab')).toBeInTheDocument();
      expect(screen.queryByTestId('empty-overview-page')).not.toBeInTheDocument();
    });

    it('should show the page to configure governance when everything is empty and the feature is off', () => {
      mockIsEmpty = true;
      renderWithAreas({ maasServiceTemplates: false });

      expect(
        screen.getByRole('heading', { name: 'Configure MaaS governance' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('create-subscription-button')).toBeInTheDocument();
      expect(screen.getByTestId('create-auth-policy-button')).toBeInTheDocument();
      expect(screen.queryByTestId('overview-tab')).not.toBeInTheDocument();
    });

    it('should not show the tab in the MaaS Portal, which has the flag but no areas', () => {
      mockTab = 'service-templates';
      const store = new PluginStore({});
      store.setFeatureFlags({ maasServiceTemplates: true });
      renderWithAreas({}, store);

      expect(screen.queryByTestId('service-templates-tab')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mock-service-templates-tab')).not.toBeInTheDocument();
      expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
    });

    it('should render the page without a plugin store, like in the standalone app', () => {
      render(<MaaSGovernancePage />);

      expect(screen.getByTestId('mock-overview-tab')).toBeInTheDocument();
      expect(screen.queryByTestId('service-templates-tab')).not.toBeInTheDocument();
    });
  });
});
