import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { updateSubscription } from '~/app/api/subscriptions';
import CreateSubscriptionForm from '~/app/pages/subscriptions/createSubscription/CreateSubscriptionForm';
import type { SubscriptionInfoResponse } from '~/app/types/subscriptions';

jest.mock('~/app/api/subscriptions', () => ({
  createSubscription: jest.fn(),
  updateSubscription: jest.fn(),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({ refresh: jest.fn() }),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: true }),
}));

// Host-only presentation depends on the dashboard's module aliases.
jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

const mockUpdateSubscription = jest.mocked(updateSubscription);

describe('CreateSubscriptionForm', () => {
  it('should keep all models on save when only their names and namespaces are known', async () => {
    const save = jest.fn().mockResolvedValue({});
    mockUpdateSubscription.mockReturnValue(save);
    const modelRefs = [
      {
        name: 'model-a',
        namespace: 'models',
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
      { name: 'model-b', namespace: 'other-models', tokenRateLimits: [], unlimited: true },
    ];
    const subscriptionInfo: SubscriptionInfoResponse = {
      subscription: {
        name: 'test-sub',
        namespace: 'maas-system',
        phase: 'Active',
        owner: { groups: [{ name: 'test-group' }] },
        modelRefs,
      },
      modelRefs: modelRefs.map(({ name, namespace }) => ({
        name,
        namespace,
        modelRef: { kind: '', name: '' },
      })),
      authPolicies: [],
    };

    render(
      <NoopAnalyticsTrackingProvider>
        <MemoryRouter>
          <CreateSubscriptionForm
            groups={['test-group']}
            modelRefs={[]}
            subscriptions={[]}
            policies={[]}
            subscriptionInfo={subscriptionInfo}
          />
        </MemoryRouter>
      </NoopAnalyticsTrackingProvider>,
    );
    expect(screen.getByText('model-a')).toBeInTheDocument();
    expect(screen.getByText('model-b')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('update-subscription-button'));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(
      {},
      'test-sub',
      expect.objectContaining({
        modelRefs: [
          {
            name: 'model-a',
            namespace: 'models',
            tokenRateLimits: [{ limit: 1000, window: '1h' }],
          },
          { name: 'model-b', namespace: 'other-models', unlimited: true },
        ],
      }),
    );
  });
});
