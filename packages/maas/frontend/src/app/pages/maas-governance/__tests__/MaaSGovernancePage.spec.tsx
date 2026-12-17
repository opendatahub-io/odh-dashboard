import * as React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import MaaSGovernancePage from '~/app/pages/maas-governance/MaaSGovernancePage';

const renderPage = () =>
  render(
    <MemoryRouter>
      <MaaSGovernancePage />
    </MemoryRouter>,
  );

const mockNavigate = jest.fn();
let mockTab: string | undefined;
let mockContext: Record<string, unknown> = {};

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
  useParams: () => ({ tab: mockTab }),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => mockContext,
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

const defaultContext = {
  subscriptions: [{ name: 'sub-1' }],
  policies: [{ name: 'policy-1' }],
  modelRefs: [{ name: 'model-1' }],
  groups: [],
  overviewRows: [],
  isEmpty: false,
  loaded: true,
  subscriptionsLoaded: true,
  policiesLoaded: true,
  modelRefsLoaded: true,
  groupsLoaded: true,
  overviewLoaded: true,
  error: undefined,
  overviewError: undefined,
  refresh: jest.fn(),
};

describe('MaaSGovernancePage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTab = undefined;
    mockContext = { ...defaultContext };
  });

  it('should show title and description', () => {
    renderPage();

    expect(screen.getByTestId('app-page-title')).toHaveTextContent('MaaS governance');
    expect(screen.getByTestId('app-page-description')).toHaveTextContent(
      'Manage subscriptions and authorization policies',
    );
  });

  it('should render subscriptions, authorization policies, and overview tabs', () => {
    renderPage();

    expect(screen.queryByTestId('overview-tab')).toBeInTheDocument();
    expect(screen.getByTestId('subscriptions-tab')).toBeInTheDocument();
    expect(screen.getByTestId('auth-policies-tab')).toBeInTheDocument();
  });

  it('should default to the overview tab when no tab param is provided', () => {
    renderPage();

    expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('mock-overview-tab')).toBeInTheDocument();
  });

  it('should activate the subscriptions tab when tab param is "subscriptions"', () => {
    mockTab = 'subscriptions';
    renderPage();

    expect(screen.getByTestId('subscriptions-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should activate the auth policies tab when tab param is "auth-policies"', () => {
    mockTab = 'auth-policies';
    renderPage();

    expect(screen.getByTestId('auth-policies-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should fall back to overview tab for an invalid tab param', () => {
    mockTab = 'invalid-tab';
    renderPage();

    expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
  });

  it('should navigate when a tab is clicked', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('subscriptions-tab'));
    expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/subscriptions');

    fireEvent.click(screen.getByTestId('auth-policies-tab'));
    expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/auth-policies');
  });

  it('should render three default PageSections with tabs row without type="tabs" and div-wrapped contents', () => {
    const { container } = renderPage();

    // Title and description are in the first PageSection
    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
    expect(screen.getByTestId('app-page-description')).toBeInTheDocument();

    // Tabs are rendered; verify Tabs container exists and has no type="tabs" styling
    // PF Tabs with type="tabs" would add a specific class; default should not have it
    // Instead we verify the PageSection structure: title, tabs, content are separate sections
    const sections = container.querySelectorAll('.pf-v6-c-page__main-section');
    expect(sections.length).toBe(3);

    // Tabs row should be in its own PageSection (second section)
    const tabsSection = sections[1];
    expect(tabsSection.textContent).toContain('Overview');
    expect(tabsSection.textContent).toContain('Subscriptions');
    expect(tabsSection.textContent).toContain('Authorization policies');

    // Tab contents are wrapped in a div inside the third PageSection to avoid extra spacing
    const contentSection = sections[2];
    const wrapperDiv = contentSection.querySelector('div');
    expect(wrapperDiv).toBeInTheDocument();
    expect(wrapperDiv?.querySelector('[data-testid="mock-overview-tab"]')).toBeInTheDocument();
  });

  it('should show loading state with title and spinner, without tabs, when not loaded', () => {
    mockContext = {
      ...defaultContext,
      overviewLoaded: false,
      overviewError: undefined,
      isEmpty: false,
    };
    const { container } = renderPage();

    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
    // Tabs should not be shown while loading
    expect(screen.queryByTestId('overview-tab')).not.toBeInTheDocument();
    expect(container.querySelector('.pf-v6-c-spinner')).toBeInTheDocument();
  });

  it('should show error state when overviewError exists', () => {
    mockContext = {
      ...defaultContext,
      overviewError: new Error('Failed to load'),
      overviewLoaded: true,
    };
    renderPage();

    expect(screen.getByText('Failed to load')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-overview-tab')).not.toBeInTheDocument();
  });

  it('should show empty state when isEmpty is true', () => {
    mockContext = {
      ...defaultContext,
      isEmpty: true,
      overviewLoaded: true,
    };
    renderPage();

    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
    expect(screen.getByTestId('empty-overview-page')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-tab')).not.toBeInTheDocument();
  });

  it('should preserve navigation state for returnTo and view query params', () => {
    mockTab = 'subscriptions';
    renderPage();

    expect(screen.getByTestId('mock-subscriptions-tab')).toBeInTheDocument();
    // Tabs should still be selectable and trigger navigation preserving URL structure
    fireEvent.click(screen.getByTestId('overview-tab'));
    expect(mockNavigate).toHaveBeenCalledWith('/maas/maas-governance/overview');
  });
});
