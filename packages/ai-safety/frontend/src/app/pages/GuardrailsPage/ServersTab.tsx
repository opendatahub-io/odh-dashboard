import React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateActions,
  EmptyStateVariant,
  Label,
  MenuToggle,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { PlusCircleIcon, RhUiEllipsisVerticalFillIcon } from '@patternfly/react-icons';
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
  onCreateServer: () => void;
  onAddConfiguration: (serverName: string) => void;
  servers: GuardrailServer[];
  serversLoaded: boolean;
  serversError?: Error;
};

const ServersTab: React.FC<ServersTabProps> = ({
  onSelect,
  onDelete,
  onCreateServer,
  onAddConfiguration,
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
    <>
      <Toolbar data-testid="guardrails-servers-toolbar">
        <ToolbarContent>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<PlusCircleIcon />}
              onClick={onCreateServer}
              data-testid="guardrails-servers-create-button"
            >
              Create server
            </Button>
          </ToolbarItem>
        </ToolbarContent>
      </Toolbar>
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
                        <span data-testid={`guardrails-server-add-config-${server.name}`}>
                          Add configuration
                        </span>
                      ),
                      onClick: () => onAddConfiguration(server.name),
                    },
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
                <EmptyState variant={EmptyStateVariant.sm} data-testid="guardrails-servers-empty">
                  <Title headingLevel="h3" size="lg">
                    No guardrails servers
                  </Title>
                  <EmptyStateBody>
                    A guardrails server hosts one or more configurations and exposes them at an
                    endpoint. Create one by attaching a configuration.
                  </EmptyStateBody>
                  <EmptyStateFooter>
                    <EmptyStateActions>
                      <Button
                        variant="secondary"
                        onClick={onCreateServer}
                        data-testid="guardrails-servers-empty-create-button"
                      >
                        Create server
                      </Button>
                    </EmptyStateActions>
                  </EmptyStateFooter>
                </EmptyState>
              </Td>
            </Tr>
          )}
        </Tbody>
      </Table>
    </>
  );
};

export default ServersTab;
