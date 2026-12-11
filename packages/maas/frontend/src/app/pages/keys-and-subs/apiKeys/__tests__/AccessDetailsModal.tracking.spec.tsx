/* eslint-disable camelcase */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MaaSModel } from '~/app/types/maas-model';
import type { APIKey } from '~/app/types/api-key';
import type { UserSubscription } from '~/app/types/subscriptions';
import AccessDetailsModal from '~/app/pages/keys-and-subs/apiKeys/AccessDetailsModal';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';
import { ApiKeyAccessModalInitiatedFrom } from '~/app/types/event-tracking';

jest.mock('~/app/api/maas-models', () => ({
  getMaaSModelsList: () => () => Promise.resolve(mockMaaSModels),
}));

jest.mock('~/app/context/KeysAndSubsContext', () => ({
  useKeysAndSubsContext: () => ({
    subscriptions: mockSubscriptions,
    subscriptionsLoaded: true,
    gatewayUrl: 'https://example.invalid',
  }),
}));

jest.mock('~/app/api/subscriptions', () => ({
  getUserSubscription: () => (id: string) => () => mockGetUserSubscription(id),
}));

let mockGetUserSubscription: (id: string) => Promise<UserSubscription>;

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
    ],
  },
];

const individuallyLoadedSubscription: UserSubscription = {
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
    {
      name: 'ref-b',
      model_name: 'publishers/test/models/model-b',
      display_name: 'Model B',
      namespace: 'ns-a',
    },
    {
      name: 'ref-c',
      model_name: 'publishers/test/models/model-c',
      display_name: 'Model C',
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

// userEvent.setup() installs its own navigator.clipboard stub, so any test that
// needs to control clipboard behavior must set up the user first and override
// the stub afterwards.
const setupUserWithClipboard = (writeTextImpl: (text: string) => Promise<void>) => {
  const user = userEvent.setup();
  const writeText = jest.fn(writeTextImpl);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return { user, writeText };
};

const renderModal = (apiKey: APIKey = mockApiKey, trackEvent = jest.fn()) => {
  const onClose = jest.fn();
  render(
    <TrackingProvider trackEvent={trackEvent}>
      <AccessDetailsModal
        apiKey={apiKey}
        onClose={onClose}
        initiatedFrom={ApiKeyAccessModalInitiatedFrom.ACCESS_COLUMN}
      />
    </TrackingProvider>,
  );
  return { onClose, trackEvent };
};

const eventsOf = (trackEvent: jest.Mock, eventName: string) =>
  trackEvent.mock.calls.filter(([name]) => name === eventName);

beforeEach(() => {
  mockGetUserSubscription = jest.fn(() => Promise.reject(new Error('Subscription not found')));
});

describe('AccessDetailsModal tracking', () => {
  it('fires the modal-viewed event once with the model multiplicity from the context subscription', async () => {
    const { trackEvent } = renderModal();
    await screen.findByTestId('access-details-available-models-toggle');

    const viewed = eventsOf(trackEvent, 'API Key Access Modal Viewed');
    expect(viewed).toHaveLength(1);
    expect(viewed[0][1]).toEqual({
      initiatedFrom: 'access-column',
      hasMultipleModels: true,
    });
  });

  it('waits for an individually fetched subscription before recording model multiplicity', async () => {
    let resolveSubscription: (sub: UserSubscription) => void = () => undefined;
    mockGetUserSubscription = () =>
      new Promise((resolve) => {
        resolveSubscription = resolve;
      });

    const { trackEvent } = renderModal({ ...mockApiKey, subscription: 'external-subscription' });

    // Nothing tracked while the individual lookup is pending.
    await screen.findByTestId('access-details-api-key-name');
    expect(eventsOf(trackEvent, 'API Key Access Modal Viewed')).toHaveLength(0);

    resolveSubscription(individuallyLoadedSubscription);

    const viewed = await waitFor(() => {
      const calls = eventsOf(trackEvent, 'API Key Access Modal Viewed');
      expect(calls).toHaveLength(1);
      return calls as unknown as [string, unknown][];
    });
    expect(viewed[0][1]).toEqual({
      initiatedFrom: 'access-column',
      hasMultipleModels: true, // 3 model refs on the individually loaded subscription
    });
    expect(eventsOf(trackEvent, 'API Key Access Modal Viewed')).toHaveLength(1);
  });

  it('fires detail-copied events for the usage example and copyable fields', async () => {
    const { user } = setupUserWithClipboard(() => Promise.resolve(undefined));

    const { trackEvent } = renderModal();
    await screen.findByTestId('access-details-usage-example');
    await user.click(screen.getByTestId('access-details-usage-example-copy-button'));
    expect(await waitFor(() => eventsOf(trackEvent, 'API Key Access Detail Copied'))).toEqual([
      ['API Key Access Detail Copied', { copied: 'usageExample', initiatedFrom: 'access-modal' }],
    ]);

    const baseUrlInput = screen.getByLabelText('Base URL');
    const baseUrlWrapper = baseUrlInput.parentElement?.parentElement as HTMLElement;
    await user.click(within(baseUrlWrapper).getByRole('button'));
    const modelIdInput = screen.getByLabelText('Model ID');
    const modelIdWrapper = modelIdInput.parentElement?.parentElement as HTMLElement;
    await user.click(within(modelIdWrapper).getByRole('button'));

    const copied = await waitFor(() => {
      const calls = eventsOf(trackEvent, 'API Key Access Detail Copied');
      expect(calls).toHaveLength(3);
      return calls;
    });
    expect(copied[1][1]).toEqual({ copied: 'baseUrl', initiatedFrom: 'access-modal' });
    expect(copied[2][1]).toEqual({ copied: 'modelId', initiatedFrom: 'access-modal' });
  });

  it('flushes the modal-viewed event when closed before the subscription resolves', async () => {
    mockGetUserSubscription = () =>
      new Promise<never>(() => {
        // intentionally never settles; the modal is closed while pending
      });

    const { trackEvent, onClose } = renderModal({
      ...mockApiKey,
      subscription: 'external-subscription',
    });
    await screen.findByTestId('access-details-api-key-name');
    expect(eventsOf(trackEvent, 'API Key Access Modal Viewed')).toHaveLength(0);

    const user = userEvent.setup();
    await user.click(screen.getByTestId('access-details-close'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(trackEvent.mock.calls.map(([name]) => name)).toEqual([
      'API Key Access Modal Viewed',
      'API Key Access Modal Closed',
    ]);
    expect(eventsOf(trackEvent, 'API Key Access Modal Viewed')[0][1]).toEqual({
      initiatedFrom: 'access-column',
      hasMultipleModels: false, // unknown while unresolved
    });
  });

  it('fires the modal-viewed event for a key without a subscription', async () => {
    const { trackEvent } = renderModal({ ...mockApiKey, subscription: undefined });

    await screen.findByTestId('access-details-api-key-name');
    const viewed = await waitFor(() => {
      const calls = eventsOf(trackEvent, 'API Key Access Modal Viewed');
      expect(calls).toHaveLength(1);
      return calls;
    });
    expect(viewed[0][1]).toEqual({
      initiatedFrom: 'access-column',
      hasMultipleModels: false,
    });
  });

  it('fires the model-selected event only when selecting a different model', async () => {
    const { trackEvent } = renderModal();
    const user = userEvent.setup();

    const clickMenuOption = async (label: string) => {
      await user.click(screen.getByTestId('access-details-available-models-toggle'));
      const option = screen
        .getAllByText(label)
        .find((el) => el.closest('.pf-v6-c-menu__item')) as HTMLElement;
      await user.click(option);
    };

    await clickMenuOption('Model B');

    expect(eventsOf(trackEvent, 'API Key Access Model Selected')).toEqual([
      [
        'API Key Access Model Selected',
        { hasMultipleModels: true, modelCount: 2, initiatedFrom: 'access-modal' },
      ],
    ]);

    // Reselecting the current model must not fire the event again.
    await clickMenuOption('Model B');
    expect(eventsOf(trackEvent, 'API Key Access Model Selected')).toHaveLength(1);
  });

  it('fires the modal-closed event once on close with copy state and duration', async () => {
    const { user } = setupUserWithClipboard(() => Promise.resolve(undefined));
    const { trackEvent, onClose } = renderModal();

    await screen.findByTestId('access-details-usage-example');

    await user.click(screen.getByTestId('access-details-usage-example-copy-button'));
    await waitFor(() =>
      expect(eventsOf(trackEvent, 'API Key Access Detail Copied')).toHaveLength(1),
    );

    await user.click(screen.getByTestId('access-details-close'));

    expect(onClose).toHaveBeenCalledTimes(1);
    const closed = eventsOf(trackEvent, 'API Key Access Modal Closed');
    expect(closed).toHaveLength(1);
    expect(closed[0][1]).toMatchObject({
      closedVia: 'close-button',
      initiatedFrom: 'access-modal',
      confirmationChecked: false,
      keyCopied: true,
      detailsExpanded: true,
    });
    expect(typeof (closed[0][1] as { secondsOpen: number }).secondsOpen).toBe('number');
  });

  it('records Escape as its own dismissal reason', async () => {
    const { trackEvent, onClose } = renderModal();
    await screen.findByTestId('access-details-api-key-name');

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    const closed = eventsOf(trackEvent, 'API Key Access Modal Closed');
    expect(closed).toHaveLength(1);
    expect(closed[0][1]).toMatchObject({ closedVia: 'escape-key', initiatedFrom: 'access-modal' });
  });
});
