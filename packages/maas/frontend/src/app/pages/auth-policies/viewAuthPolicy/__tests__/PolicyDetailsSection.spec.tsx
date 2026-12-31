import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { MaaSAuthPolicy, MaaSModelRefSummary } from '~/app/types/subscriptions';
import PolicyDetailsSection from '~/app/pages/auth-policies/viewAuthPolicy/PolicyDetailsSection';

jest.mock('@odh-dashboard/analytics/react', () => ({
  useTrackEvent: jest.fn().mockReturnValue(jest.fn()),
}));

const mockPolicy = (overrides?: Partial<MaaSAuthPolicy>): MaaSAuthPolicy => ({
  name: 'premium-team-policy',
  displayName: 'Premium Team Policy',
  description: 'Grants access to premium models',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  creationTimestamp: '2025-03-01T10:00:00Z',
  modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'maas-models' }],
  subjects: { groups: [{ name: 'premium-users' }] },
  ...overrides,
});

const mockModelRefs: MaaSModelRefSummary[] = [
  {
    name: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    displayName: 'Granite 3 8B Instruct',
    modelRef: { kind: 'LLMInferenceService', name: 'granite-3-8b-instruct' },
    phase: 'Ready',
  },
];

describe('PolicyDetailsSection', () => {
  it('should render updated heading for authorization policy details', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    expect(
      screen.getByRole('heading', { name: 'Authorization policy details' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
  });

  it('should render all detail terms with updated Created label', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Resource name')).toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.getByText('Status')).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.queryByText('Date created')).not.toBeInTheDocument();
  });

  it('should render display name and resource name correctly', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    expect(screen.getByText('Premium Team Policy')).toBeInTheDocument();
    expect(screen.getByText('premium-team-policy')).toBeInTheDocument();
  });

  it('should fall back to policy name when displayName is missing', () => {
    render(
      <PolicyDetailsSection
        policy={mockPolicy({ displayName: undefined })}
        modelRefs={mockModelRefs}
      />,
    );

    expect(screen.getAllByText('premium-team-policy').length).toBeGreaterThanOrEqual(2);
  });

  it('should render description or placeholder', () => {
    const { rerender } = render(
      <PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />,
    );
    expect(screen.getByText('Grants access to premium models')).toBeInTheDocument();

    rerender(
      <PolicyDetailsSection
        policy={mockPolicy({ description: undefined })}
        modelRefs={mockModelRefs}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('should render Created timestamp when valid', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    // PatternFly Timestamp renders a <time> with formatted date
    expect(screen.getByText(/2025/)).toBeInTheDocument();
  });

  it('should render placeholder for invalid Created timestamp', () => {
    render(
      <PolicyDetailsSection
        policy={mockPolicy({ creationTimestamp: 'invalid-date' })}
        modelRefs={mockModelRefs}
      />,
    );

    // Two placeholders: one for description if present, but ensure Created column has —
    // The policy description is still present, so count placeholders
    const placeholders = screen.getAllByText('—');
    expect(placeholders.length).toBeGreaterThanOrEqual(1);
  });

  it('should use responsive compact horizontal layout with two columns', () => {
    const { container } = render(
      <PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />,
    );

    expect(screen.getByTestId('policy-details-grid')).toBeInTheDocument();
    expect(screen.getByTestId('policy-details-left-column')).toBeInTheDocument();
    expect(screen.getByTestId('policy-details-right-column')).toBeInTheDocument();
    const leftList = screen.getByTestId('policy-details-left-list');
    const rightList = screen.getByTestId('policy-details-right-list');
    expect(leftList).toHaveClass('pf-m-compact');
    expect(leftList).toHaveClass('pf-m-horizontal');
    expect(rightList).toHaveClass('pf-m-compact');
    expect(rightList).toHaveClass('pf-m-horizontal');
    expect(screen.getByTestId('policy-details-left-column').textContent).toContain('Name');
    expect(screen.getByTestId('policy-details-left-column').textContent).toContain('Resource name');
    expect(screen.getByTestId('policy-details-left-column').textContent).toContain('Description');
    expect(screen.getByTestId('policy-details-right-column').textContent).toContain('Status');
    expect(screen.getByTestId('policy-details-right-column').textContent).toContain('Created');
    expect(container.querySelector('[data-testid="policy-details-grid"]')).toHaveClass(
      'pf-v6-l-grid',
    );
    expect(screen.getByTestId('policy-details-left-column')).toHaveClass('pf-v6-l-grid__item');
    expect(screen.getByTestId('policy-details-right-column')).toHaveClass('pf-v6-l-grid__item');
  });

  it('should expose policy phase for status popover tracking', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    expect(screen.getByTestId('policy-phase')).toBeInTheDocument();
    expect(screen.getByTestId('policy-phase')).toHaveTextContent('Ready');
  });
});
