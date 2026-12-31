import { TextDecoder } from 'util';
import * as React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mockBrandingSettings } from '#~/__mocks__/mockBrandingSettings';
import { useAppContext } from '#~/app/AppContext';
import { useAccessAllowed } from '#~/concepts/userSSAR/useAccessAllowed';
import BrandingSettings from '#~/pages/brandingSettings/BrandingSettings';
import type {
  BrandingFile,
  BrandingSlot,
  BrandingSettings as StoredBranding,
} from '#~/pages/brandingSettings/types';
import {
  BrandingApiError,
  getBrandingSettings,
  saveBrandingSettings,
} from '#~/services/brandingSettingsService';
import useNotification from '#~/utilities/useNotification';

jest.mock('#~/app/AppContext', () => ({ useAppContext: jest.fn() }));
jest.mock('#~/concepts/userSSAR/useAccessAllowed', () => ({ useAccessAllowed: jest.fn() }));
jest.mock('#~/utilities/useNotification', () => ({ __esModule: true, default: jest.fn() }));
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
}));

const mockSave = jest.mocked(saveBrandingSettings);

const FILES_URL = '/core-bff/api/v1/branding/settings/files';
const storedFile = (key: string, contentType = 'image/png'): BrandingFile => ({
  key,
  contentType,
  size: 2048,
  sha256: `hash-of-${key}`,
});
const LIGHT = storedFile('logo-light.svg', 'image/svg+xml; charset=utf-8');
const DARK = storedFile('logo-dark.png');

/** jsdom has no File.arrayBuffer. */
const fileOf = (name: string, content = 'x'): File =>
  Object.assign(new File([content], name), {
    arrayBuffer: () => Promise.resolve(Uint8Array.from(Buffer.from(content)).buffer),
  });
const svgOf = (name: string, content = '') =>
  fileOf(name, `<svg xmlns="http://www.w3.org/2000/svg"><rect id="r"/>${content}</svg>`);

/** A file whose content arrives when the test says so. */
const slowFile = async (file: File): Promise<{ file: File; answer: () => void }> => {
  const bytes = await file.arrayBuffer();
  let answer: () => void = () => undefined;
  const content = new Promise<ArrayBuffer>((resolve) => {
    answer = () => resolve(bytes);
  });
  return { file: Object.assign(file, { arrayBuffer: () => content }), answer };
};

const renderPage = async (
  files: StoredBranding['files'],
  settings: Partial<StoredBranding> = {},
) => {
  jest
    .mocked(getBrandingSettings)
    .mockResolvedValueOnce(mockBrandingSettings({ ...settings, files }));
  const view = render(<BrandingSettings />);
  await screen.findByTestId('branding-productName');
  return view;
};

const field = (slot: BrandingSlot) => screen.queryByTestId(`branding-file-${slot}`);
const upload = (slot: BrandingSlot) => within(screen.getByTestId(`branding-${slot}`));
const fileName = (slot: BrandingSlot) => upload(slot).getByRole('textbox');
const removeButton = (slot: BrandingSlot) => upload(slot).getByRole('button', { name: 'Remove' });
const preview = (slot: BrandingSlot) => screen.queryByTestId(`branding-preview-${slot}`);
const error = (slot: BrandingSlot) => screen.queryByTestId(`branding-error-${slot}`);
const note = () => screen.queryByTestId('branding-dashboard-logo-dark-note');
const saveButton = () => screen.getByTestId('branding-save');
const isDirty = () => screen.getByTestId('unsaved-changes').textContent === 'true';
const card = (name: 'single' | 'dual', section = 'dashboard') =>
  within(screen.getByTestId(`branding-${section}-logo-${name}`)).getByRole('radio');

const drop = async (slot: BrandingSlot, ...files: File[]) => {
  await act(async () => {
    fireEvent.drop(screen.getByTestId(`branding-${slot}`), {
      dataTransfer: { files, types: ['Files'] },
    });
  });
};

/** Saves and returns the file parts of the form. */
const save = async (files: StoredBranding['files']): Promise<[string, FormDataEntryValue][]> => {
  mockSave.mockResolvedValueOnce(mockBrandingSettings({ files }));
  fireEvent.click(saveButton());
  await waitFor(() => expect(screen.getByTestId('branding-productName')).toBeEnabled());
  const [formData] = mockSave.mock.calls[mockSave.mock.calls.length - 1];
  return Array.from(formData.entries()).filter(
    ([name]) => !['productName', 'portalName', 'aboutText'].includes(name),
  );
};

describe('BrandingSettings files', () => {
  const originalTextDecoder = global.TextDecoder;
  const { createObjectURL, revokeObjectURL } = URL;
  const warning = jest.fn();
  let urlCount: number;

  beforeAll(() => {
    Object.assign(global, { TextDecoder });
  });

  beforeEach(() => {
    urlCount = 0;
    Object.assign(URL, {
      createObjectURL: jest.fn(() => `blob:${++urlCount}`),
      revokeObjectURL: jest.fn(),
    });
    mockSave.mockReset();
    jest.mocked(useAccessAllowed).mockReturnValue([true, true]);
    jest
      .mocked(useAppContext)
      .mockReturnValue({ isRHOAI: false } as ReturnType<typeof useAppContext>);
    jest
      .mocked(useNotification)
      .mockReturnValue({ success: jest.fn(), error: jest.fn(), info: jest.fn(), warning });
  });

  afterAll(() => {
    Object.assign(global, { TextDecoder: originalTextDecoder });
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  describe('Single and Dual', () => {
    it.each<[string, StoredBranding['files'], 'single' | 'dual']>([
      ['nothing', {}, 'single'],
      ['a light logo', { logoLight: LIGHT }, 'single'],
      ['both logos', { logoLight: LIGHT, logoDark: DARK }, 'dual'],
      ['a dark logo alone', { logoDark: DARK }, 'dual'],
    ])('should open for %s with the card that shows it', async (_, files, name) => {
      await renderPage(files);
      expect(card(name)).toBeChecked();
      expect(field('logoLight')).toHaveAccessibleName(
        name === 'dual' ? 'Light logo image' : 'Logo image',
      );
      expect(!!field('logoDark')).toBe(name === 'dual');
      expect(card('single', 'portal')).toBeChecked();
      expect(isDirty()).toBe(false);
    });

    it('should lose nothing when the cards go back and forth without a save', async () => {
      await renderPage({ logoLight: LIGHT, logoDark: DARK });
      fireEvent.click(card('single'));
      expect(fileName('logoLight')).toHaveValue('logo-light.svg');
      expect(field('logoDark')).not.toBeInTheDocument();
      expect(note()).toHaveTextContent(
        'Saving removes the dark logo. The logo below is then used in light and dark themes. To keep the dark logo, select Dual.',
      );
      expect(isDirty()).toBe(true);

      fireEvent.click(card('dual'));
      expect(fileName('logoLight')).toHaveValue('logo-light.svg');
      expect(fileName('logoDark')).toHaveValue('logo-dark.png');
      expect(note()).not.toBeInTheDocument();
      expect(isDirty()).toBe(false);

      await drop('logoDark', fileOf('new-dark.png'));
      fireEvent.click(card('single'));
      fireEvent.click(card('dual'));
      expect(fileName('logoDark')).toHaveValue('new-dark.png');

      fireEvent.click(card('single'));
      fireEvent.click(screen.getByTestId('branding-discard'));
      expect(card('dual')).toBeChecked();
      expect(fileName('logoDark')).toHaveValue('logo-dark.png');
      expect(isDirty()).toBe(false);
    });

    it('should save "Single" with the light logo for both themes and without the dark one', async () => {
      await renderPage({ logoLight: LIGHT, logoDark: DARK });
      fireEvent.click(card('single'));
      expect(await save({ logoLight: LIGHT })).toStrictEqual([['remove', 'logoDark']]);
      expect(card('single')).toBeChecked();
      expect(isDirty()).toBe(false);

      fireEvent.click(card('dual'));
      expect(fileName('logoDark')).toHaveValue('');
      expect(removeButton('logoDark')).toBeDisabled();
      expect(isDirty()).toBe(false);
    });

    it('should show the note for a stored dark logo until it is removed', async () => {
      await renderPage({ logoDark: DARK });
      await drop('logoDark', fileOf('new.png'));
      fireEvent.click(card('single'));
      expect(note()).toBeInTheDocument();

      fireEvent.click(card('dual'));
      fireEvent.click(removeButton('logoDark'));
      fireEvent.click(removeButton('logoDark'));
      fireEvent.click(card('single'));
      expect(note()).not.toBeInTheDocument();

      fireEvent.click(card('dual'));
      await drop('logoDark', fileOf('new.png'));
      fireEvent.click(card('single'));
      expect(note()).not.toBeInTheDocument();
      expect(await save({})).toStrictEqual([['remove', 'logoDark']]);
    });

    it('should show "Single" empty for a dark logo alone, and say what a save does', async () => {
      await renderPage({ logoDark: DARK });
      fireEvent.click(card('single'));
      expect(fileName('logoLight')).toHaveValue('');
      expect(note()).toHaveTextContent(
        'Saving removes the dark logo. The default logo is then used. To keep the dark logo, select Dual.',
      );

      fireEvent.click(card('dual'));
      expect(fileName('logoDark')).toHaveValue('logo-dark.png');
      expect(isDirty()).toBe(false);

      fireEvent.click(card('single'));
      expect(await save({})).toStrictEqual([['remove', 'logoDark']]);
    });

    it('should send an upload in "Single" as the light logo and remove the dark one', async () => {
      await renderPage({ portalLogoDark: DARK });
      fireEvent.click(card('single', 'portal'));
      expect(screen.getByTestId('branding-portal-logo-dark-note')).toHaveTextContent(
        'The portal then uses the dashboard logos.',
      );
      await drop('portalLogoLight', fileOf('new.png'));
      expect(await save({ portalLogoLight: LIGHT })).toStrictEqual([
        ['portalLogoLight', expect.objectContaining({ name: 'new.png' })],
        ['remove', 'portalLogoDark'],
      ]);
    });

    it('should not send a dark file that "Single" hides, nor stop a save for it', async () => {
      await renderPage({ logoLight: LIGHT });
      fireEvent.click(card('dual'));
      await drop('logoDark', fileOf('notes.txt'));
      expect(error('logoDark')).toHaveTextContent(
        'Dashboard dark logo image: the file type is not allowed; use .svg, .png.',
      );
      expect(saveButton()).toBeDisabled();

      fireEvent.click(card('single'));
      // A save removes nothing here: no dark logo is stored.
      expect(note()).not.toBeInTheDocument();
      expect(isDirty()).toBe(false);
      fireEvent.change(screen.getByTestId('branding-productName'), { target: { value: 'Other' } });
      expect(saveButton()).toBeEnabled();
      expect(await save({ logoLight: LIGHT })).toStrictEqual([]);
    });

    it('should save a dark logo alone, and stay on "Dual" after a save with one logo', async () => {
      await renderPage({});
      fireEvent.click(card('dual'));
      await drop('logoDark', fileOf('dark.png'));
      expect(await save({ logoDark: DARK })).toStrictEqual([
        ['logoDark', expect.objectContaining({ name: 'dark.png' })],
      ]);

      fireEvent.click(removeButton('logoDark'));
      await drop('logoLight', fileOf('light.png'));
      await save({ logoLight: LIGHT });
      expect(card('dual')).toBeChecked();
      expect(fileName('logoLight')).toHaveValue('logo-light.svg');
    });

    it.each(['single', 'dual'] as const)(
      'should save a product name without a logo in "%s", without a warning',
      async (name) => {
        await renderPage({});
        fireEvent.click(card(name));
        fireEvent.change(screen.getByTestId('branding-productName'), {
          target: { value: 'Example' },
        });
        expect(note()).not.toBeInTheDocument();
        expect(error('logoLight')).not.toBeInTheDocument();
        expect(await save({})).toStrictEqual([]);
        expect(mockSave.mock.calls[0][0].get('productName')).toBe('Example');
        expect(warning).not.toHaveBeenCalled();
      },
    );

    it('should say what one logo and an empty upload mean', async () => {
      await renderPage({});
      const helper = (slot: BrandingSlot) => screen.getByTestId(`branding-helper-${slot}`);
      expect(helper('logoLight')).toHaveTextContent(
        'SVG, PNG, up to 128 KiB. Used in light and dark themes. The default logo is used when this is empty.',
      );
      expect(helper('favicon')).toHaveTextContent('SVG, PNG, ICO, up to 128 KiB.');
      expect(helper('portalLogoLight')).toHaveTextContent(
        'The portal uses those when this is empty.',
      );
      fireEvent.click(card('dual'));
      expect(helper('logoDark')).toHaveTextContent(
        'If you upload only one logo, it is used in light and dark themes.',
      );
    });
  });

  describe('choosing and removing', () => {
    it('should take back a chosen file first and remove the stored one second', async () => {
      await renderPage({ favicon: storedFile('favicon.ico', 'image/x-icon') });
      await drop('favicon', fileOf('new.ico'));
      expect(fileName('favicon')).toHaveValue('new.ico');

      fireEvent.click(removeButton('favicon'));
      expect(fileName('favicon')).toHaveValue('favicon.ico');
      expect(fileName('favicon')).toHaveFocus();
      expect(isDirty()).toBe(false);

      fireEvent.click(removeButton('favicon'));
      expect(fileName('favicon')).toHaveValue('');
      // The button is off now, so focus must go somewhere else.
      expect(fileName('favicon')).toHaveFocus();
      expect(removeButton('favicon')).toBeDisabled();
      expect(preview('favicon')).not.toBeInTheDocument();

      // The stored file stays removed when another one is chosen and taken back.
      await drop('favicon', fileOf('new.png'));
      fireEvent.click(removeButton('favicon'));
      expect(fileName('favicon')).toHaveValue('');
      expect(await save({})).toStrictEqual([['remove', 'favicon']]);
    });

    it('should send the chosen file only when it replaces a stored one', async () => {
      await renderPage({ logoLight: LIGHT });
      await drop('logoLight', fileOf('new.png'));
      expect(await save({ logoLight: LIGHT })).toStrictEqual([
        ['logoLight', expect.objectContaining({ name: 'new.png' })],
      ]);
    });

    it('should handle a file from the file dialog once, also one of a wrong type', async () => {
      await renderPage({});
      const input = screen.getByTestId('branding-logoLight').querySelector('input[type="file"]');
      const choose = (file: File) =>
        act(async () => {
          fireEvent.change(input as Element, { target: { files: [file] } });
        });
      await choose(svgOf('logo.svg'));
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
      expect(preview('logoLight')).toHaveAttribute('src', 'blob:1');

      await choose(fileOf('notes.txt'));
      expect(fileName('logoLight')).toHaveValue('notes.txt');
      expect(field('logoLight')).toHaveAccessibleDescription(
        expect.stringMatching(
          /^Dashboard logo image: the file type is not allowed; use \.svg, \.png\..*128 KiB/,
        ),
      );
      expect(preview('logoLight')).not.toBeInTheDocument();
    });

    it.each([
      ['an empty file', fileOf('logo.png', ''), 'the file is empty'],
      ['a file over 128 KiB', fileOf('logo.png', 'x'.repeat(131073)), 'is larger than 128 KiB'],
      ['a text file named .svg', fileOf('logo.svg', 'text'), 'is not a readable SVG image'],
    ])('should refuse %s, and show the stored file again without it', async (_, file, message) => {
      await renderPage({ logoLight: LIGHT });
      await drop('logoLight', file);
      expect(error('logoLight')).toHaveTextContent('Dashboard logo image: the file');
      expect(error('logoLight')).toHaveTextContent(message);
      expect(error('logoLight')).toHaveTextContent('; upload another file or remove it.');
      expect(preview('logoLight')).not.toBeInTheDocument();
      expect(saveButton()).toBeDisabled();

      fireEvent.click(removeButton('logoLight'));
      expect(error('logoLight')).not.toBeInTheDocument();
      expect(fileName('logoLight')).toHaveValue('logo-light.svg');
    });

    it('should take a file of exactly 128 KiB', async () => {
      await renderPage({});
      await drop('logoLight', fileOf('logo.PNG', 'x'.repeat(131072)));
      expect(error('logoLight')).not.toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });

    it('should use none of two dropped files, and say so', async () => {
      await renderPage({ favicon: storedFile('favicon.png') });
      await drop('favicon', fileOf('a.png'), fileOf('notes.txt'));
      expect(warning).toHaveBeenCalledWith(
        'None of the dropped files is used',
        'Dashboard tab icon takes one file. Drop one file at a time.',
      );
      expect(fileName('favicon')).toHaveValue('favicon.png');
      expect(isDirty()).toBe(false);
    });

    it('should announce a chosen file once it is accepted', async () => {
      await renderPage({ favicon: storedFile('favicon.png') });
      const region = screen.getByTestId('branding-chosen-favicon');
      expect(region.closest('[aria-live="polite"]')).toBeInTheDocument();
      expect(region).toHaveTextContent(/^$/);
      await drop('favicon', fileOf('new.png'));
      expect(region).toHaveTextContent('Dashboard tab icon: new.png is selected.');
      await drop('favicon', fileOf('notes.txt'));
      expect(region).toHaveTextContent(/^$/);
    });

    it('should show a refusal of the server on the file until the file changes', async () => {
      await renderPage({});
      await drop('portalLogoLight', fileOf('logo.png'));
      mockSave.mockRejectedValueOnce(
        new BrandingApiError('portalLogoLight: the file is not a PNG image; upload another', 400),
      );
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(error('portalLogoLight')).toHaveTextContent(
          'Portal logo image: the file is not a PNG image; upload another.',
        ),
      );
      expect(fileName('portalLogoLight')).toHaveFocus();
      expect(fileName('portalLogoLight')).toHaveValue('logo.png');
      expect(screen.queryByTestId('branding-save-error')).not.toBeInTheDocument();

      fireEvent.click(removeButton('portalLogoLight'));
      expect(error('portalLogoLight')).not.toBeInTheDocument();
    });
  });

  describe('previews', () => {
    it('should not draw a chosen SVG before and unless it passes the check', async () => {
      await renderPage({});
      const { file, answer } = await slowFile(
        svgOf('logo.svg', '<g id="a"><use href="#r"/></g><use href="#a"/>'),
      );
      await drop('logoLight', file);
      expect(fileName('logoLight')).toHaveValue('logo.svg');
      expect(error('logoLight')).not.toBeInTheDocument();
      expect(saveButton()).toBeDisabled();

      await act(async () => answer());
      expect(error('logoLight')).toHaveTextContent(
        'Dashboard logo image: the file is not an accepted SVG: a <use> that points to content holding another <use>; upload another file or remove it.',
      );
      expect(preview('logoLight')).not.toBeInTheDocument();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    });

    it('should not put the answer about one file on the file that replaced it', async () => {
      await renderPage({});
      const { file, answer } = await slowFile(fileOf('slow.svg', 'no image'));
      await drop('logoLight', file);
      await drop('logoLight', fileOf('logo.png'));
      await act(async () => answer());
      expect(error('logoLight')).not.toBeInTheDocument();
      expect(preview('logoLight')).toBeInTheDocument();
    });

    it('should say that a file could not be read', async () => {
      await renderPage({});
      const file = Object.assign(svgOf('logo.svg'), {
        arrayBuffer: () => Promise.reject(new Error('gone')),
      });
      await drop('logoLight', file);
      expect(error('logoLight')).toHaveTextContent('the file could not be read');
    });

    it('should release the address of a file when it changes, is hidden, or the page closes', async () => {
      const { unmount } = await renderPage({});
      fireEvent.click(card('dual'));
      await drop('logoLight', fileOf('light.png'));
      await drop('logoDark', fileOf('dark.png'));
      expect(preview('logoDark')).toHaveAttribute('src', 'blob:2');
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();

      await drop('logoDark', fileOf('darker.png'));
      expect(preview('logoDark')).toHaveAttribute('src', 'blob:3');
      expect(jest.mocked(URL.revokeObjectURL).mock.calls).toStrictEqual([['blob:2']]);

      fireEvent.click(card('single'));
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:3');
      unmount();
      expect(jest.mocked(URL.revokeObjectURL).mock.calls.flat().toSorted()).toStrictEqual(
        Array.from({ length: urlCount }, (_, i) => `blob:${i + 1}`),
      );
    });

    it('should show stored files as images from the file route, dark logos on the dark bar', async () => {
      await renderPage({ logoLight: LIGHT, logoDark: DARK });
      const image = screen.getByTestId('branding-preview-logoLight');
      expect(image.tagName).toBe('IMG');
      expect(image).toHaveAttribute('src', `${FILES_URL}/logoLight?v=hash-of-logo-light.svg`);
      expect(image).toHaveAttribute('alt', 'Preview of Dashboard light logo image');
      expect(screen.getByTestId('branding-preview-logoLight-bar')).not.toHaveClass('m-dark');
      expect(screen.getByTestId('branding-preview-logoDark-bar')).toHaveClass('m-dark');

      fireEvent.error(image);
      expect(screen.getByTestId('branding-preview-logoLight-unavailable')).toHaveTextContent(
        'The preview could not be loaded.',
      );
      expect(removeButton('logoLight')).toBeEnabled();
    });

    it('should not draw a stored SVG that core-bff has not accepted', async () => {
      await renderPage(
        { logoLight: LIGHT, logoDark: DARK },
        { status: { state: 'Invalid', message: 'logoLight: the file is not an accepted SVG' } },
      );
      expect(preview('logoLight')).not.toBeInTheDocument();
      expect(screen.getByTestId('branding-no-preview-logoLight')).toBeInTheDocument();
      expect(preview('logoDark')).toBeInTheDocument();
    });
  });
});
