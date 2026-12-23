/* eslint-disable camelcase */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bulkRevokeApiKeys, searchApiKeysForCurrentHost } from '~/app/api/api-keys';
import type { APIKey } from '~/app/types/api-key';
import AdminRevokeAllApiKeysModal from '~/app/pages/keys-and-subs/apiKeys/AdminRevokeAllApiKeysModal';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

jest.mock('~/app/api/api-keys');
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({ success: jest.fn() }),
}));

describe('AdminRevokeAllApiKeysModal', () => {
  beforeEach(() => jest.clearAllMocks());
  it('should retain the diagnostic in the UI without tracking it', async () => {
    const message = 'Private API key diagnostic';
    const request = jest.fn().mockRejectedValue(new Error(message));
    jest.mocked(bulkRevokeApiKeys).mockReturnValue(request);
    const onClose = jest.fn();
    const trackEvent = jest.fn();
    const user = userEvent.setup();
    const apiKey: APIKey = {
      id: 'test-key-id',
      name: 'test-key',
      status: 'active',
      creationDate: '2026-01-01T00:00:00Z',
    };
    jest
      .mocked(searchApiKeysForCurrentHost)
      .mockReturnValue(jest.fn().mockResolvedValue({ data: [apiKey] }));
    render(
      <TrackingProvider trackEvent={trackEvent}>
        <AdminRevokeAllApiKeysModal onClose={onClose} />
      </TrackingProvider>,
    );
    await user.type(screen.getByTestId('admin-revoke-username-input'), 'test-user');
    await user.click(screen.getByTestId('admin-revoke-search-button'));
    expect(await screen.findByTestId('admin-revoke-keys-button')).toBeEnabled();
    await user.click(screen.getByTestId('admin-revoke-keys-button'));
    expect(await screen.findByText(message)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith(
      'API Keys Bulk Revoked',
      expect.objectContaining({ success: false, error: 'unknown_error' }),
    );
    expect(JSON.stringify(trackEvent.mock.calls)).not.toContain(message);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('should search and revoke the keys with the MaaS tenant header', async () => {
    const apiKey: APIKey = {
      id: 'test-key-id',
      name: 'test-key',
      status: 'active',
      creationDate: '2026-01-01T00:00:00Z',
    };
    const search = jest.fn().mockResolvedValue({ data: [apiKey] });
    const revoke = jest.fn().mockResolvedValue({ revokedCount: 1 });
    jest.mocked(searchApiKeysForCurrentHost).mockReturnValue(search);
    jest.mocked(bulkRevokeApiKeys).mockReturnValue(revoke);
    const onClose = jest.fn();
    const user = userEvent.setup();

    render(
      <TrackingProvider trackEvent={jest.fn()}>
        <AdminRevokeAllApiKeysModal onClose={onClose} />
      </TrackingProvider>,
      { wrapper: T2TenantProvider },
    );
    await user.type(screen.getByTestId('admin-revoke-username-input'), 'test-user');
    await user.click(screen.getByTestId('admin-revoke-search-button'));
    await user.click(await screen.findByTestId('admin-revoke-keys-button'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(search.mock.calls).toEqual([
      [T2_TENANT_OPTIONS, { filters: { username: 'test-user' } }],
    ]);
    expect(revoke.mock.calls).toEqual([[T2_TENANT_OPTIONS, 'test-user']]);
  });
});
