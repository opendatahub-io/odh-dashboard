/* eslint-disable camelcase */
import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { UserSubscription } from '~/app/types/subscriptions';
import MySubscriptionDetails from '~/app/pages/keys-and-subs/mySubscriptions/MySubscriptionDetails';

const mockSubscription = (overrides?: Partial<UserSubscription>): UserSubscription => ({
  subscription_id_header: 'premium-team-sub',
  subscription_description: 'Premium access for enterprise teams',
  display_name: 'Premium Team',
  model_refs: [],
  ...overrides,
});

describe('MySubscriptionDetails', () => {
  it('should render heading and required fields in the left column', () => {
    render(<MySubscriptionDetails subscription={mockSubscription()} />);

    expect(screen.getByRole('heading', { name: 'Subscription details' })).toBeInTheDocument();
    expect(screen.getByTestId('my-subscription-details-section')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('ID')).toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
  });

  it('should show display name when present and trim whitespace', () => {
    render(
      <MySubscriptionDetails
        subscription={mockSubscription({ display_name: '  Premium Team  ' })}
      />,
    );

    expect(screen.getByText('Premium Team')).toBeInTheDocument();
  });

  it('should fall back to subscription ID when display name is missing or blank', () => {
    const { rerender, container } = render(
      <MySubscriptionDetails subscription={mockSubscription({ display_name: undefined })} />,
    );
    expect(screen.getAllByText('premium-team-sub').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('code')).toHaveTextContent('premium-team-sub');

    rerender(<MySubscriptionDetails subscription={mockSubscription({ display_name: '   ' })} />);
    expect(screen.getAllByText('premium-team-sub').length).toBeGreaterThanOrEqual(2);
  });

  it('should render ID as code element in the header details', () => {
    const { container } = render(<MySubscriptionDetails subscription={mockSubscription()} />);

    const idTerm = screen.getByText('ID').closest('div');
    expect(idTerm).toBeInTheDocument();
    expect(container.querySelector('code')).toHaveTextContent('premium-team-sub');
  });

  it('should render description when provided', () => {
    render(
      <MySubscriptionDetails
        subscription={mockSubscription({ subscription_description: 'Custom description' })}
      />,
    );

    expect(screen.getByText('Custom description')).toBeInTheDocument();
  });

  it('should render placeholder when description is missing', () => {
    render(
      <MySubscriptionDetails subscription={mockSubscription({ subscription_description: '' })} />,
    );

    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('should occupy the left column via compact horizontal grid layout', () => {
    const { container } = render(<MySubscriptionDetails subscription={mockSubscription()} />);

    // Grid with hasGutter should exist and contain a single GridItem spanning 6 columns on md+
    const grid = container.querySelector('.pf-v6-l-grid');
    expect(grid).toBeInTheDocument();
    const gridItem = container.querySelector('.pf-v6-l-grid__item');
    expect(gridItem).toBeInTheDocument();
    // DescriptionList should be compact and horizontal
    const descList = container.querySelector(
      '.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal',
    );
    expect(descList).toBeInTheDocument();
  });
});
