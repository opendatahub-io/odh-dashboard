import React from 'react';
import { Brand } from '@patternfly/react-core';
import { ShellDefaultLogo, useThemeContext } from '@odh-dashboard/base-distribution';
import { getBrandLogo, PAGE_BRANDING } from '@odh-dashboard/ui-core/utilities/branding';
import { ODH_PRODUCT_NAME } from '@odh-dashboard/ui-core/utilities/const';
import './PortalBrandLogo.scss';

/**
 * The portal's masthead logo for the current theme: the brand's, else the shell's default. A brand logo
 * that can't be loaded gives way to the default until the page is reloaded, not to the brand's logo for
 * the other theme, which can be invisible on this background.
 */
const PortalBrandLogo: React.FC = () => {
  const { theme } = useThemeContext();
  const [failedLogos, setFailedLogos] = React.useState<string[]>([]);
  const logo = getBrandLogo(PAGE_BRANDING, theme);

  if (!logo || failedLogos.includes(logo)) {
    // Without a brand alt text and name the default logo keeps its own alt text.
    return <ShellDefaultLogo alt={PAGE_BRANDING?.logoAltText ?? PAGE_BRANDING?.appName} />;
  }

  return (
    <Brand
      className="maas-portal__brand-logo"
      data-testid="masthead-brand-logo"
      src={logo}
      heights={{ default: '36px' }}
      onError={() => setFailedLogos((prev) => [...prev, logo])}
      alt={PAGE_BRANDING?.logoAltText ?? ODH_PRODUCT_NAME}
    />
  );
};

export default PortalBrandLogo;
