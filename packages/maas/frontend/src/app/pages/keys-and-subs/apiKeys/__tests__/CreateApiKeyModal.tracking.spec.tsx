/* eslint-disable camelcase */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createApiKey } from '~/app/api/api-keys';
import type { MaaSModel } from '~/app/types/maas-model';
import type { UserSubscription } from '~/app/types/subscriptions';
import CreateApiKeyModal from '~/app/pages/keys-and-subs/apiKeys/CreateApiKeyModal';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';
import { ApiKeyCreateInitiatedFrom } from '~/app/types/event-tracking';

jest.mock('~/app/api/api-keys');
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({ success: jest.fn() }),
}));
jest.mock('~/app/shared/MaasModelsSection', () => ({ __esModule: true, default: () => null }));
jest.mock('~/app/api/maas-models', () => ({
  getMaaSModelsList: () => () => Promise.resolve(mockMaaSModels),
}));
jest.mock('~/app/context/KeysAndSubsContext', () => ({
  useKeysAndSubsContext: () => ({
    subscriptions: [],
    subscriptionsLoaded: true,
    gatewayUrl: 'https://example.invalid',
  }),
}));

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

const mockSubscription: UserSubscription = {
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
};

const renderCreatedModal = () => {
  const trackEvent = jest.fn();
  const onClose = jest.fn();
  jest
    .mocked(createApiKey)
    .mockReturnValue(jest.fn().mockResolvedValue({ key: 'test-token' }) as never);
  render(
    <TrackingProvider trackEvent={trackEvent}>
      <CreateApiKeyModal
        onClose={onClose}
        initialSubscription={mockSubscription}
        initiatedFrom={ApiKeyCreateInitiatedFrom.SUBSCRIPTION_DETAIL}
        maxExpirationDays={365}
      />
    </TrackingProvider>,
  );
  return { trackEvent, onClose };
};

const eventsOf = (trackEvent: jest.Mock, eventName: string) =>
  trackEvent.mock.calls.filter(([name]) => name === eventName);

const createKey = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByTestId('api-key-name-input'), 'test-key');
  await user.click(screen.getByTestId('submit-create-api-key-button'));
  await screen.findByTestId('api-key-access-details');
};

describe('CreateApiKeyModal tracking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it('fires the details-toggled event when expanding and collapsing the access details section', async () => {
    const user = userEvent.setup();
    const { trackEvent } = renderCreatedModal();
    await createKey(user);

    await user.click(screen.getByRole('button', { name: /access details/i }));
    expect(eventsOf(trackEvent, 'API Key Access Details Toggled')).toEqual([
      ['API Key Access Details Toggled', { isExpanded: true }],
    ]);

    await user.click(screen.getByRole('button', { name: /access details/i }));
    expect(eventsOf(trackEvent, 'API Key Access Details Toggled')).toEqual([
      ['API Key Access Details Toggled', { isExpanded: true }],
      ['API Key Access Details Toggled', { isExpanded: false }],
    ]);
  });

  it('fires detail-copied events for the usage example and copyable fields', async () => {
    const user = userEvent.setup();
    const { trackEvent } = renderCreatedModal();
    await createKey(user);

    await user.click(screen.getByRole('button', { name: /access details/i }));
    await screen.findByTestId('api-key-usage-example');

    // Base URL (CopyableDisabledField)
    const baseUrlInput = screen.getByLabelText('Base URL');
    const baseUrlWrapper = baseUrlInput.parentElement?.parentElement as HTMLElement;
    await user.click(within(baseUrlWrapper).getByRole('button'));
    // Model ID (CopyableDisabledField)
    const modelIdInput = screen.getByLabelText('Model ID');
    const modelIdWrapper = modelIdInput.parentElement?.parentElement as HTMLElement;
    await user.click(within(modelIdWrapper).getByRole('button'));
    // Usage example (direct clipboard write)
    await user.click(screen.getByTestId('api-key-usage-example-copy-button'));

    const copied = eventsOf(trackEvent, 'API Key Access Detail Copied');
    expect(copied.map(([, props]) => props)).toEqual([
      { copied: 'baseUrl', initiatedFrom: 'key-created' },
      { copied: 'modelId', initiatedFrom: 'key-created' },
      { copied: 'usageExample', initiatedFrom: 'key-created' },
    ]);
    // The usage example embeds the key, so the pre-existing key event still fires alongside it.
    expect(eventsOf(trackEvent, 'API Key Copied').some(([, props]) => props.copied === true)).toBe(
      true,
    );
  });

  it('fires the model-selected event only when selecting a different model', async () => {
    const user = userEvent.setup();
    const { trackEvent } = renderCreatedModal();
    await createKey(user);

    const clickMenuOption = async (label: string) => {
      await user.click(screen.getByTestId('api-key-available-models-toggle'));
      const option = screen
        .getAllByText(label)
        .find((el) => el.closest('.pf-v6-c-menu__item')) as HTMLElement;
      await user.click(option);
    };

    await user.click(screen.getByRole('button', { name: /access details/i }));
    await clickMenuOption('Model B');

    expect(eventsOf(trackEvent, 'API Key Access Model Selected')).toEqual([
      [
        'API Key Access Model Selected',
        { hasMultipleModels: true, modelCount: 2, initiatedFrom: 'key-created' },
      ],
    ]);

    // Reselecting the current model must not fire the event again.
    await clickMenuOption('Model B');
    expect(eventsOf(trackEvent, 'API Key Access Model Selected')).toHaveLength(1);
  });

  it('fires the modal-closed event with dismissal state when closed via the close button', async () => {
    const user = userEvent.setup();
    const { trackEvent, onClose } = renderCreatedModal();
    await createKey(user);

    await user.click(screen.getByRole('button', { name: /access details/i }));
    await user.click(screen.getByTestId('api-key-copied-acknowledgement'));
    await user.click(screen.getByTestId('close-api-key-button'));

    expect(onClose).toHaveBeenCalledWith(true);
    const closed = eventsOf(trackEvent, 'API Key Access Modal Closed');
    expect(closed).toHaveLength(1);
    expect(closed[0][1]).toMatchObject({
      closedVia: 'close-button',
      initiatedFrom: 'key-created',
      confirmationChecked: true,
      keyCopied: false,
      detailsExpanded: true,
    });
    expect(typeof (closed[0][1] as { secondsOpen: number }).secondsOpen).toBe('number');
  });

  it('records Escape as its own dismissal reason after acknowledgement', async () => {
    const user = userEvent.setup();
    const { trackEvent, onClose } = renderCreatedModal();
    await createKey(user);

    await user.click(screen.getByTestId('api-key-copied-acknowledgement'));
    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledWith(true);
    const closed = eventsOf(trackEvent, 'API Key Access Modal Closed');
    expect(closed).toHaveLength(1);
    expect(closed[0][1]).toMatchObject({
      closedVia: 'escape-key',
      initiatedFrom: 'key-created',
      confirmationChecked: true,
    });
  });

  it('does not fire the modal-closed event before the copy acknowledgement', async () => {
    const user = userEvent.setup();
    const { trackEvent, onClose } = renderCreatedModal();
    await createKey(user);

    // Escape is suppressed while the acknowledgement checkbox is unchecked.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(eventsOf(trackEvent, 'API Key Access Modal Closed')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});
