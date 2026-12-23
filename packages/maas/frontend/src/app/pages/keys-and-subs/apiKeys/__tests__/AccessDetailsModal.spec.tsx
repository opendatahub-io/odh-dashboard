/* eslint-disable camelcase */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MaaSModel } from '~/app/types/maas-model';
import type { APIKey } from '~/app/types/api-key';
import type { UserSubscription } from '~/app/types/subscriptions';
import AccessDetailsModal from '~/app/pages/keys-and-subs/apiKeys/AccessDetailsModal';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';
import { ApiKeyAccessModalInitiatedFrom } from '~/app/types/event-tracking';

jest.mock('~/app/api/maas-models', () => ({
  getMaaSModelsList: () => mockGetMaaSModelsList,
}));

let mockGetMaaSModelsList: (opts?: unknown) => Promise<MaaSModel[]>;

let mockSubscriptionsLoaded = true;

jest.mock('~/app/context/KeysAndSubsContext', () => ({
  useKeysAndSubsContext: () => ({
    subscriptions: mockSubscriptions,
    subscriptionsLoaded: mockSubscriptionsLoaded,
    gatewayUrl: 'https://example.invalid',
  }),
}));

jest.mock('~/app/api/subscriptions', () => ({
  getUserSubscription: () => (id: string) => (opts: unknown) => {
    mockSubscriptionRequest(opts);
    return Promise.resolve(mockGetUserSubscription(id));
  },
}));

const mockSubscriptionRequest = jest.fn();

const mockGetUserSubscription = jest.fn((id: string) => {
  if (id === 'external-subscription') {
    return externalSubscription;
  }
  return Promise.reject(new Error('Subscription not found'));
});

const mockMaaSModels: MaaSModel[] = [
  {
    id: 'publishers/test/models/model-a',
    object: 'model',
    created: 1,
    owned_by: 'ns-a/ref-a',
    ready: true,
    url: 'https://gateway.example.com',
    modelDetails: { displayName: 'Model A', modelCapabilities: ['text-generation'] },
  },
  {
    id: 'publishers/test/models/model-b',
    object: 'model',
    created: 2,
    owned_by: 'ns-a/ref-b',
    ready: true,
    url: 'https://gateway.example.com',
    modelDetails: { displayName: 'Model B', modelCapabilities: ['text-embedding'] },
  },
  {
    id: 'publishers/team-a/models/shared-model',
    object: 'model',
    created: 3,
    owned_by: 'team-a/shared-model',
    ready: true,
    url: 'https://gateway.example.com',
    modelDetails: { displayName: 'Shared Model A', modelCapabilities: ['text-generation'] },
  },
  {
    id: 'publishers/team-b/models/shared-model',
    object: 'model',
    created: 4,
    owned_by: 'team-b/shared-model',
    ready: true,
    url: 'https://gateway.example.com',
    modelDetails: { displayName: 'Shared Model B', modelCapabilities: ['text-generation'] },
  },
];

const mockSubscriptions: UserSubscription[] = [
  {
    subscription_id_header: 'test-subscription',
    subscription_description: 'Test subscription',
    display_name: 'Test Subscription',
    inference_priority: 1,
    model_refs: [
      {
        name: 'ref-a',
        model_name: 'publishers/test/models/model-a',
        display_name: 'Model A',
        namespace: 'ns-a',
      },
      {
        name: 'ref-b',
        model_name: 'publishers/test/models/model-b',
        display_name: 'Model B',
        namespace: 'ns-a',
      },
      {
        name: 'shared-model',
        display_name: 'Shared Model A',
        namespace: 'team-a',
      },
      {
        name: 'shared-model',
        display_name: 'Shared Model B',
        namespace: 'team-b',
      },
    ],
  },
];

const externalSubscription: UserSubscription = {
  subscription_id_header: 'external-subscription',
  subscription_description: 'Loaded individually',
  display_name: 'External Subscription',
  inference_priority: 1,
  model_refs: [
    {
      name: 'ref-a',
      model_name: 'publishers/test/models/model-a',
      display_name: 'Model A',
      namespace: 'ns-a',
    },
  ],
};

const mockApiKey: APIKey = {
  id: 'key-id',
  name: 'my-key',
  description: 'A test key',
  creationDate: '2026-10-01T00:00:00Z',
  expirationDate: new Date(2027, 0, 15, 12).toISOString(),
  status: 'active',
  subscription: 'test-subscription',
};

const renderModal = (
  apiKey: APIKey = mockApiKey,
  onClose = jest.fn(),
  subscription?: UserSubscription,
  wrapper?: typeof T2TenantProvider,
) => {
  render(
    <TrackingProvider>
      <AccessDetailsModal
        apiKey={apiKey}
        onClose={onClose}
        subscription={subscription}
        initiatedFrom={ApiKeyAccessModalInitiatedFrom.ACCESS_COLUMN}
      />
    </TrackingProvider>,
    { wrapper },
  );
  return onClose;
};

beforeEach(() => {
  mockGetMaaSModelsList = () => Promise.resolve(mockMaaSModels);
});

describe('AccessDetailsModal', () => {
  it('renders the API key details and subscription', async () => {
    renderModal();
    expect(await screen.findByTestId('access-details-api-key-name')).toHaveTextContent('my-key');
    expect(screen.getByTestId('access-details-api-key-description')).toHaveTextContent(
      'A test key',
    );
    expect(screen.getByTestId('access-details-subscription')).toHaveTextContent(
      'Test Subscription',
    );
    expect(screen.getByTestId('access-details-expiration')).toHaveTextContent('Jan 15, 2027');
  });

  it('renders access details with a placeholder API key in the usage example', async () => {
    renderModal();
    expect(await screen.findByText('Model A')).toBeVisible();
    expect(screen.getByText('Base URL')).toBeVisible();
    expect(screen.getByLabelText('Subscription ID')).toHaveValue('test-subscription');
    expect(screen.getByText('Model ID')).toBeVisible();
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'export API_KEY="your_api_key_here"',
    );
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'https://gateway.example.com/v1/chat/completions',
    );
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'publishers/test/models/model-a',
    );
  });

  it('updates the model ID and usage example when selecting a different model', async () => {
    const user = userEvent.setup();
    renderModal();
    expect(await screen.findByText('Model A')).toBeVisible();
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'publishers/test/models/model-a',
    );
    await user.click(screen.getByTestId('access-details-available-models-toggle'));
    await user.click(screen.getByText('Model B'));
    await waitFor(() =>
      expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
        'publishers/test/models/model-b',
      ),
    );
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'https://gateway.example.com/v1/embeddings',
    );
  });

  it('resolves same-named model refs in different namespaces to distinct models', async () => {
    const user = userEvent.setup();
    renderModal();
    expect(await screen.findByText('Model A')).toBeVisible();
    await user.click(screen.getByTestId('access-details-available-models-toggle'));
    await user.click(screen.getByText('Shared Model B'));
    await waitFor(() =>
      expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
        'publishers/team-b/models/shared-model',
      ),
    );
    // The team-a catalog model must never be resolved for the team-b selection.
    expect(screen.getByTestId('access-details-usage-example')).not.toHaveTextContent(
      'publishers/team-a/models/shared-model',
    );
  });

  it('uses the subscription prop when the key is not in the context subscriptions', async () => {
    renderModal(
      { ...mockApiKey, subscription: 'external-subscription' },
      jest.fn(),
      externalSubscription,
    );
    expect(await screen.findByText('Model A')).toBeVisible();
    expect(screen.getByTestId('access-details-subscription')).toHaveTextContent(
      'External Subscription',
    );
    expect(screen.getByLabelText('Subscription ID')).toHaveValue('external-subscription');
  });

  it('fetches the subscription individually when the context does not have it', async () => {
    renderModal({ ...mockApiKey, subscription: 'external-subscription' });
    expect(await screen.findByText('Model A')).toBeVisible();
    expect(mockGetUserSubscription).toHaveBeenCalledWith('external-subscription');
    expect(screen.getByTestId('access-details-subscription')).toHaveTextContent(
      'External Subscription',
    );
    expect(screen.getByLabelText('Subscription ID')).toHaveValue('external-subscription');
  });

  it('requests the subscription and the models with the MaaS tenant header', async () => {
    mockGetMaaSModelsList = jest.fn().mockResolvedValue(mockMaaSModels);
    mockSubscriptionRequest.mockClear();
    renderModal(
      { ...mockApiKey, subscription: 'external-subscription' },
      undefined,
      undefined,
      T2TenantProvider,
    );
    expect(await screen.findByText('External Subscription')).toBeVisible();
    const withTenant = { ...T2_TENANT_OPTIONS, signal: expect.any(AbortSignal) };
    expect(mockSubscriptionRequest.mock.calls).toEqual([[withTenant]]);
    expect(jest.mocked(mockGetMaaSModelsList).mock.calls).toEqual([[withTenant]]);
  });

  it('shows a members-only notice when the subscription fetch fails for a non-member', async () => {
    renderModal({ ...mockApiKey, subscription: 'missing-subscription' });
    // The context subscription list has loaded without this subscription, so the
    // failed lookup is an expected membership outcome, not a load error.
    expect(await screen.findByTestId('access-details-subscription-members-only')).toBeVisible();
    expect(screen.getByTestId('access-details-subscription-members-only')).toHaveTextContent(
      "member of this subscription to view this key's connection details",
    );
    expect(screen.queryByTestId('access-details-subscription-error')).not.toBeInTheDocument();
    // The model selector must not render a misleading "No models available" state
    // when the subscription itself failed to load.
    expect(screen.queryByTestId('access-details-available-models-toggle')).not.toBeInTheDocument();
  });

  it('shows an error when the subscription fetch fails before the list has loaded', async () => {
    mockSubscriptionsLoaded = false;
    try {
      renderModal({ ...mockApiKey, subscription: 'missing-subscription' });
      expect(await screen.findByTestId('access-details-subscription-error')).toBeVisible();
      expect(screen.getByTestId('access-details-subscription-error')).toHaveTextContent(
        'Subscription not found',
      );
      expect(
        screen.queryByTestId('access-details-subscription-members-only'),
      ).not.toBeInTheDocument();
    } finally {
      mockSubscriptionsLoaded = true;
    }
  });

  it('shows an error and hides connection details when the model catalog fetch fails', async () => {
    mockGetMaaSModelsList = () => Promise.reject(new Error('Catalog unavailable'));
    renderModal();
    expect(await screen.findByTestId('access-details-model-catalog-error')).toBeVisible();
    expect(screen.getByTestId('access-details-model-catalog-error')).toHaveTextContent(
      'Catalog unavailable',
    );
    // Connection details must not silently disappear without the error explanation.
    expect(screen.queryByText('Base URL')).not.toBeInTheDocument();
    expect(screen.queryByTestId('access-details-usage-example')).not.toBeInTheDocument();
  });

  it('recovers connection details after retrying a failed catalog fetch', async () => {
    const user = userEvent.setup();
    let failOnce = true;
    mockGetMaaSModelsList = () =>
      failOnce ? Promise.reject(new Error('Catalog unavailable')) : Promise.resolve(mockMaaSModels);
    renderModal();
    expect(await screen.findByTestId('access-details-model-catalog-error')).toBeVisible();
    failOnce = false;
    await user.click(screen.getByTestId('access-details-model-catalog-retry'));
    expect(await screen.findByText('Base URL')).toBeVisible();
    expect(screen.queryByTestId('access-details-model-catalog-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('access-details-usage-example')).toHaveTextContent(
      'publishers/test/models/model-a',
    );
  });

  it('shows a warning when the catalog loads but the selected model cannot be resolved', async () => {
    // Catalog loads successfully but contains no match for the subscription's model ref.
    mockGetMaaSModelsList = () => Promise.resolve([]);
    renderModal();
    expect(await screen.findByTestId('access-details-model-unresolved')).toBeVisible();
    expect(screen.getByTestId('access-details-model-unresolved')).toHaveTextContent(
      'could not be found in the model catalog',
    );
    // Connection details are hidden, but with an explanation rather than silently.
    expect(screen.queryByText('Base URL')).not.toBeInTheDocument();
    expect(screen.queryByTestId('access-details-usage-example')).not.toBeInTheDocument();
  });

  it('invokes onClose when the Close button is clicked', async () => {
    const user = userEvent.setup();
    const onClose = renderModal();
    await user.click(await screen.findByTestId('access-details-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
