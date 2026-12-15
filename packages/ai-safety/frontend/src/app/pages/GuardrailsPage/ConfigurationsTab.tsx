import React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  SearchInput,
  Spinner,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
  MenuToggle,
} from '@patternfly/react-core';
import { RhUiEllipsisVerticalFillIcon, UploadIcon } from '@patternfly/react-icons';
import { ActionsColumn, Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { DashboardEmptyTableView } from '@odh-dashboard/ui-core';
import { guardrailsServerDetailRoute } from '~/app/utilities/routes';
import { formatDate, getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailConfiguration } from '~/app/types';
import { useGuardrailsAccessContext } from '~/app/context/GuardrailsAccessContext';

type ConfigurationsTabProps = {
  namespace: string;
  configurations: GuardrailConfiguration[];
  configurationsLoaded: boolean;
  configurationsError?: Error;
  onUpload: () => void;
  onSelect: (configuration: GuardrailConfiguration | null) => void;
  onEdit: (configuration: GuardrailConfiguration) => void;
  onAttach: (configuration: GuardrailConfiguration) => void;
  onDelete: (configuration: GuardrailConfiguration) => void;
};

type ConfigurationsTableRowProps = {
  config: GuardrailConfiguration;
  namespace: string;
  onSelect: (configuration: GuardrailConfiguration | null) => void;
  onEdit: (configuration: GuardrailConfiguration) => void;
  onAttach: (configuration: GuardrailConfiguration) => void;
  onDelete: (configuration: GuardrailConfiguration) => void;
};

// Row actions are deliberately not permission-gated: the modals they open
// run the name-aware review for the specific configuration and tell the
// user there when the action is not permitted — including users whose
// grants are scoped to exactly this resource's name.
const ConfigurationsTableRow: React.FC<ConfigurationsTableRowProps> = ({
  config,
  namespace,
  onSelect,
  onEdit,
  onAttach,
  onDelete,
}) => (
  <Tr
    onRowClick={(event) => {
      // Keyboard activation must originate from the row itself:
      // key events from descendants bubble here and would open
      // the detail page on top of whatever the descendant does.
      if (event?.type === 'keydown' && event.target !== event.currentTarget) {
        return;
      }
      const clickedInteractiveDescendant =
        event?.target instanceof Element && !!event.target.closest('a, button, input, label');
      if (!clickedInteractiveDescendant) {
        onSelect(config);
      }
    }}
    isClickable
    data-testid={`guardrails-configuration-row-${config.name}`}
  >
    <Td dataLabel="Configuration">
      <div>
        <b>{config.name}</b>
      </div>
      {config.description && (
        <div
          className="pf-v6-u-font-size-sm pf-v6-u-color-200"
          data-testid={`guardrails-configuration-description-${config.name}`}
        >
          {config.description}
        </div>
      )}
    </Td>
    <Td dataLabel="Template">
      {config.templateName ? getTemplateDisplayName(config.templateName) : '—'}
    </Td>
    <Td dataLabel="Guard actions">
      <span data-testid={`guardrails-configuration-guard-actions-${config.name}`}>
        {config.actions && config.actions.length > 0 ? config.actions.join(', ') : '—'}
      </span>
    </Td>
    <Td dataLabel="Applied to">
      <span data-testid={`guardrails-configuration-locations-${config.name}`}>
        {config.locations && config.locations.length > 0 ? config.locations.join(', ') : '—'}
      </span>
    </Td>
    <Td dataLabel="Attached to">
      {config.attachmentsUnavailable ? (
        <span
          className="pf-v6-u-color-200"
          title="You do not have permission to list guardrails servers in this project."
        >
          Unknown
        </span>
      ) : config.attachedServers && config.attachedServers.length > 0 ? (
        config.attachedServers.map((server, index) => (
          <React.Fragment key={server}>
            {index > 0 && ', '}
            <Link
              to={guardrailsServerDetailRoute(server, namespace)}
              data-testid={`guardrails-configuration-server-link-${config.name}-${server}`}
            >
              {server}
            </Link>
          </React.Fragment>
        ))
      ) : (
        <span className="pf-v6-u-color-200">Not attached</span>
      )}
    </Td>
    <Td dataLabel="Created">{formatDate(config.createdAt)}</Td>
    <Td isActionCell>
      <ActionsColumn
        items={[
          {
            title: <span data-testid={`guardrails-configuration-edit-${config.name}`}>Edit</span>,
            onClick: () => onEdit(config),
          },
          {
            title: (
              <span data-testid={`guardrails-configuration-attach-${config.name}`}>
                Attach to server
              </span>
            ),
            onClick: () => onAttach(config),
          },
          {
            title: (
              <span data-testid={`guardrails-configuration-delete-${config.name}`}>Delete</span>
            ),
            onClick: () => onDelete(config),
          },
        ]}
        actionsToggle={({ toggleRef, onToggle, isOpen }) => (
          <MenuToggle
            ref={toggleRef}
            aria-label={`${config.name} actions`}
            onClick={(event) => onToggle(event)}
            isExpanded={isOpen}
            variant="plain"
            icon={<RhUiEllipsisVerticalFillIcon />}
            data-testid={`guardrails-configuration-guard-actions-${config.name}`}
          />
        )}
      />
    </Td>
  </Tr>
);

const ConfigurationsTab: React.FC<ConfigurationsTabProps> = ({
  namespace,
  configurations,
  configurationsLoaded,
  configurationsError,
  onUpload,
  onSelect,
  onEdit,
  onAttach,
  onDelete,
}) => {
  const [query, setQuery] = React.useState('');

  // The tab is gated by the namespace-scoped reviews the provider fired
  // when the Guardrails page loaded: a denied user sees a clear denial
  // instead of a request that fails, and the create control is gated by
  // the create permission. The provider re-fires on project change.
  const {
    canListConfigurations: canList,
    canCreateConfigurations: canCreate,
    loaded,
  } = useGuardrailsAccessContext();
  const listAccessLoaded = loaded;
  const createAccessLoaded = loaded;

  const filteredConfigurations = React.useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return configurations;
    }
    return configurations.filter((config) =>
      `${config.name} ${config.description ?? ''} ${(config.attachedServers ?? []).join(' ')}`
        .toLowerCase()
        .includes(trimmed),
    );
  }, [configurations, query]);

  if (configurationsError) {
    return (
      <Alert variant="danger" title="Failed to load guardrail configurations" isInline>
        {configurationsError.message}
      </Alert>
    );
  }

  if (listAccessLoaded && !canList) {
    return (
      <Alert
        variant="warning"
        title="Access denied"
        isInline
        data-testid="guardrails-configurations-access-denied"
      >
        You do not have permission to list guardrail configurations in this project.
      </Alert>
    );
  }

  if (!listAccessLoaded || !configurationsLoaded) {
    return (
      <Bullseye data-testid="guardrails-configurations-loading">
        <Spinner />
      </Bullseye>
    );
  }

  const createDisabled = createAccessLoaded && !canCreate;

  return (
    <>
      <Toolbar data-testid="guardrails-configurations-toolbar">
        <ToolbarContent>
          <ToolbarItem>
            <SearchInput
              aria-label="Search guardrail configurations"
              placeholder="Search configurations"
              value={query}
              onChange={(_event, value) => setQuery(value)}
              onClear={() => setQuery('')}
              data-testid="guardrails-configurations-search"
            />
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<UploadIcon />}
              onClick={onUpload}
              isDisabled={createDisabled}
              title={
                createDisabled
                  ? 'You do not have permission to create configurations in this project.'
                  : undefined
              }
              data-testid="guardrails-configurations-upload-button"
            >
              Create configuration
            </Button>
          </ToolbarItem>
        </ToolbarContent>
      </Toolbar>
      <Table aria-label="Guardrail configurations" data-testid="guardrails-configurations-table">
        <Thead>
          <Tr>
            <Th width={20}>Configuration</Th>
            <Th width={10}>Template</Th>
            <Th width={10}>Guard actions</Th>
            <Th width={10}>Applied to</Th>
            <Th width={20}>Attached to</Th>
            <Th width={15}>Created</Th>
            <Th width={15}>Actions</Th>
          </Tr>
        </Thead>
        <Tbody>
          {filteredConfigurations.map((config: GuardrailConfiguration) => (
            <ConfigurationsTableRow
              key={config.name}
              config={config}
              namespace={namespace}
              onSelect={onSelect}
              onEdit={onEdit}
              onAttach={onAttach}
              onDelete={onDelete}
            />
          ))}
          {filteredConfigurations.length === 0 && (
            <Tr>
              <Td colSpan={7}>
                <div data-testid="guardrails-configurations-empty">
                  <DashboardEmptyTableView
                    onClearFilters={() => setQuery('')}
                    titleText={
                      configurations.length === 0
                        ? 'No guardrail configurations'
                        : 'No configurations match the search query.'
                    }
                    bodyText={
                      configurations.length === 0
                        ? 'Create a configuration from YAML, or add one from the catalog.'
                        : 'Adjust the search to find your configurations.'
                    }
                    showClearFilters={configurations.length > 0}
                    clearFiltersText="Clear search"
                  />
                </div>
              </Td>
            </Tr>
          )}
        </Tbody>
      </Table>
    </>
  );
};

export default ConfigurationsTab;
