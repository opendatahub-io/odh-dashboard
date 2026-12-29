import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import type { BrandingSlot, BrandingTextField } from './types';

/** The dashboard-admin check, the same one core-bff runs before every settings route. */
export const BRANDING_ACCESS_REVIEW: AccessReviewResourceAttributes = {
  group: 'services.platform.opendatahub.io',
  resource: 'auths',
  verb: 'patch',
  name: 'auth',
};

/** The product name of the build. A constant that can hold the brand's name would be wrong here. */
export const DEFAULT_PRODUCT_NAME = process.env.ODH_PRODUCT_NAME ?? '';

export const BRANDING_PAGE_TITLE = 'Branding';
export const BRANDING_PAGE_DESCRIPTION =
  'Customize the product name, logos, and browser icon. Any fields left blank will use default branding.';
export const BRANDING_LOAD_ERROR_TITLE = 'Unable to load the branding settings';

/** Takes focus when an action disables or removes the button that had it. */
export const BRANDING_TITLE_ID = 'branding-title';

/** The element a refusal moves focus to when no field can show it. */
export const BRANDING_SUMMARY_ID = 'branding-save-error';

/** Takes focus when a reset is refused: the button that had it was disabled meanwhile. */
export const BRANDING_RESET_ERROR_ID = 'branding-reset-error';

export const BRANDING_NAME_MAX_LENGTH = 64;
export const BRANDING_ABOUT_MAX_LENGTH = 1000;

/** Every text setting on the page: what is checked, compared and sent. */
export const BRANDING_TEXT_FIELDS: BrandingTextField[] = ['productName', 'aboutText', 'portalName'];

/** The file slots are here because a refusal can name a file that was stored with `oc`. */
export const BRANDING_FIELD_LABELS: Record<BrandingTextField | BrandingSlot, string> = {
  productName: 'Product name',
  portalName: 'Portal name',
  aboutText: 'About text',
  logoLight: 'Dashboard light logo image',
  logoDark: 'Dashboard dark logo image',
  favicon: 'Dashboard tab icon',
  portalLogoLight: 'Portal light logo image',
  portalLogoDark: 'Portal dark logo image',
  portalFavicon: 'Portal tab icon',
};
