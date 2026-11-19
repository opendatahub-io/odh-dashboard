import React from 'react';
import {
  Alert,
  Bullseye,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  Label,
  MenuToggle,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { SearchIcon, RhUiEllipsisVerticalFillIcon } from '@patternfly/react-icons';
import { ActionsColumn, Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { getDeploymentStatus, formatDate } from '~/app/utilities/guardrailsUtils';
import { GuardrailServer } from '~/app/types';

const StatusLabel: React.FC<{ server: GuardrailServer }> = ({ server }) => {
  const status = getDeploymentStatus(server);
  const color = status.isReady ? 'green' : status.isFailed ? 'red' : 'orange';
  return (
    <Label color={color} data-testid={`guardrails-server-status-${server.name}`}>
      {status.label}
    </Label>
  );
};

type ServersTabProps = {
  onSelect: (name: string | null) => void;
  onDelete: (server: GuardrailServer) => void;
  servers: GuardrailServer[];
  serversLoaded: boolean;
  serversError?: Error;
};

const ServersTab: React.FC<ServersTabProps> = ({
  onSelect,
  onDelete,
  servers,
  serversLoaded,
  serversError,
}) => {
  if (!serversLoaded) {
    return (
      <Bullseye data-testid="guardrails-servers-loading">
        <Spinner />
      </Bullseye>
    );
  }

  if (serversError) {
    return (
      <Alert variant="danger" title="Failed to load guardrails servers" isInline>
        {serversError.message}
      </Alert>
    );
  }

  return (
    <Table aria-label="Guardrails servers" data-testid="guardrails-servers-table">
      <Thead>
        <Tr>
          <Th width={25}>Server</Th>
          <Th width={10}>Status</Th>
          <Th width={40}>Guardrails</Th>
          <Th width={15}>Created</Th>
          <Th width={10}>Actions</Th>
        </Tr>
      </Thead>
      <Tbody>
        {servers.map((server: GuardrailServer) => (
          <Tr
            key={server.name}
            onRowClick={(event) => {
              // Ignore clicks that propagate up from the actions menu and
              // other interactive descendants — they have their own handlers.
              const clickedInteractiveDescendant =
                event?.target instanceof Element &&
                !!event.target.closest('a, button, input, label');
              if (!clickedInteractiveDescendant) {
                onSelect(server.name);
              }
            }}
            isClickable
            data-testid={`guardrails-server-row-${server.name}`}
          >
            <Td dataLabel="Server">
              <Title headingLevel="h4" size="md">
                {server.name}
              </Title>
              {server.endpoint && (
                <span className="pf-v6-u-font-size-sm pf-v6-u-color-200">{server.endpoint}</span>
              )}
            </Td>
            <Td dataLabel="Status">
              <StatusLabel server={server} />
            </Td>
            <Td dataLabel="Guardrails">
              {server.configs.length > 0 ? (
                server.configs.map((config) => (
                  <Label
                    key={config.configId}
                    color={config.found ? (config.default ? 'teal' : 'grey') : 'red'}
                    className="pf-v6-u-mr-xs"
                    data-testid={`guardrails-server-config-${server.name}-${config.configId}`}
                  >
                    {config.configId}
                    {config.default ? ' · default' : ''}
                    {!config.found ? ' · missing' : ''}
                  </Label>
                ))
              ) : (
                <span>—</span>
              )}
            </Td>
            <Td dataLabel="Created">{formatDate(server.createdAt)}</Td>
            <Td isActionCell>
              <ActionsColumn
                items={[
                  {
                    title: (
                      <span data-testid={`guardrails-server-delete-${server.name}`}>
                        Delete server
                      </span>
                    ),
                    onClick: () => onDelete(server),
                  },
                ]}
                actionsToggle={({ toggleRef, onToggle, isOpen }) => (
                  <MenuToggle
                    aria-label={`${server.name} actions`}
                    ref={toggleRef}
                    onClick={(event) => onToggle(event)}
                    isExpanded={isOpen}
                    variant="plain"
                    icon={<RhUiEllipsisVerticalFillIcon />}
                    data-testid={`guardrails-server-actions-${server.name}`}
                  />
                )}
              />
            </Td>
          </Tr>
        ))}
        {servers.length === 0 && (
          <Tr>
            <Td colSpan={5}>
              <EmptyState
                variant={EmptyStateVariant.sm}
                icon={SearchIcon}
                data-testid="guardrails-servers-empty"
              >
                <Title headingLevel="h3" size="lg">
                  No guardrails servers
                </Title>
                <EmptyStateBody>
                  Deploy a guardrail template to create a server in this namespace.
                </EmptyStateBody>
              </EmptyState>
            </Td>
          </Tr>
        )}
      </Tbody>
    </Table>
  );
};

export default ServersTab;
