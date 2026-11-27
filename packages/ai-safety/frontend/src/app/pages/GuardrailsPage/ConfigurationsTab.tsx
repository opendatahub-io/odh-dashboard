import React from 'react';
import {
  Alert,
  Bullseye,
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  SearchInput,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import { SearchIcon, UploadIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { guardrailsServerDetailRoute } from '~/app/utilities/routes';
import { formatDate } from '~/app/utilities/guardrailsUtils';
import { GuardrailConfiguration } from '~/app/types';

type ConfigurationsTabProps = {
  namespace: string;
  configurations: GuardrailConfiguration[];
  configurationsLoaded: boolean;
  configurationsError?: Error;
  onUpload: () => void;
  onSelect: (configuration: GuardrailConfiguration | null) => void;
};

const ConfigurationsTab: React.FC<ConfigurationsTabProps> = ({
  namespace,
  configurations,
  configurationsLoaded,
  configurationsError,
  onUpload,
  onSelect,
}) => {
  const [query, setQuery] = React.useState('');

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

  if (!configurationsLoaded) {
    return (
      <Bullseye data-testid="guardrails-configurations-loading">
        <Spinner />
      </Bullseye>
    );
  }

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
            <Th width={30}>Configuration</Th>
            <Th width={15}>Guard actions</Th>
            <Th width={15}>Applied to</Th>
            <Th width={20}>Attached to</Th>
            <Th width={20}>Created</Th>
          </Tr>
        </Thead>
        <Tbody>
          {filteredConfigurations.map((config: GuardrailConfiguration) => (
            <Tr
              key={config.name}
              onRowClick={(event) => {
                const clickedInteractiveDescendant =
                  event?.target instanceof Element &&
                  !!event.target.closest('a, button, input, label');
                if (!clickedInteractiveDescendant) {
                  onSelect(config);
                }
              }}
              isClickable
              data-testid={`guardrails-configuration-row-${config.name}`}
            >
              <Td dataLabel="Configuration">
                <Title headingLevel="h4" size="md">
                  {config.name}
                </Title>
                {config.description && (
                  <span
                    className="pf-v6-u-font-size-sm pf-v6-u-color-200"
                    data-testid={`guardrails-configuration-description-${config.name}`}
                  >
                    {config.description}
                  </span>
                )}
              </Td>
              <Td dataLabel="Guard actions">
                <span data-testid={`guardrails-configuration-actions-${config.name}`}>
                  {config.actions && config.actions.length > 0 ? config.actions.join(', ') : '—'}
                </span>
              </Td>
              <Td dataLabel="Applied to">
                <span data-testid={`guardrails-configuration-locations-${config.name}`}>
                  {config.locations && config.locations.length > 0
                    ? config.locations.join(', ')
                    : '—'}
                </span>
              </Td>
              <Td dataLabel="Attached to">
                {config.attachedServers && config.attachedServers.length > 0 ? (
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
            </Tr>
          ))}
          {filteredConfigurations.length === 0 && (
            <Tr>
              <Td colSpan={5}>
                <EmptyState
                  variant={EmptyStateVariant.sm}
                  icon={SearchIcon}
                  data-testid="guardrails-configurations-empty"
                >
                  <Title headingLevel="h3" size="lg">
                    {configurations.length === 0
                      ? 'No guardrail configurations'
                      : 'No configurations match the search query.'}
                  </Title>
                  <EmptyStateBody>
                    {configurations.length === 0
                      ? 'Create a configuration from YAML, or add one from the catalog.'
                      : 'Adjust the search to find your configurations.'}
                  </EmptyStateBody>
                </EmptyState>
              </Td>
            </Tr>
          )}
        </Tbody>
      </Table>
    </>
  );
};

export default ConfigurationsTab;
