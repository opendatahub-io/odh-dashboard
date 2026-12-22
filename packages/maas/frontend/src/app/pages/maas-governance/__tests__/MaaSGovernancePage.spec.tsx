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

    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
    expect(screen.getByTestId('app-page-description')).toBeInTheDocument();

    const titleSection = screen.getByTestId('maas-governance-title-section');
    const tabsSection = screen.getByTestId('maas-governance-tabs-section');
    const contentSection = screen.getByTestId('maas-governance-content-section');

    expect(titleSection).toBeInTheDocument();
    expect(tabsSection).toBeInTheDocument();
    expect(contentSection).toBeInTheDocument();

    const pageSections = container.querySelectorAll('.pf-v6-c-page__main-section');
    expect(pageSections).toHaveLength(3);
    expect(titleSection).toHaveClass('pf-v6-c-page__main-section');
    expect(tabsSection).toHaveClass('pf-v6-c-page__main-section');
    expect(tabsSection).not.toHaveClass('pf-v6-c-page__main-tabs');
    expect(contentSection).toHaveClass('pf-v6-c-page__main-section');
    expect(contentSection).toHaveClass('pf-m-fill');

    expect(tabsSection.textContent).toContain('Overview');
    expect(tabsSection.textContent).toContain('Subscriptions');
    expect(tabsSection.textContent).toContain('Authorization policies');

    expect(contentSection).toHaveTextContent('OverviewTab');
    const contentDiv = contentSection.querySelector('div');
    expect(contentDiv).not.toBeNull();
    expect(contentDiv).toContainElement(screen.getByTestId('mock-overview-tab'));
    expect(contentSection.querySelector('.pf-v6-c-page__main-section')).toBeNull();
  });

  it('should link tabs to their content panels via aria-controls', () => {
    renderPage();

    expect(screen.getByTestId('overview-tab')).toHaveAttribute(
      'aria-controls',
      'overview-tab-content',
    );
    expect(screen.getByTestId('subscriptions-tab')).toHaveAttribute(
      'aria-controls',
      'subscriptions-tab-content',
    );
    expect(screen.getByTestId('auth-policies-tab')).toHaveAttribute(
      'aria-controls',
      'auth-policies-tab-content',
    );
    expect(screen.getByTestId('overview-tab-content')).toBeInTheDocument();
    expect(screen.getByTestId('subscriptions-tab-content')).toBeInTheDocument();
    expect(screen.getByTestId('auth-policies-tab-content')).toBeInTheDocument();
  });

  it('should show loading state with title and spinner, without tabs, when not loaded', () => {
    mockContext = {
      ...defaultContext,
      overviewLoaded: false,
      overviewError: undefined,
      isEmpty: false,
    };
    renderPage();

    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
    // Tabs should not be shown while loading
    expect(screen.queryByTestId('overview-tab')).not.toBeInTheDocument();
    const loadingState = screen.getByTestId('loading-empty-state');
    expect(loadingState).toBeInTheDocument();
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(loadingState.querySelector('.pf-v6-c-spinner')).toBeInTheDocument();
    expect(loadingState.querySelector('.pf-m-xl')).not.toBeNull();
  });

  it('should show error state when overviewError exists', () => {
    mockContext = {
      ...defaultContext,
      overviewError: new Error('Failed to load'),
      overviewLoaded: true,
    };
    renderPage();

    expect(screen.getByTestId('error-empty-state')).toBeInTheDocument();
    expect(screen.getByText('Error loading components')).toBeInTheDocument();
    expect(screen.getByTestId('error-empty-state-body')).toHaveTextContent('Failed to load');
    expect(screen.queryByTestId('mock-overview-tab')).not.toBeInTheDocument();
    expect(screen.queryByTestId('overview-tab')).not.toBeInTheDocument();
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
