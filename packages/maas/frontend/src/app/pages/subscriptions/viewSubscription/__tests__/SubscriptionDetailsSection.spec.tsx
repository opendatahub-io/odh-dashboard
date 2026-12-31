import * as React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import SubscriptionDetailsSection from '~/app/pages/subscriptions/viewSubscription/SubscriptionDetailsSection';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: true }),
}));

// Host-only presentation depends on the dashboard's module aliases.
jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

describe('SubscriptionDetailsSection', () => {
  it('should show the inference priority and list the model when its kind is unknown', () => {
    render(
      <NoopAnalyticsTrackingProvider>
        <SubscriptionDetailsSection
          subscription={{
            name: 'test-sub',
            namespace: 'maas-system',
            phase: 'Active',
            inferencePriority: 7,
            owner: { groups: [{ name: 'test-group' }] },
            modelRefs: [
              { name: 'unknown-model', namespace: 'models', tokenRateLimits: [] },
              { name: 'external-model', namespace: 'models', tokenRateLimits: [] },
            ],
          }}
          modelRefs={[
            { name: 'unknown-model', namespace: 'models', modelRef: { kind: '', name: '' } },
            {
              name: 'external-model',
              namespace: 'models',
              modelRef: { kind: 'ExternalModel', name: 'external-model' },
            },
          ]}
        />
      </NoopAnalyticsTrackingProvider>,
    );

    expect(screen.getByText('Inference priority')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('subscription-inference-priority-view-more-details'));

    const dialog = within(screen.getByTestId('inference-priority-status-modal'));
    expect(dialog.getByText('unknown-model')).toBeInTheDocument();
    expect(dialog.queryByText('external-model')).not.toBeInTheDocument();
  });
});
