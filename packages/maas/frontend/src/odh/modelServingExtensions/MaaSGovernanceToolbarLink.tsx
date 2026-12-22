import React from 'react';
import { Button, ToolbarItem } from '@patternfly/react-core';
import { Link } from 'react-router-dom';
import { useExtensions } from '@odh-dashboard/plugin-core';
import { isHrefNavItemExtension } from '@odh-dashboard/plugin-core/extension-points';
import { MAAS_GOVERNANCE_NAV_ID } from '~/odh/odhExtensions/odhExtensions';

const MaaSGovernanceToolbarLink: React.FC<{ hasMaaSModel: boolean }> = ({ hasMaaSModel }) => {
  const governanceNavItem = useExtensions(isHrefNavItemExtension).find(
    ({ properties }) => properties.id === MAAS_GOVERNANCE_NAV_ID,
  );
  if (!hasMaaSModel || !governanceNavItem) {
    return null;
  }

  return (
    <ToolbarItem>
      <Button
        data-testid="maas-governance-toolbar-link"
        variant="link"
        component={(props) => <Link {...props} to={governanceNavItem.properties.href} />}
      >
        Go to MaaS Governance
      </Button>
    </ToolbarItem>
  );
};

export default MaaSGovernanceToolbarLink;
