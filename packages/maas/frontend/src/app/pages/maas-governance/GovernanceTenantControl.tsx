import React from 'react';
import { Button, Content, Flex, FlexItem } from '@patternfly/react-core';
import { OutlinedBuildingIcon } from '@patternfly/react-icons';
import type { MaaSTenant } from '~/app/api/tenants';
import SwitchTenantModal from './SwitchTenantModal';

type GovernanceTenantControlProps = {
  enabled: boolean;
  tenants: MaaSTenant[];
  tenantsError?: Error;
  selectedTenant?: MaaSTenant;
  setSelectedTenant: (name: string) => void;
};

const GovernanceTenantControl: React.FC<GovernanceTenantControlProps> = ({
  enabled,
  tenants,
  tenantsError,
  selectedTenant,
  setSelectedTenant,
}) => {
  const [modalOpen, setModalOpen] = React.useState(false);

  if (!enabled || tenantsError) {
    return null;
  }
  if (tenants.length === 0) {
    return <Content component="p">You don&apos;t have access to any MaaS tenant</Content>;
  }
  const activeTenant = tenants.find((tenant) => tenant.name === selectedTenant?.name);
  if (!activeTenant) {
    return null;
  }

  return (
    <>
      <Flex>
        <FlexItem data-testid="active-maas-tenant">
          {tenants.length > 1 ? (
            <Button
              variant="secondary"
              icon={<OutlinedBuildingIcon />}
              onClick={() => setModalOpen(true)}
              data-testid="switch-tenant-button"
            >
              Tenant: {activeTenant.name}
            </Button>
          ) : (
            <Content component="p">Tenant: {activeTenant.name}</Content>
          )}
        </FlexItem>
      </Flex>
      {modalOpen && (
        <SwitchTenantModal
          tenants={tenants}
          selectedTenantName={activeTenant.name}
          onConfirm={(name) => {
            setSelectedTenant(name);
            setModalOpen(false);
          }}
          onClose={() => setModalOpen(false)}
        />
      )}
    </>
  );
};

export default GovernanceTenantControl;
