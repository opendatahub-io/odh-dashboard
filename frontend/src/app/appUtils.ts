import { getBrandLogo, PAGE_BRANDING } from '@odh-dashboard/ui-core/utilities/branding';
import { DEV_MODE, ODH_LOGO, ODH_LOGO_DARK } from '#~/utilities/const';

export const logout = (): void => {
  if (DEV_MODE) {
    /* eslint-disable-next-line no-console */
    console.log('you have been logged out in dev mode');
    window.location.reload();
    return;
  }
  window.location.href = '/oauth2/sign_out';
};

/** The dashboard's logo for the theme: the brand's when the page has one, else the build's. */
export const getDashboardLogoSrc = (theme: string): string =>
  getBrandLogo(PAGE_BRANDING, theme) ??
  `${window.location.origin}/images/${theme !== 'dark' ? ODH_LOGO : ODH_LOGO_DARK}`;
