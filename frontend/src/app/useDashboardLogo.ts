import * as React from 'react';
import { getBrandLogo, PAGE_BRANDING } from '@odh-dashboard/ui-core/utilities/branding';
import { ODH_LOGO, ODH_LOGO_DARK } from '#~/utilities/const';
import { useThemeContext } from './ThemeContext';

/**
 * The dashboard's logo for the current theme: the brand's, else the build's. A brand with one logo uses
 * it in both themes. A brand logo that can't be loaded gives way to the build's logo until the page is
 * reloaded, not to the brand's logo for the other theme, which can be invisible on this background.
 */
const useDashboardLogo = (): { logoSrc: string; onLogoError: () => void } => {
  const { theme } = useThemeContext();
  const [failedLogos, setFailedLogos] = React.useState<string[]>([]);

  const brandLogo = getBrandLogo(PAGE_BRANDING, theme);
  const logoSrc =
    brandLogo && !failedLogos.includes(brandLogo)
      ? brandLogo
      : `${window.location.origin}/images/${theme === 'dark' ? ODH_LOGO_DARK : ODH_LOGO}`;

  const onLogoError = React.useCallback(
    () => setFailedLogos((prev) => [...prev, logoSrc]),
    [logoSrc],
  );

  return { logoSrc, onLogoError };
};

export default useDashboardLogo;
