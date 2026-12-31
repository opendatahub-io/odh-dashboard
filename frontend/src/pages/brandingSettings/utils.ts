import { BrandingApiError } from '#~/services/brandingSettingsService';
import { PRODUCT_IDENTITY_NAME } from '#~/utilities/const';
import {
  BRANDING_ABOUT_MAX_LENGTH,
  BRANDING_FIELD_LABELS,
  BRANDING_NAME_MAX_LENGTH,
  BRANDING_TEXT_FIELDS,
} from './const';
import type {
  BrandingFileChanges,
  BrandingFormErrors,
  BrandingFormValues,
  BrandingRefusal,
  BrandingSettings,
  BrandingSlot,
  BrandingTextField,
} from './types';

// The checks below follow distributions/core-bff/bff/internal/branding/text.go, which decides.

/** Format characters and line separators core-bff refuses; names in some scripts need the other six. */
const HIDDEN_FORMATTING = /(?![\u00AD\u061C\u200C-\u200F])[\p{Cf}\u2028\u2029]/u;
const NAME_REFUSED = /[<>\p{Cc}]/u;
const ABOUT_REFUSED = /(?![\n\t])\p{Cc}/u;

/** Go counts U+0085 as white space, JavaScript does not. */
const WHITE_SPACE = /[\s\u0085]/;

/** Not a pattern that ends in `+$`: its time grows with the square of a run of inner white space. */
const trimEnd = (value: string): string => {
  let end = value.length;
  while (end > 0 && WHITE_SPACE.test(value[end - 1])) {
    end--;
  }
  return value.slice(0, end);
};

/** Any character that shows something. A name without one, such as a lone direction mark, is not set. */
const VISIBLE = /[^\s\u0085\p{Default_Ignorable_Code_Point}]/u;

const trimName = (value: string): string =>
  VISIBLE.test(value) ? trimEnd(value).replace(/^[\s\u0085]+/, '') : '';

const normalizeAboutText = (value: string): string => trimEnd(value.replace(/\r\n/g, '\n'));

/** Counts Unicode code points, as core-bff does. */
const countCharacters = (value: string): number => Array.from(value).length;

export const formatCount = (count: number): string => count.toLocaleString('en-US');

export const getAboutTextLength = (value: string): number =>
  countCharacters(normalizeAboutText(value));

const checkName = (value: string): string | undefined => {
  const name = trimName(value);
  if (HIDDEN_FORMATTING.test(value) || NAME_REFUSED.test(name)) {
    return 'must not contain <, > or control characters';
  }
  if (countCharacters(name) > BRANDING_NAME_MAX_LENGTH) {
    return `must be at most ${BRANDING_NAME_MAX_LENGTH} characters`;
  }
  return undefined;
};

const checkAboutText = (value: string): string | undefined => {
  if (getAboutTextLength(value) > BRANDING_ABOUT_MAX_LENGTH) {
    return `must be at most ${formatCount(BRANDING_ABOUT_MAX_LENGTH)} characters`;
  }
  if (HIDDEN_FORMATTING.test(value) || ABOUT_REFUSED.test(normalizeAboutText(value))) {
    return 'must not contain control characters other than newline and tab';
  }
  return undefined;
};

const toSentence = (text: string): string => {
  const sentence = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
};

export const withLabel = (label: string, reason: string): string =>
  toSentence(`${label}${reason.startsWith('must ') ? '' : ':'} ${reason}`);

const isBrandingField = (name: string): name is BrandingTextField | BrandingSlot =>
  Object.hasOwn(BRANDING_FIELD_LABELS, name);

const isTextField = (name: string): name is BrandingTextField =>
  BRANDING_TEXT_FIELDS.some((field) => field === name);

/**
 * A failed request in words for the page. core-bff starts a message about a field with its API name,
 * such as `logoLight: `; the page shows the label instead. `getFileLabel` gives the label
 * of an upload.
 */
export const toBrandingRefusal = (
  error: unknown,
  getFileLabel = (slot: BrandingSlot): string => BRANDING_FIELD_LABELS[slot],
): BrandingRefusal => {
  const message = error instanceof Error ? error.message : String(error);
  const status = error instanceof BrandingApiError ? error.status : undefined;
  const [, name = '', reason = ''] = /^([A-Za-z]+): ([\s\S]+)$/.exec(message) ?? [];
  const isConflict = status === 409;
  if (!isBrandingField(name)) {
    return { message: toSentence(message), isConflict };
  }
  return {
    ...(status === 400 ? { field: name } : {}),
    message: withLabel(
      isTextField(name) ? BRANDING_FIELD_LABELS[name] : getFileLabel(name),
      reason,
    ),
    isConflict,
  };
};

export const validateBrandingForm = (values: BrandingFormValues): BrandingFormErrors => {
  const errors: BrandingFormErrors = {};
  BRANDING_TEXT_FIELDS.forEach((field) => {
    const reason = field === 'aboutText' ? checkAboutText(values[field]) : checkName(values[field]);
    if (reason) {
      errors[field] = withLabel(BRANDING_FIELD_LABELS[field], reason);
    }
  });
  return errors;
};

export const getBrandingFormValues = (settings: BrandingSettings): BrandingFormValues => ({
  productName: settings.productName,
  portalName: settings.portalName,
  aboutText: settings.aboutText,
});

/** A value as core-bff stores it. */
const normalizeValue = (field: BrandingTextField, value: string): string =>
  field === 'aboutText' ? normalizeAboutText(value) : trimName(value);

/**
 * Whether the fields differ from the stored values. White space core-bff drops is no change. When it
 * refuses the entered or the stored value, every difference is one: the admin can then discard the
 * first and repair the second.
 */
export const isBrandingFormDirty = (
  values: BrandingFormValues,
  stored: BrandingSettings,
): boolean => {
  const errors = { ...validateBrandingForm(stored), ...validateBrandingForm(values) };
  return BRANDING_TEXT_FIELDS.some(
    (field) =>
      normalizeValue(field, values[field]) !== normalizeValue(field, stored[field]) ||
      (!!errors[field] && values[field] !== stored[field]),
  );
};

/** Whether a reset has anything to clear. A refused brand may hold only keys the page cannot show. */
export const hasStoredBranding = (stored: BrandingSettings): boolean =>
  BRANDING_TEXT_FIELDS.some((field) => stored[field] !== '') ||
  Object.keys(stored.files).length > 0 ||
  stored.status.state === 'Invalid';

/**
 * The placeholder of the portal name: the product name, else the build's name. With both names empty the
 * portal really keeps its own title.
 */
export const getPortalNamePlaceholder = (values: BrandingFormValues): string =>
  trimName(values.productName) || PRODUCT_IDENTITY_NAME;

/** The form of a save: every text setting, and the changed files. A slot it does not name keeps its file. */
export const buildBrandingFormData = (
  values: BrandingFormValues,
  { uploads, removes }: BrandingFileChanges,
): FormData => {
  const formData = new FormData();
  BRANDING_TEXT_FIELDS.forEach((field) =>
    formData.append(field, normalizeValue(field, values[field])),
  );
  uploads.forEach(({ slot, file }) => formData.append(slot, file));
  removes.forEach((slot) => formData.append('remove', slot));
  return formData;
};

/** The element that takes focus: the text box, or the file name PatternFly's FileUpload shows. */
export const getBrandingFieldId = (field: BrandingTextField | BrandingSlot): string =>
  isTextField(field) ? `branding-${field}` : `branding-${field}-filename`;
