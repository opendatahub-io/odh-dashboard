import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { updateAuthPolicy } from '~/app/api/auth-policies';
import PolicyForm from '~/app/pages/auth-policies/policyForm/PolicyForm';

jest.mock('~/app/api/auth-policies', () => ({
  createAuthPolicy: jest.fn(),
  updateAuthPolicy: jest.fn(),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({ refresh: jest.fn() }),
}));

// Host-only presentation depends on the dashboard's module aliases.
jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

const mockUpdateAuthPolicy = jest.mocked(updateAuthPolicy);

describe('PolicyForm', () => {
  it('should keep all models on save when only their names and namespaces are known', async () => {
    const save = jest.fn().mockResolvedValue({});
    mockUpdateAuthPolicy.mockReturnValue(save);
    const modelRefs = [
      { name: 'model-a', namespace: 'models' },
      { name: 'model-b', namespace: 'other-models' },
    ];

    render(
      <NoopAnalyticsTrackingProvider>
        <MemoryRouter>
          <PolicyForm
            groups={['test-group']}
            modelRefs={modelRefs.map((ref) => ({ ...ref, modelRef: { kind: '', name: '' } }))}
            subscriptions={[]}
            policies={[]}
            initialPolicy={{
              name: 'test-policy',
              namespace: 'maas-system',
              modelRefs,
              subjects: { groups: [{ name: 'test-group' }] },
            }}
          />
        </MemoryRouter>
      </NoopAnalyticsTrackingProvider>,
    );
    expect(screen.getByText('model-a')).toBeInTheDocument();
    expect(screen.getByText('model-b')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('policy-submit-button'));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(mockUpdateAuthPolicy).toHaveBeenCalledWith('test-policy');
    expect(save).toHaveBeenCalledWith({}, expect.objectContaining({ modelRefs }));
  });
});
