import React, { type FC } from 'react';
import UserMenu from '@odh-dashboard/ui-core/components/UserMenu';
import { useBootstrapState } from '../context/AppBootstrapProvider';

// The xKS authentication gateway serves this endpoint. Tilt reaches the BFF through a
// port-forward without the gateway, so Sign out leads to an unhandled route there.
export const SIGN_OUT_PATH = `/oauth2/sign_out?rd=${encodeURIComponent('/')}`;

const RhaiiUserMenu: FC = () => {
  const { userName } = useBootstrapState();

  return (
    <UserMenu
      userName={userName}
      onSignOut={() => {
        window.location.href = SIGN_OUT_PATH;
      }}
    />
  );
};

export default RhaiiUserMenu;
