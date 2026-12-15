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
import { getDeploymentStatus } from '~/app/utilities/guardrailsUtils';
import { GuardrailServer } from '~/app/types';
import { useGuardrailsAccessContext } from '~/app/context/GuardrailsAccessContext';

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

type ServersTableRowProps = {
  server: GuardrailServer;
  onSelect: (name: string | null) => void;
  onDelete: (server: GuardrailServer) => void;
  onAddConfiguration: (serverName: string) => void;
};

// Row actions are deliberately not permission-gated: the modals they open
// run the name-aware review for the specific server and tell the user
// there when the action is not permitted — including users whose grants
// are scoped to exactly this resource's name.
const ServersTableRow: React.FC<ServersTableRowProps> = ({
  server,
  onSelect,
  onDelete,
  onAddConfiguration,
}) => (
  <Tr
    onRowClick={(event) => {
      // Keyboard activation must originate from the row itself:
      // key events from descendants bubble here and would open
      // the detail page on top of whatever the descendant does.
      if (event?.type === 'keydown' && event.target !== event.currentTarget) {
        return;
      }
      // Ignore clicks that propagate up from the actions menu and
      // other interactive descendants — they have their own handlers.
      const clickedInteractiveDescendant =
        event?.target instanceof Element && !!event.target.closest('a, button, input, label');
      if (!clickedInteractiveDescendant) {
        onSelect(server.name);
      }
    }}
    isClickable
    data-testid={`guardrails-server-row-${server.name}`}
  >
    <Td dataLabel="Name">
      <Button
        variant="link"
        isInline
        onClick={() => onSelect(server.name)}
        data-testid={`guardrails-server-name-${server.name}`}
      >
        {server.name}
      </Button>
    </Td>
    <Td dataLabel="Usage">
      <span data-testid={`guardrails-server-usage-${server.name}`}>
        {server.integrationMode === 'direct'
          ? 'Direct'
          : server.integrationMode === 'gateway'
            ? 'AI Gateway'
            : '—'}
      </span>
    </Td>
    <Td dataLabel="Status">
      <StatusLabel server={server} />
    </Td>
    <Td dataLabel="Configurations">
      {server.configs.length > 0 ? (
        <span data-testid={`guardrails-server-configs-text-${server.name}`}>
          {server.configs
            .map(
              (config) =>
                `${config.configId}${config.default ? ' (default)' : ''}${
                  // Unresolvable sources are a permission matter, not a
                  // stale reference — do not render them as missing.
                  !config.found && !server.configSourcesUnavailable ? ' (missing)' : ''
                }`,
            )
            .join(', ')}
          {server.configSourcesUnavailable && (
            <span
              className="pf-v6-u-color-200"
              title="You do not have permission to read configurations in this project."
            >
              {' '}
              (details unknown)
            </span>
          )}
        </span>
      ) : (
        <span>—</span>
      )}
    </Td>
    <Td dataLabel="Inference model">
      <span data-testid={`guardrails-server-model-${server.name}`}>
        {server.configs.find((config) => config.default)?.mainModel ||
          (server.modelEnvWired ? 'Server-wide model' : '—')}
      </span>
    </Td>
    <Td dataLabel="AI asset endpoint">
      <span data-testid={`guardrails-server-endpoint-${server.name}`}>
        {server.endpoint ?? '—'}
      </span>
    </Td>
    <Td isActionCell>
      <ActionsColumn
        items={[
          // AI Gateway deployments are managed by the gateway;
          // configurations cannot be added after creation.
          ...(server.aiGatewayMode
            ? []
            : [
                {
                  title: (
                    <span data-testid={`guardrails-server-add-config-${server.name}`}>
                      Edit configurations
                    </span>
                  ),
                  onClick: () => onAddConfiguration(server.name),
                },
              ]),
          {
            title: (
              <span data-testid={`guardrails-server-delete-${server.name}`}>Delete server</span>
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
);

const ServersTab: React.FC<ServersTabProps> = ({
  onSelect,
  onDelete,
  onCreateServer,
  onAddConfiguration,
  servers,
  serversLoaded,
  serversError,
}) => {
  // The tab is gated by the namespace-scoped reviews the provider fired
  // when the Guardrails page loaded: a denied user sees a clear denial
  // instead of a request that fails, and the create controls are gated by
  // the create permission. The provider re-fires on project change.
  const {
    canListServers: canList,
    canCreateServers: canCreate,
    loaded,
  } = useGuardrailsAccessContext();
  const listAccessLoaded = loaded;
  const createAccessLoaded = loaded;

  // An initial request failure leaves loaded false; check the error first
  // so the user sees the failure (including permission denials) instead
  // of a spinner that never ends.
  if (serversError) {
    return (
      <Alert variant="danger" title="Failed to load guardrails servers" isInline>
        {serversError.message}
      </Alert>
    );
  }

  if (listAccessLoaded && !canList) {
    return (
      <Alert
        variant="warning"
        title="Access denied"
        isInline
        data-testid="guardrails-servers-access-denied"
      >
        You do not have permission to list guardrails servers in this project.
      </Alert>
    );
  }

  if (!listAccessLoaded || !serversLoaded) {
    return (
      <Bullseye data-testid="guardrails-servers-loading">
        <Spinner />
      </Bullseye>
    );
  }

  const createDisabled = createAccessLoaded && !canCreate;

  return (
    <>
      <Toolbar data-testid="guardrails-servers-toolbar">
        <ToolbarContent>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<PlusCircleIcon />}
              onClick={onCreateServer}
              isDisabled={createDisabled}
              title={
                createDisabled
                  ? 'You do not have permission to create guardrails servers in this project.'
                  : undefined
              }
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
            <Th width={15}>Name</Th>
            <Th width={10}>Usage</Th>
            <Th width={10}>Status</Th>
            <Th width={20}>Configurations</Th>
            <Th width={15}>Inference model</Th>
            <Th width={15}>AI asset endpoint</Th>
            <Th width={15}>Actions</Th>
          </Tr>
        </Thead>
        <Tbody>
          {servers.map((server: GuardrailServer) => (
            <ServersTableRow
              key={server.name}
              server={server}
              onSelect={onSelect}
              onDelete={onDelete}
              onAddConfiguration={onAddConfiguration}
            />
          ))}
          {servers.length === 0 && (
            <Tr>
              <Td colSpan={7}>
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
                        isDisabled={createDisabled}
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
