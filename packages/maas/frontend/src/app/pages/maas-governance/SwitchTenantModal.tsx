import React from 'react';
import {
  Button,
  Content,
  Flex,
  FlexItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { CheckIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Tr } from '@patternfly/react-table';
import type { MaaSTenant } from '~/app/api/tenants';

type SwitchTenantModalProps = {
  tenants: MaaSTenant[];
  selectedTenantName: string;
  onConfirm: (name: string) => void;
  onClose: () => void;
};

const SwitchTenantModal: React.FC<SwitchTenantModalProps> = ({
  tenants,
  selectedTenantName,
  onConfirm,
  onClose,
}) => {
  const [pendingTenantName, setPendingTenantName] = React.useState(selectedTenantName);

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="medium"
      aria-label="Tenant"
      data-testid="switch-tenant-modal"
    >
      <ModalHeader
        title="Tenant"
        description="Choose the tenant whose MaaS content you want to view."
      />
      <ModalBody>
        <Table aria-label="Tenants" data-testid="tenant-picker-table">
          <Tbody>
            {tenants.map((tenant) => {
              const selected = pendingTenantName === tenant.name;
              return (
                <Tr key={tenant.name} isRowSelected={selected}>
                  <Td>
                    <Button
                      variant="plain"
                      isBlock
                      aria-label={`Select tenant ${tenant.name}`}
                      aria-pressed={selected}
                      onClick={() => setPendingTenantName(tenant.name)}
                      data-testid={`tenant-choice-${tenant.name}`}
                    >
                      <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
                        <FlexItem>
                          <Stack>
                            <StackItem>
                              <strong>{tenant.name}</strong>
                            </StackItem>
                            <StackItem>
                              <Content component="small">
                                Gateway URL: {tenant.gateway.externalUrl || 'Not available'}
                              </Content>
                            </StackItem>
                            <StackItem>
                              <Content component="small">
                                Gateway name: {tenant.gateway.name}
                              </Content>
                            </StackItem>
                          </Stack>
                        </FlexItem>
                        {selected && (
                          <FlexItem>
                            <CheckIcon aria-hidden />
                          </FlexItem>
                        )}
                      </Flex>
                    </Button>
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="primary"
          onClick={() => onConfirm(pendingTenantName)}
          isDisabled={!tenants.some((tenant) => tenant.name === pendingTenantName)}
          data-testid="confirm-switch-tenant"
        >
          Select
        </Button>
        <Button variant="link" onClick={onClose} data-testid="cancel-switch-tenant">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default SwitchTenantModal;
