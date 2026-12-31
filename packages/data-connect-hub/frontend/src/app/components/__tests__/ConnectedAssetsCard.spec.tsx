import React from 'react';
import { render, screen, within } from '@testing-library/react';
import ConnectedAssetsCard from '~/app/components/ConnectedAssetsCard';

jest.mock('~/app/utilities/const', () => ({ DEPLOYMENT_MODE: 'standalone' }));

describe('ConnectedAssetsCard', () => {
  it('should show asset labels without host navigation links in standalone mode', () => {
    render(
      <ConnectedAssetsCard
        project="test-project"
        loaded
        assets={[
          {
            uuid: '0b703375-87ac-4cba-8db9-74ceb474c16c',
            name: 'customers',
            display_name: 'Customers',
            description: null,
            owner: 'data-team',
            asset_type: 'table',
            format: 'csv',
            collection: 'default',
          },
        ]}
      />,
    );

    const card = within(screen.getByTestId('connection-connected-assets-card'));
    expect(card.getByText('Customers')).toBeTruthy();
    expect(card.getByTestId('connection-connected-assets-count').textContent).toBe('1');
    expect(card.queryByRole('link')).toBeNull();
  });
});
