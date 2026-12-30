import * as React from 'react';
import { getBrandLogo, PAGE_BRANDING } from '@odh-dashboard/ui-core/utilities/branding';
import { ODH_LOGO, ODH_LOGO_DARK } from '#~/utilities/const';
import { useThemeContext } from './ThemeContext';

/**
 * The dashboard's logo for the current theme: the brand's, else the brand's other logo, else the build's.
 * A brand logo that can't be loaded is skipped until the page is reloaded.
 */
const useDashboardLogo = (): { logoSrc: string; onLogoError: () => void } => {
  const { theme } = useThemeContext();
  const [failedLogos, setFailedLogos] = React.useState<string[]>([]);
  const isDark = theme === 'dark';

  const logoSrc =
    [
      getBrandLogo(PAGE_BRANDING, theme),
      getBrandLogo(PAGE_BRANDING, isDark ? 'light' : 'dark'),
    ].find((logo) => logo && !failedLogos.includes(logo)) ??
    `${window.location.origin}/images/${isDark ? ODH_LOGO_DARK : ODH_LOGO}`;

  return { logoSrc, onLogoError: () => setFailedLogos((prev) => [...prev, logoSrc]) };
};

export default useDashboardLogo;
