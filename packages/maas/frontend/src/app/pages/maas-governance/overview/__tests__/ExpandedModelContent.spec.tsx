import * as React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import ExpandedModelContent from '~/app/pages/maas-governance/overview/ExpandedModelContent';
import { deleteAuthPolicy } from '~/app/api/auth-policies';
import { deleteSubscription } from '~/app/api/subscriptions';
import { MaaSEvents } from '~/app/types/event-tracking';
import { ModelOverviewPolicy, ModelOverviewSubscription } from '~/app/types/subscriptions';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  useAccessReview: (attributes: { verb: string }, shouldRunCheck = true) => {
    mockAccessReview(attributes, shouldRunCheck);
    return [shouldRunCheck && mockAllowedVerbs.has(attributes.verb), true];
  },
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({ refresh: mockRefresh }),
}));

jest.mock('~/app/hooks/useGovernanceAffectedModels', () => ({
  useGovernanceResourceAffectedModels: () => ({ affectedModels: [], overviewLoaded: true }),
}));

jest.mock('~/app/shared/Phase/PhaseLabel', () => ({
  __esModule: true,
  default: () => <span data-testid="mock-phase-label" />,
}));

jest.mock('@odh-dashboard/analytics/react', () => ({
  useTrackEvent: () => mockTrackEvent,
}));

jest.mock('~/app/api/subscriptions');
jest.mock('~/app/api/auth-policies');

const mockNavigate = jest.fn();
const mockRefresh = jest.fn();
const mockTrackEvent = jest.fn();
const mockAccessReview = jest.fn();
let mockAllowedVerbs: Set<string>;

const mockSubscription = (
  overrides?: Partial<ModelOverviewSubscription>,
): ModelOverviewSubscription => ({
  name: 'sub-granite',
  namespace: 'test-namespace',
  groups: ['team-a'],
  ...overrides,
});

const mockPolicy = (overrides?: Partial<ModelOverviewPolicy>): ModelOverviewPolicy => ({
  name: 'policy-granite',
  namespace: 'test-namespace',
  groups: ['team-a'],
  ...overrides,
});

const openActionsMenu = async (testId: string): Promise<void> => {
  fireEvent.click(within(screen.getByTestId(testId)).getByRole('button'));
  await screen.findByRole('menuitem', { name: 'View details' });
};

describe('ExpandedModelContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAllowedVerbs = new Set(['update', 'delete']);
  });

  it('should show View details, Edit, and Delete for subscriptions and policies when mutations are allowed', async () => {
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();

    await openActionsMenu('overview-policy-actions-policy-granite');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('should scope each access review to the resource name and namespace it gates', () => {
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    expect(mockAccessReview).toHaveBeenCalledWith(
      {
        group: 'maas.opendatahub.io',
        resource: 'maassubscriptions',
        name: 'sub-granite',
        namespace: 'test-namespace',
        verb: 'update',
      },
      true,
    );
    expect(mockAccessReview).toHaveBeenCalledWith(
      {
        group: 'maas.opendatahub.io',
        resource: 'maassubscriptions',
        name: 'sub-granite',
        namespace: 'test-namespace',
        verb: 'delete',
      },
      true,
    );
    expect(mockAccessReview).toHaveBeenCalledWith(
      {
        group: 'maas.opendatahub.io',
        resource: 'maasauthpolicies',
        name: 'policy-granite',
        namespace: 'test-namespace',
        verb: 'update',
      },
      true,
    );
    expect(mockAccessReview).toHaveBeenCalledWith(
      {
        group: 'maas.opendatahub.io',
        resource: 'maasauthpolicies',
        name: 'policy-granite',
        namespace: 'test-namespace',
        verb: 'delete',
      },
      true,
    );
  });

  it('should defer entry access reviews until the model row is expanded', () => {
    const view = render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
          isExpanded={false}
        />
      </MemoryRouter>,
    );

    expect(mockAccessReview).toHaveBeenCalledTimes(4);
    expect(mockAccessReview).not.toHaveBeenCalledWith(expect.anything(), true);

    view.rerender(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    expect(mockAccessReview).toHaveBeenCalledWith(expect.anything(), true);
    expect(mockAccessReview.mock.calls.filter(([, shouldRunCheck]) => shouldRunCheck)).toHaveLength(
      4,
    );
  });

  it('should hide Edit and Delete when the access review denies the mutations', async () => {
    mockAllowedVerbs = new Set();

    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('should disable Edit and Delete while a resource is being deleted', async () => {
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription({ deletionTimestamp: '2026-11-23T00:00:00Z' })]}
          policies={[mockPolicy({ deletionTimestamp: '2026-11-23T00:00:00Z' })]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
  });

  it('should navigate to the edit route with overview return state for both resource types', async () => {
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/maas/maas-governance/subscriptions/edit/sub-granite',
      expect.objectContaining({
        state: expect.objectContaining({ returnTo: '/maas/maas-governance/overview' }),
      }),
    );

    await openActionsMenu('overview-policy-actions-policy-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/maas/maas-governance/auth-policies/edit/policy-granite',
      expect.objectContaining({
        state: expect.objectContaining({ returnTo: '/maas/maas-governance/overview' }),
      }),
    );
  });

  it('should close the delete modal without refreshing when deletion is cancelled', async () => {
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    await waitFor(() =>
      expect(screen.queryByTestId('delete-subscription-modal')).not.toBeInTheDocument(),
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should keep a newer delete dialog open when an earlier cancelled delete finishes', async () => {
    let resolveSubscriptionDelete: () => void = () => undefined;
    jest.mocked(deleteSubscription).mockReturnValue((_opts, name) =>
      name === 'sub-a'
        ? new Promise<void>((resolve) => {
            resolveSubscriptionDelete = resolve;
          })
        : Promise.resolve(),
    );

    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription({ name: 'sub-a' }), mockSubscription({ name: 'sub-b' })]}
          policies={[]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    // Start deleting sub-a while its request stays pending, then cancel.
    await openActionsMenu('overview-subscription-actions-sub-a');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'sub-a' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByTestId('delete-subscription-modal')).not.toBeInTheDocument(),
    );

    // Reopen the delete dialog for the same subscription in the model row.
    await openActionsMenu('overview-subscription-actions-sub-a');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByTestId('delete-subscription-modal')).toBeInTheDocument();

    // The earlier request finishing must not dismiss the reopened dialog.
    await act(async () => {
      resolveSubscriptionDelete();
    });

    expect(screen.getByTestId('delete-subscription-modal')).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should keep a reopened policy delete dialog open when an earlier cancelled delete finishes', async () => {
    let resolvePolicyDelete: (value: { message: string }) => void = () => undefined;
    jest.mocked(deleteAuthPolicy).mockReturnValue((_opts, name) =>
      name === 'policy-a'
        ? new Promise((resolve) => {
            resolvePolicyDelete = resolve;
          })
        : Promise.resolve({ message: 'deleted' }),
    );

    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[]}
          policies={[mockPolicy({ name: 'policy-a' })]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-policy-actions-policy-a');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'policy-a' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByTestId('delete-auth-policy-modal')).not.toBeInTheDocument(),
    );

    // Reopen the delete dialog for the same policy in the model row.
    await openActionsMenu('overview-policy-actions-policy-a');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByTestId('delete-auth-policy-modal')).toBeInTheDocument();

    // The earlier request finishing must not dismiss the reopened dialog.
    await act(async () => {
      resolvePolicyDelete({ message: 'deleted' });
    });

    expect(screen.getByTestId('delete-auth-policy-modal')).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should refresh governance data after a subscription is deleted', async () => {
    jest.mocked(deleteSubscription).mockReturnValue(() => Promise.resolve());
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'sub-granite' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(screen.queryByTestId('delete-subscription-modal')).not.toBeInTheDocument(),
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should keep the delete modal open without refreshing or tracking when a subscription deletion fails', async () => {
    jest
      .mocked(deleteSubscription)
      .mockReturnValue(() => Promise.reject(new Error('delete failed')));

    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-subscription-actions-sub-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'sub-granite' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('delete failed')).toBeVisible();
    expect(screen.getByTestId('delete-subscription-modal')).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      MaaSEvents.MAAS_RESOURCE_DELETED,
      expect.anything(),
    );
  });

  it('should keep the delete modal open without refreshing or tracking when a policy deletion fails', async () => {
    jest.mocked(deleteAuthPolicy).mockReturnValue(() => Promise.reject(new Error('delete failed')));

    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-policy-actions-policy-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'policy-granite' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('delete failed')).toBeVisible();
    expect(screen.getByTestId('delete-auth-policy-modal')).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      MaaSEvents.MAAS_RESOURCE_DELETED,
      expect.anything(),
    );
  });

  it('should refresh governance data after a policy is deleted', async () => {
    jest.mocked(deleteAuthPolicy).mockReturnValue(() => Promise.resolve({ message: 'deleted' }));
    render(
      <MemoryRouter>
        <ExpandedModelContent
          subscriptions={[mockSubscription()]}
          policies={[mockPolicy()]}
          returnTo="/maas-governance/overview"
        />
      </MemoryRouter>,
    );

    await openActionsMenu('overview-policy-actions-policy-granite');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.change(await screen.findByTestId('delete-modal-input'), {
      target: { value: 'policy-granite' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(screen.queryByTestId('delete-auth-policy-modal')).not.toBeInTheDocument(),
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});
