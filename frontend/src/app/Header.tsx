import React from 'react';
import {
  Brand,
  Masthead,
  MastheadLogo,
  MastheadContent,
  MastheadMain,
  MastheadToggle,
  MastheadBrand,
  PageToggleButton,
} from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { PAGE_BRANDING } from '@odh-dashboard/ui-core/utilities/branding';
import { ODH_PRODUCT_NAME } from '#~/utilities/const';
import { useUser } from '#~/redux/selectors';

import { FeatureFlagLauncherProps } from '#~/app/featureFlags/FeatureFlagLauncher';
import HeaderTools from './HeaderTools';
import useDashboardLogo from './useDashboardLogo';

type HeaderProps = {
  onNotificationsClick: () => void;
};

type Props = HeaderProps & FeatureFlagLauncherProps;

const MastheadBranchComponent: React.FC<React.ComponentProps<typeof Link>> = (props) => (
  <Link {...props} to="/" />
);

const Header: React.FC<Props> = (props) => {
  const { isAllowed } = useUser();
  const { logoSrc, onLogoError } = useDashboardLogo();
  return (
    <Masthead role="banner" aria-label="page masthead">
      <MastheadMain>
        {isAllowed && (
          <MastheadToggle>
            <PageToggleButton
              id="page-nav-toggle"
              variant="plain"
              aria-label="Dashboard navigation"
              isHamburgerButton
            />
          </MastheadToggle>
        )}
        <MastheadBrand>
          <MastheadLogo component={MastheadBranchComponent}>
            <Brand
              className="odh-dashboard__brand"
              data-testid="masthead-brand-logo"
              src={logoSrc}
              onError={onLogoError}
              alt={PAGE_BRANDING?.logoAltText ?? ODH_PRODUCT_NAME}
            />
          </MastheadLogo>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <HeaderTools {...props} logoSrc={logoSrc} />
      </MastheadContent>
    </Masthead>
  );
};

export default Header;
