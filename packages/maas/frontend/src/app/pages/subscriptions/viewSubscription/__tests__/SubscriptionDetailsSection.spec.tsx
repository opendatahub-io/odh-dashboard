import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { IsAreaAvailableStatus } from '@odh-dashboard/plugin-core/areas';
import type { MaaSSubscription, MaaSModelRefSummary } from '~/app/types/subscriptions';
import SubscriptionDetailsSection from '~/app/pages/subscriptions/viewSubscription/SubscriptionDetailsSection';

jest.mock('@odh-dashboard/analytics/react', () => ({
  useTrackEvent: jest.fn().mockReturnValue(jest.fn()),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('../InferencePriorityStatusModal', () => () => null);

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

const mockAreaStatus = (status: boolean): IsAreaAvailableStatus => ({
  status,
  devFlags: null,
  featureFlags: null,
  reliantAreas: null,
  requiredCapabilities: null,
  requiredComponents: null,
});

const mockSubscription = (overrides?: Partial<MaaSSubscription>): MaaSSubscription => ({
  name: 'premium-team-sub',
  displayName: 'Premium Team Subscription',
  description: 'Access to premium AI models',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  inferencePriority: 10,
  owner: { groups: [{ name: 'premium-users' }] },
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      tokenRateLimits: [{ limit: 100000, window: '24h' }],
    },
  ],
  creationTimestamp: '2025-03-01T10:00:00Z',
  ...overrides,
});

const mockInternalModelRefs: MaaSModelRefSummary[] = [
  {
    name: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    displayName: 'Granite 3 8B Instruct',
    modelRef: { kind: 'LLMInferenceService', name: 'granite-3-8b-instruct' },
  },
];

const mockExternalModelRefs: MaaSModelRefSummary[] = [
  {
    name: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    displayName: 'Granite 3 8B Instruct',
    modelRef: { kind: 'InferenceService', name: 'granite-3-8b-instruct' },
  },
];

describe('SubscriptionDetailsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(true));
  });

  it('should render updated heading for subscription details', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Subscription details' })).toBeInTheDocument();
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
  });

  it('should render all detail terms with Created label', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Resource name')).toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.queryByText('Date created')).not.toBeInTheDocument();
  });

  it('should render display name and fallback to name when blank', () => {
    const { rerender } = render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );
    expect(screen.getByText('Premium Team Subscription')).toBeInTheDocument();

    rerender(
      <SubscriptionDetailsSection
        subscription={mockSubscription({ displayName: '   ', name: 'fallback-sub' })}
        modelRefs={mockInternalModelRefs}
      />,
    );
    expect(screen.getAllByText('fallback-sub').length).toBeGreaterThanOrEqual(2);
  });

  it('should render description or placeholder', () => {
    const { rerender } = render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );
    expect(screen.getByText('Access to premium AI models')).toBeInTheDocument();

    rerender(
      <SubscriptionDetailsSection
        subscription={mockSubscription({ description: undefined })}
        modelRefs={mockInternalModelRefs}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('should render Created timestamp when present', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(screen.getByText(/2025/)).toBeInTheDocument();
  });

  it('should render placeholder for missing Created timestamp', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription({ creationTimestamp: undefined })}
        modelRefs={mockInternalModelRefs}
      />,
    );

    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThanOrEqual(1);
  });

  it('should not render Status when showStatus is false', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
        showStatus={false}
      />,
    );

    expect(screen.queryByText('Status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('subscription-phase')).not.toBeInTheDocument();
  });

  it('should render Status when showStatus is true', () => {
    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
        showStatus
      />,
    );

    expect(screen.getByText('Status')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-phase')).toBeInTheDocument();
  });

  it('should show inference priority when feature flag enabled and internal model present', () => {
    mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(true));

    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(screen.getByText('Inference priority')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(
      screen.getByTestId('subscription-inference-priority-view-more-details'),
    ).toBeInTheDocument();
  });

  it('should not show inference priority when flag is disabled', () => {
    mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(false));

    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(screen.queryByText('Inference priority')).not.toBeInTheDocument();
  });

  it('should not show inference priority without internal model', () => {
    mockUseIsAreaAvailable.mockReturnValue(mockAreaStatus(true));

    render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockExternalModelRefs}
      />,
    );

    expect(screen.queryByText('Inference priority')).not.toBeInTheDocument();
  });

  it('should use responsive compact horizontal grid layout', () => {
    const { container } = render(
      <SubscriptionDetailsSection
        subscription={mockSubscription()}
        modelRefs={mockInternalModelRefs}
      />,
    );

    expect(
      container.querySelector('[data-testid="subscription-details-grid"]'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('subscription-details-left-column')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-details-right-column')).toBeInTheDocument();
    const leftList = screen.getByTestId('subscription-details-left-list');
    const rightList = screen.getByTestId('subscription-details-right-list');
    expect(leftList).toHaveClass('pf-m-compact');
    expect(leftList).toHaveClass('pf-m-horizontal');
    expect(rightList).toHaveClass('pf-m-compact');
    expect(rightList).toHaveClass('pf-m-horizontal');
    expect(screen.getByTestId('subscription-details-left-column').textContent).toContain('Name');
    expect(screen.getByTestId('subscription-details-left-column').textContent).toContain(
      'Resource name',
    );
    expect(screen.getByTestId('subscription-details-left-column').textContent).toContain(
      'Description',
    );
    expect(screen.getByTestId('subscription-details-right-column').textContent).toContain(
      'Created',
    );
    expect(container.querySelector('[data-testid="subscription-details-grid"]')).toHaveClass(
      'pf-v6-l-grid',
    );
    expect(screen.getByTestId('subscription-details-left-column')).toHaveClass(
      'pf-v6-l-grid__item',
    );
    expect(screen.getByTestId('subscription-details-right-column')).toHaveClass(
      'pf-v6-l-grid__item',
    );
  });
});
