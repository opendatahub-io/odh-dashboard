import * as React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mockBrandingSettings, mockEmptyBrandingSettings } from '#~/__mocks__/mockBrandingSettings';
import { useAppContext } from '#~/app/AppContext';
import { useAccessAllowed } from '#~/concepts/userSSAR/useAccessAllowed';
import BrandingSettings from '#~/pages/brandingSettings/BrandingSettings';
import { BRANDING_TEXT_FIELDS } from '#~/pages/brandingSettings/const';
import type { BrandingSettings as StoredBranding } from '#~/pages/brandingSettings/types';
import {
  BrandingApiError,
  getBrandingSettings,
  resetBrandingSettings,
  saveBrandingSettings,
} from '#~/services/brandingSettingsService';
import useNotification from '#~/utilities/useNotification';

jest.mock('#~/app/AppContext', () => ({ useAppContext: jest.fn() }));
jest.mock('#~/concepts/userSSAR/useAccessAllowed', () => ({ useAccessAllowed: jest.fn() }));
jest.mock('#~/utilities/useNotification', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@odh-dashboard/ui-core/components/NotFound', () => ({
  __esModule: true,
  default: () => <div data-testid="not-found-page" />,
}));
jest.mock('#~/components/NavigationBlockerModal', () => ({
  __esModule: true,
  default: ({ hasUnsavedChanges }: { hasUnsavedChanges: boolean }) => (
    <div data-testid="unsaved-changes">{String(hasUnsavedChanges)}</div>
  ),
}));
jest.mock('#~/services/brandingSettingsService', () => ({
  ...jest.requireActual('#~/services/brandingSettingsService'),
  getBrandingSettings: jest.fn(),
  saveBrandingSettings: jest.fn(),
  resetBrandingSettings: jest.fn(),
}));

const mockGet = jest.mocked(getBrandingSettings);
const mockSave = jest.mocked(saveBrandingSettings);
const mockReset = jest.mocked(resetBrandingSettings);
const mockUseAccessAllowed = jest.mocked(useAccessAllowed);

const CHANGED =
  'the branding settings were changed since they were loaded; reload them and try again';

const field = (name: string) => screen.getByTestId(`branding-${name}`);
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));

const isUnloadBlocked = () =>
  !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

const renderPage = async (settings: StoredBranding) => {
  mockGet.mockResolvedValueOnce(settings);
  render(<BrandingSettings />);
  await screen.findByTestId('branding-productName');
};

describe('BrandingSettings', () => {
  const success = jest.fn();

  beforeEach(() => {
    mockGet.mockReset();
    mockSave.mockReset();
    mockReset.mockReset();
    mockUseAccessAllowed.mockReturnValue([true, true]);
    jest
      .mocked(useAppContext)
      .mockReturnValue({ isRHOAI: false } as ReturnType<typeof useAppContext>);
    jest.mocked(useNotification).mockReturnValue({
      success,
      error: jest.fn(),
      info: jest.fn(),
      warning: jest.fn(),
    });
  });

  it('should not load the settings for a user who is not a dashboard admin', () => {
    mockUseAccessAllowed.mockReturnValue([false, true]);
    render(<BrandingSettings />);

    expect(screen.getByTestId('not-found-page')).toBeInTheDocument();
    expect(mockUseAccessAllowed).toHaveBeenCalledWith(
      {
        group: 'services.platform.opendatahub.io',
        resource: 'auths',
        verb: 'patch',
        name: 'auth',
      },
      true,
    );
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('should show that it is loading, then the stored values', async () => {
    let resolve: (settings: StoredBranding) => void = () => undefined;
    mockGet.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    render(<BrandingSettings />);
    expect(screen.getByTestId('loading-empty-state')).toBeInTheDocument();
    await act(async () => resolve(mockBrandingSettings()));

    expect(field('productName')).toHaveValue('Example AI Cloud');
    expect(field('portalName')).toHaveValue('Example Model Portal');
    expect(field('aboutText')).toHaveValue('Contact the platform team for access.');
    expect(screen.getByTestId('branding-save')).toBeDisabled();
    expect(screen.getByTestId('branding-discard')).toBeDisabled();
    expect(screen.getByTestId('branding-reset')).toBeEnabled();
  });

  it('should say that branding cannot be changed where the settings API is missing', async () => {
    mockGet.mockRejectedValueOnce(new BrandingApiError('not found', 404));
    render(<BrandingSettings />);

    expect(await screen.findByTestId('branding-not-available')).toHaveTextContent(
      'Branding cannot be changed here',
    );
    expect(screen.queryByTestId('error-empty-state')).not.toBeInTheDocument();
  });

  it('should show the reason of any other load error', async () => {
    mockGet.mockRejectedValueOnce(new BrandingApiError('service is unavailable', 503));
    render(<BrandingSettings />);

    expect(await screen.findByTestId('error-empty-state')).toHaveTextContent(
      'Unable to load the branding settings',
    );
    expect(screen.getByTestId('error-empty-state-body')).toHaveTextContent(
      'Service is unavailable.',
    );
  });

  it('should show what applies to empty fields as placeholders and require none', async () => {
    await renderPage(mockEmptyBrandingSettings());

    expect(field('aboutText')).toHaveAttribute(
      'placeholder',
      expect.stringContaining('Open Data Hub is an open source AI platform'),
    );
    type('productName', 'Other');
    expect(field('portalName')).toHaveAttribute('placeholder', 'Other');
    BRANDING_TEXT_FIELDS.forEach((name) => expect(field(name)).not.toBeRequired());
    expect(screen.getByTestId('branding-reset')).toBeDisabled();
  });

  it('should keep a portal name that is set, and follow the typed product name once it is empty', async () => {
    await renderPage(mockBrandingSettings());
    type('productName', 'Other');
    expect(field('portalName')).toHaveValue('Example Model Portal');

    type('portalName', '');
    expect(field('portalName')).toHaveAttribute('placeholder', 'Other');
  });

  it('should show the error of a product name on that field only', async () => {
    await renderPage(mockEmptyBrandingSettings());
    const tooLong = 'a'.repeat(65);
    type('productName', tooLong);

    expect(field('portalName')).toHaveAttribute('placeholder', tooLong);
    expect(screen.getAllByTestId(/^branding-error-/)).toStrictEqual([
      screen.getByTestId('branding-error-productName'),
    ]);
  });

  it('should count the characters of the About text while it changes', async () => {
    await renderPage(mockEmptyBrandingSettings());
    const helper = () => screen.getByTestId('branding-helper-aboutText');
    expect(helper()).toHaveTextContent('0 / 1,000 characters');
    type('aboutText', 'Hello \n');
    expect(helper()).toHaveTextContent('5 / 1,000 characters');
    type('aboutText', 'a'.repeat(1000));
    expect(helper()).toHaveTextContent('1,000 / 1,000 characters');
    type('aboutText', '');
    expect(helper()).toHaveTextContent('0 / 1,000 characters');
  });

  it('should keep the count next to the error of an About text that is too long', async () => {
    await renderPage(mockEmptyBrandingSettings());
    type('aboutText', 'a'.repeat(1001));
    expect(screen.getByTestId('branding-error-aboutText')).toHaveTextContent(
      'About text must be at most 1,000 characters.',
    );
    expect(screen.getByTestId('branding-helper-aboutText')).toHaveTextContent(
      '1,001 / 1,000 characters',
    );
    expect(field('aboutText')).toHaveAccessibleDescription(
      expect.stringContaining('1,001 / 1,000 characters'),
    );
  });

  it('should announce the error of a text field, but not its character count', async () => {
    await renderPage(mockEmptyBrandingSettings());
    // A screen reader only follows a region that was there before its text.
    const region = document.getElementById('branding-aboutText-error');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();

    type('aboutText', 'a'.repeat(1001));
    expect(region).toContainElement(screen.getByTestId('branding-error-aboutText'));
    expect(region).not.toHaveTextContent('1,001');
    expect(screen.getByTestId('branding-helper-aboutText').closest('[aria-live]')).toBeNull();
    expect(field('aboutText')).toHaveAccessibleDescription(
      expect.stringMatching(/^About text must be at most 1,000 characters\..*1,001 \/ 1,000/),
    );
  });

  it('should make the browser ask before a reload only while there are edits', async () => {
    await renderPage(mockBrandingSettings());
    expect(isUnloadBlocked()).toBe(false);

    type('productName', 'Other');
    expect(isUnloadBlocked()).toBe(true);

    click('branding-discard');
    expect(isUnloadBlocked()).toBe(false);
  });

  it('should save with the loaded version, show the answer and confirm it', async () => {
    // A stored dark logo without a light one does not stop the save.
    const { logoLight } = mockBrandingSettings().files;
    await renderPage(
      mockBrandingSettings({ resourceVersion: '5', files: { logoDark: logoLight } }),
    );
    type('productName', 'Other');
    expect(screen.getByTestId('unsaved-changes')).toHaveTextContent('true');

    mockSave.mockResolvedValueOnce(
      mockBrandingSettings({ productName: 'Other', resourceVersion: '6' }),
    );
    screen.getByTestId('branding-save').focus();
    click('branding-save');
    expect(screen.getByTestId('branding-save')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('branding-save')).toHaveFocus();
    click('branding-save');
    expect(field('productName')).toBeDisabled();
    // Until the answer is there, leaving the page still asks.
    expect(screen.getByTestId('unsaved-changes')).toHaveTextContent('true');
    await waitFor(() => expect(field('productName')).toBeEnabled());

    expect(mockSave).toHaveBeenCalledTimes(1);
    const [formData, resourceVersion] = mockSave.mock.calls[0];
    expect(resourceVersion).toBe('5');
    expect(Object.fromEntries(formData.entries())).toStrictEqual({
      productName: 'Other',
      portalName: 'Example Model Portal',
      aboutText: 'Contact the platform team for access.',
    });
    expect(success).toHaveBeenCalledWith('Branding settings saved', expect.any(String));
    expect(screen.getByTestId('branding-save')).toBeDisabled();
    expect(screen.getByTestId('unsaved-changes')).toHaveTextContent('false');
    expect(mockGet).toHaveBeenCalledTimes(1);

    type('productName', 'Another');
    mockSave.mockResolvedValueOnce(mockBrandingSettings());
    click('branding-save');
    await waitFor(() => expect(field('productName')).toBeEnabled());
    expect(mockSave.mock.calls[1][1]).toBe('6');
  });

  it.each([
    ['nothing', '', {}],
    ['only a product name', '7', { productName: 'Stored' }],
    ['only a portal name', '7', { portalName: 'Stored' }],
  ])('should save a first About text when %s is stored', async (_, resourceVersion, names) => {
    await renderPage({ ...mockEmptyBrandingSettings(resourceVersion), ...names });
    const expected = { productName: '', portalName: '', aboutText: '', ...names };
    BRANDING_TEXT_FIELDS.forEach((name) => expect(field(name)).toHaveValue(expected[name]));

    type('aboutText', 'First');
    mockSave.mockResolvedValueOnce(mockBrandingSettings());
    click('branding-save');
    await waitFor(() => expect(success).toHaveBeenCalled());
    const [formData, version] = mockSave.mock.calls[0];
    expect(version).toBe(resourceVersion);
    expect(Object.fromEntries(formData.entries())).toStrictEqual({
      ...expected,
      aboutText: 'First',
    });
  });

  it('should save with every field cleared, and still offer a reset while a logo is stored', async () => {
    await renderPage(mockBrandingSettings());
    BRANDING_TEXT_FIELDS.forEach((name) => type(name, ''));
    mockSave.mockResolvedValueOnce(
      mockBrandingSettings({ productName: '', portalName: '', aboutText: '' }),
    );
    click('branding-save');
    await waitFor(() => expect(success).toHaveBeenCalled());

    expect(Object.fromEntries(mockSave.mock.calls[0][0].entries())).toStrictEqual({
      productName: '',
      portalName: '',
      aboutText: '',
    });
    expect(screen.getByTestId('branding-reset')).toBeEnabled();
  });

  it('should block a save while a field has an error', async () => {
    await renderPage(mockBrandingSettings());
    type('portalName', 'a'.repeat(65));

    expect(screen.getByTestId('branding-error-portalName')).toHaveTextContent(
      'Portal name must be at most 64 characters.',
    );
    expect(field('portalName')).toHaveAttribute('aria-invalid', 'true');
    expect(field('portalName')).toHaveAccessibleDescription(
      expect.stringContaining('Portal name must be at most 64 characters.'),
    );
    expect(screen.getByTestId('branding-save')).toBeDisabled();
    expect(screen.getByTestId('branding-discard')).toBeEnabled();
  });

  it('should put the stored values back on discard', async () => {
    await renderPage(mockBrandingSettings());
    type('productName', '<');
    type('aboutText', '');
    click('branding-discard');

    expect(field('productName')).toHaveValue('Example AI Cloud');
    expect(field('aboutText')).toHaveValue('Contact the platform team for access.');
    expect(screen.queryByTestId('branding-error-productName')).not.toBeInTheDocument();
    expect(screen.getByTestId('unsaved-changes')).toHaveTextContent('false');
  });

  it('should discard a refused character that shows nothing in an empty field', async () => {
    await renderPage(mockEmptyBrandingSettings());
    type('portalName', '\u200B');
    expect(screen.getByTestId('branding-error-portalName')).toBeInTheDocument();
    expect(screen.getByTestId('branding-save')).toBeDisabled();
    expect(screen.getByTestId('unsaved-changes')).toHaveTextContent('true');

    click('branding-discard');
    expect(field('portalName')).toHaveValue('');
    expect(screen.queryByTestId('branding-error-portalName')).not.toBeInTheDocument();
    expect(screen.getByTestId('branding-discard')).toBeDisabled();
  });

  it('should show a refusal on the field it names until that field changes', async () => {
    await renderPage(mockBrandingSettings());
    type('productName', 'Other');
    mockSave.mockRejectedValueOnce(
      new BrandingApiError('aboutText: must be valid UTF-8 text', 400),
    );
    click('branding-save');

    expect(await screen.findByTestId('branding-error-aboutText')).toHaveTextContent(
      'About text must be valid UTF-8 text.',
    );
    await waitFor(() => expect(field('aboutText')).toHaveFocus());
    expect(screen.queryByTestId('branding-save-error')).not.toBeInTheDocument();
    expect(field('productName')).toHaveValue('Other');
    expect(success).not.toHaveBeenCalled();

    type('productName', 'Another');
    expect(screen.getByTestId('branding-error-aboutText')).toBeInTheDocument();
    type('aboutText', 'Changed');
    expect(screen.queryByTestId('branding-error-aboutText')).not.toBeInTheDocument();
  });

  it.each([
    [
      'a file the page does not show',
      new BrandingApiError('logoDark: the file is not a PNG image', 400),
      'Dashboard dark logo image: the file is not a PNG image.',
    ],
    [
      'the account',
      new BrandingApiError('your account is not allowed to change the brand settings', 403),
      'Your account is not allowed to change the brand settings.',
    ],
  ])('should show a refusal about %s in the summary', async (_, error, message) => {
    await renderPage(mockBrandingSettings());
    type('productName', 'Other');
    mockSave.mockRejectedValueOnce(error);
    click('branding-save');

    const summary = await screen.findByTestId('branding-save-error');
    expect(summary).toHaveTextContent('The branding settings were not saved');
    expect(summary).toHaveTextContent(message);
    await waitFor(() => expect(summary).toHaveFocus());
    expect(screen.queryByTestId('branding-load-stored')).not.toBeInTheDocument();
    expect(screen.getByTestId('branding-save')).toBeEnabled();
  });

  it('should load the stored values after a conflict and save on their version', async () => {
    await renderPage(mockBrandingSettings({ resourceVersion: '5' }));
    type('productName', 'Mine');
    mockSave.mockRejectedValueOnce(new BrandingApiError(CHANGED, 409));
    click('branding-save');

    expect(await screen.findByTestId('branding-save-error')).toHaveTextContent(
      /the branding settings were changed since they were loaded; reload them and try again/i,
    );
    expect(field('productName')).toHaveValue('Mine');

    mockGet.mockRejectedValueOnce(new BrandingApiError('service is unavailable', 503));
    click('branding-load-stored');
    await waitFor(() =>
      expect(screen.getByTestId('branding-save-error')).toHaveTextContent(
        'The stored values could not be loaded',
      ),
    );
    expect(field('productName')).toHaveValue('Mine');

    mockGet.mockResolvedValueOnce(
      mockBrandingSettings({ productName: 'Theirs', resourceVersion: '6' }),
    );
    // Two clicks load once, so nothing typed after the first answer is replaced.
    const loadStored = screen.getByTestId('branding-load-stored');
    act(() => {
      loadStored.click();
      loadStored.click();
    });
    await waitFor(() => expect(field('productName')).toHaveValue('Theirs'));
    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(field('productName')).toHaveFocus();
    expect(screen.queryByTestId('branding-save-error')).not.toBeInTheDocument();

    type('productName', 'Mine');
    mockSave.mockResolvedValueOnce(mockBrandingSettings());
    click('branding-save');
    await waitFor(() => expect(success).toHaveBeenCalled());
    expect(mockSave.mock.calls[1][1]).toBe('6');
  });

  describe('reset', () => {
    it('should ask first, then load the empty settings and confirm it', async () => {
      await renderPage(mockBrandingSettings({ resourceVersion: '5' }));
      click('branding-reset');
      const dialog = screen.getByTestId('branding-reset-modal');
      expect(dialog).toHaveAccessibleDescription(
        expect.stringContaining('all logos and browser icons will be removed'),
      );
      expect(dialog).not.toHaveTextContent('unsaved changes');
      click('branding-reset-cancel');
      expect(screen.queryByTestId('branding-reset-modal')).not.toBeInTheDocument();
      expect(mockReset).not.toHaveBeenCalled();

      mockReset.mockResolvedValueOnce(undefined);
      mockGet.mockResolvedValueOnce(mockEmptyBrandingSettings('6'));
      click('branding-reset');
      click('branding-reset-confirm');

      await waitFor(() =>
        expect(screen.queryByTestId('branding-reset-modal')).not.toBeInTheDocument(),
      );
      expect(mockReset).toHaveBeenCalledWith('5');
      expect(field('productName')).toHaveValue('');
      expect(screen.getByTestId('branding-reset')).toBeDisabled();
      expect(success).toHaveBeenCalledWith('Default branding restored', expect.any(String));

      // The next save works on the version that was read after the reset.
      type('productName', 'Other');
      mockSave.mockResolvedValueOnce(mockBrandingSettings());
      click('branding-save');
      await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.any(FormData), '6'));
      await waitFor(() => expect(field('productName')).toBeEnabled());
    });

    it('should warn that unsaved changes are lost', async () => {
      await renderPage(mockBrandingSettings());
      type('productName', 'Other');
      click('branding-reset');
      expect(screen.getByTestId('branding-reset-modal')).toHaveAccessibleDescription(
        expect.stringContaining('Your unsaved changes on this page will be lost.'),
      );
    });

    it('should show a refusal in the dialog', async () => {
      await renderPage(mockBrandingSettings());
      mockReset.mockRejectedValueOnce(
        new BrandingApiError('the server encountered a problem', 500),
      );
      click('branding-reset');
      click('branding-reset-confirm');

      const dialog = screen.getByTestId('branding-reset-modal');
      expect(await within(dialog).findByTestId('error-message-alert')).toHaveTextContent(
        'The server encountered a problem.',
      );
      expect(screen.queryByTestId('branding-reset-load-stored')).not.toBeInTheDocument();
      expect(screen.getByTestId('branding-reset-confirm')).toBeEnabled();
      expect(success).not.toHaveBeenCalled();
    });

    it('should offer the stored values after a conflict', async () => {
      await renderPage(mockBrandingSettings());
      mockReset.mockRejectedValueOnce(new BrandingApiError(CHANGED, 409));
      click('branding-reset');
      click('branding-reset-confirm');
      await screen.findByTestId('branding-reset-load-stored');

      mockGet.mockResolvedValueOnce(mockBrandingSettings({ productName: 'Theirs' }));
      click('branding-reset-load-stored');
      await waitFor(() => expect(field('productName')).toHaveValue('Theirs'));
      expect(screen.queryByTestId('branding-reset-modal')).not.toBeInTheDocument();
    });

    it('should drop the edits and show no old values when the settings cannot be read after a reset', async () => {
      await renderPage(mockBrandingSettings());
      type('productName', 'Other');
      expect(isUnloadBlocked()).toBe(true);
      mockReset.mockResolvedValueOnce(undefined);
      mockGet.mockRejectedValueOnce(new BrandingApiError('service is unavailable', 503));
      click('branding-reset');
      click('branding-reset-confirm');

      expect(await screen.findByTestId('error-empty-state')).toHaveTextContent(
        'Service is unavailable.',
      );
      expect(screen.queryByTestId('branding-productName')).not.toBeInTheDocument();
      // The edits are gone, so the browser does not ask about them.
      expect(isUnloadBlocked()).toBe(false);
      expect(success).toHaveBeenCalledWith('Default branding restored', expect.any(String));
    });
  });

  it('should allow a reset, but no save, of an invalid brand that has nothing to show', async () => {
    await renderPage({
      ...mockEmptyBrandingSettings('7'),
      status: { state: 'Invalid', message: 'logoLight: the file is not a PNG image' },
    });
    expect(screen.getByTestId('branding-reset')).toBeEnabled();
    expect(screen.getByTestId('branding-save')).toBeDisabled();
  });
});
