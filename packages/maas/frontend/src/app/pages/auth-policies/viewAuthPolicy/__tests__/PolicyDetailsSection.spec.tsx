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

    const grid = container.querySelector('.pf-v6-l-grid');
    expect(grid).toBeInTheDocument();
    const gridItems = container.querySelectorAll('.pf-v6-l-grid__item');
    expect(gridItems.length).toBe(2);
    // Both columns should have compact horizontal DescriptionLists
    const descLists = container.querySelectorAll(
      '.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal',
    );
    expect(descLists.length).toBe(2);
    // Left column holds Name, Resource name, Description
    const leftColumn = gridItems[0];
    expect(leftColumn.textContent).toContain('Name');
    expect(leftColumn.textContent).toContain('Resource name');
    expect(leftColumn.textContent).toContain('Description');
    // Right column holds Status, Created
    const rightColumn = gridItems[1];
    expect(rightColumn.textContent).toContain('Status');
    expect(rightColumn.textContent).toContain('Created');
  });

  it('should expose policy phase for status popover tracking', () => {
    render(<PolicyDetailsSection policy={mockPolicy()} modelRefs={mockModelRefs} />);

    expect(screen.getByTestId('policy-phase')).toBeInTheDocument();
    expect(screen.getByTestId('policy-phase')).toHaveTextContent('Ready');
  });
});
