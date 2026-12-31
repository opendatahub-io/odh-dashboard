import { mockBrandingSettings, mockEmptyBrandingSettings } from '#~/__mocks__/mockBrandingSettings';
import { BRANDING_TEXT_FIELDS } from '#~/pages/brandingSettings/const';
import type { BrandingFormValues, BrandingTextField } from '#~/pages/brandingSettings/types';
import {
  buildBrandingFormData,
  getAboutTextLength,
  getBrandingFormValues,
  getPortalNamePlaceholder,
  hasStoredBranding,
  isBrandingFormDirty,
  toBrandingRefusal,
  validateBrandingForm,
} from '#~/pages/brandingSettings/utils';
import { BrandingApiError } from '#~/services/brandingSettingsService';
import { PRODUCT_IDENTITY_NAME } from '#~/utilities/const';

const formValues = (values: Partial<BrandingFormValues> = {}): BrandingFormValues => ({
  productName: '',
  portalName: '',
  aboutText: '',
  ...values,
});

const NO_FILE_CHANGES = { uploads: [], removes: [] };

const NAMES: [BrandingTextField, string][] = [
  ['productName', 'Product name'],
  ['portalName', 'Portal name'],
];

describe('validateBrandingForm', () => {
  it('should require no field', () => {
    expect(validateBrandingForm(formValues())).toStrictEqual({});
    expect(
      validateBrandingForm(formValues({ productName: '  ', portalName: '\t', aboutText: '\n' })),
    ).toStrictEqual({});
  });

  describe.each(NAMES)('%s', (field, label) => {
    it.each([
      ['64 characters after trimming', `  ${'a'.repeat(64)}  `],
      ['64 characters outside the basic plane', '\u{1F600}'.repeat(64)],
      ['quotes and an ampersand', `R&D "Cloud" 'AI'`],
      ['a joiner inside an emoji', '\u{1F468}\u200D\u{1F4BB} team'],
      ['a soft hyphen and direction marks', 'A\u00ADB\u200E\u200F\u061C'],
      ['white space core-bff trims', '\u0085Example\u00A0'],
    ])('should accept %s', (_, value) => {
      expect(validateBrandingForm(formValues({ [field]: value }))).toStrictEqual({});
    });

    it.each([
      ['a joiner', '\u200D'],
      ['direction marks and spaces', ' \u200E \u200F\u061C'],
      ['more than 64 variation selectors', '\uFE0F'.repeat(65)],
    ])('should treat a value of only %s as empty', (_, value) => {
      const values = formValues({ [field]: value });
      expect(validateBrandingForm(values)).toStrictEqual({});
      expect(buildBrandingFormData(values, NO_FILE_CHANGES).get(field)).toBe('');
    });

    it('should refuse 65 characters', () => {
      expect(validateBrandingForm(formValues({ [field]: 'a'.repeat(65) }))).toStrictEqual({
        [field]: `${label} must be at most 64 characters.`,
      });
    });

    it.each([
      ['<', 'a<b'],
      ['>', 'a>b'],
      ['a tab inside', 'a\tb'],
      ['a C1 control character', 'a\u0090b'],
      ['a direction override', 'a\u202Eb'],
      ['only a zero-width space', '\u200B'],
      ['a leading byte order mark', '\uFEFFExample'],
      ['a trailing line separator', 'Example\u2028'],
    ])('should refuse %s', (_, value) => {
      expect(validateBrandingForm(formValues({ [field]: value }))).toStrictEqual({
        [field]: `${label} must not contain <, > or control characters.`,
      });
    });
  });

  it.each([
    ['1,000 characters and trailing white space', `${'a'.repeat(1000)} \n\n`],
    ['line breaks, tabs and markup', 'One\r\nTwo\n\t<b>three</b>'],
  ])('should accept an About text with %s', (_, aboutText) => {
    expect(validateBrandingForm(formValues({ aboutText }))).toStrictEqual({});
  });

  it.each([
    ['1,001 characters', 'a'.repeat(1001), 'be at most 1,000 characters'],
    [
      'a control character',
      'a\u0007b',
      'not contain control characters other than newline and tab',
    ],
    [
      'a paragraph separator',
      'a\u2029b',
      'not contain control characters other than newline and tab',
    ],
  ])('should refuse an About text with %s', (_, aboutText, reason) => {
    expect(validateBrandingForm(formValues({ aboutText }))).toStrictEqual({
      aboutText: `About text must ${reason}.`,
    });
  });
});

describe('a long run of white space inside a value', () => {
  it('should be checked in a time that does not freeze the page', () => {
    const value = `a${' '.repeat(100_000)}b`;
    const values = formValues({ productName: value, aboutText: value });
    const start = performance.now();
    expect(Object.keys(validateBrandingForm(values))).toStrictEqual(['productName', 'aboutText']);
    expect(isBrandingFormDirty(values, mockEmptyBrandingSettings())).toBe(true);
    expect(getAboutTextLength(value)).toBe(100_002);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('getAboutTextLength', () => {
  it('should count the characters core-bff stores', () => {
    expect(getAboutTextLength('')).toBe(0);
    expect(getAboutTextLength('a\r\nb \n')).toBe(3);
    expect(getAboutTextLength('\u{1F600}')).toBe(1);
  });
});

describe('isBrandingFormDirty', () => {
  const stored = mockBrandingSettings({ aboutText: 'One\r\nTwo\n' });

  it('should not see an edit in the loaded values', () => {
    expect(isBrandingFormDirty(getBrandingFormValues(stored), stored)).toBe(false);
  });

  it('should not see an edit in white space that is not stored', () => {
    const values = getBrandingFormValues(stored);
    expect(
      isBrandingFormDirty(
        { ...values, productName: `${values.productName} `, aboutText: 'One\nTwo' },
        stored,
      ),
    ).toBe(false);
  });

  it('should see a value that core-bff refuses, also when it shows nothing', () => {
    const empty = mockEmptyBrandingSettings();
    expect(isBrandingFormDirty(formValues({ portalName: '\u200B' }), empty)).toBe(true);
    // A direction mark alone counts as an empty name.
    expect(isBrandingFormDirty(formValues({ portalName: '\u200E' }), empty)).toBe(false);
    // Stored with `oc`: the page did not change it.
    const refused = mockBrandingSettings({ portalName: '\u200B' });
    expect(isBrandingFormDirty(getBrandingFormValues(refused), refused)).toBe(false);
  });

  it.each([
    ['productName', '\uFEFFExample', 'Example'],
    ['portalName', '\u200B', ''],
    ['aboutText', 'Example\u2028', 'Example'],
  ])('should see the repair of a stored %s that core-bff refuses', (field, refused, repaired) => {
    const settings = { ...mockEmptyBrandingSettings('7'), [field]: refused };
    expect(isBrandingFormDirty(getBrandingFormValues(settings), settings)).toBe(false);
    expect(isBrandingFormDirty(formValues({ [field]: repaired }), settings)).toBe(true);
  });

  it.each(BRANDING_TEXT_FIELDS)('should see a changed and a cleared %s', (field) => {
    const values = getBrandingFormValues(stored);
    expect(isBrandingFormDirty({ ...values, [field]: 'Other' }, stored)).toBe(true);
    expect(isBrandingFormDirty({ ...values, [field]: '' }, stored)).toBe(true);
  });
});

describe('hasStoredBranding', () => {
  it('should be false when nothing is stored', () => {
    expect(hasStoredBranding(mockEmptyBrandingSettings())).toBe(false);
    expect(hasStoredBranding(mockEmptyBrandingSettings('7'))).toBe(false);
  });

  it('should be true for one text value or one file', () => {
    const empty = mockEmptyBrandingSettings('7');
    BRANDING_TEXT_FIELDS.forEach((field) =>
      expect(hasStoredBranding({ ...empty, [field]: 'Example' })).toBe(true),
    );
    expect(hasStoredBranding({ ...empty, files: mockBrandingSettings().files })).toBe(true);
  });

  it('should be true for a refused brand without a value the page can show', () => {
    expect(
      hasStoredBranding({
        ...mockEmptyBrandingSettings('7'),
        status: { state: 'Invalid', message: 'the stored branding has an entry' },
      }),
    ).toBe(true);
  });
});

describe('getPortalNamePlaceholder', () => {
  it('should show the product name of the build when nothing is set', () => {
    expect(getPortalNamePlaceholder(formValues({ productName: ' ' }))).toBe(PRODUCT_IDENTITY_NAME);
  });

  it('should show the entered product name', () => {
    expect(getPortalNamePlaceholder(formValues({ productName: ' Example ' }))).toBe('Example');
  });
});

describe('buildBrandingFormData', () => {
  it('should send every text value as it is stored, and nothing about files that did not change', () => {
    const formData = buildBrandingFormData(
      { productName: ' Example ', portalName: '', aboutText: 'One\r\nTwo\n' },
      NO_FILE_CHANGES,
    );
    expect(Object.fromEntries(formData.entries())).toStrictEqual({
      productName: 'Example',
      portalName: '',
      aboutText: 'One\nTwo',
    });
  });
});

describe('toBrandingRefusal', () => {
  it.each([
    [
      'productName: must not contain <, > or control characters',
      'productName',
      'Product name must not contain <, > or control characters.',
    ],
    [
      'portalName: must be at most 64 characters',
      'portalName',
      'Portal name must be at most 64 characters.',
    ],
    [
      'aboutText: the value is larger than 8 KiB',
      'aboutText',
      'About text: the value is larger than 8 KiB.',
    ],
    [
      'logoDark: the file is not a PNG image',
      'logoDark',
      'Dashboard dark logo image: the file is not a PNG image.',
    ],
  ])('should show "%s" on the field %s', (message, field, expected) => {
    expect(toBrandingRefusal(new BrandingApiError(message, 400))).toStrictEqual({
      field,
      message: expected,
      isConflict: false,
    });
  });

  it.each([
    ['remove: the value is not a file slot', 'Remove: the value is not a file slot.'],
    ['constructor: must not be read', 'Constructor: must not be read.'],
    [
      'the form has a field that is not a branding setting',
      'The form has a field that is not a branding setting.',
    ],
  ])('should name no field for "%s"', (message, expected) => {
    expect(toBrandingRefusal(new BrandingApiError(message, 400))).toStrictEqual({
      message: expected,
      isConflict: false,
    });
  });

  it('should recognize a conflict', () => {
    expect(toBrandingRefusal(new BrandingApiError('changed; reload', 409))).toStrictEqual({
      message: 'Changed; reload.',
      isConflict: true,
    });
  });

  it('should describe anything else that was thrown', () => {
    expect(toBrandingRefusal('no answer')).toStrictEqual({
      message: 'No answer.',
      isConflict: false,
    });
  });
});
