import React from 'react';
import {
  Alert,
  Divider,
  Menu,
  MenuContent,
  MenuItem,
  MenuList,
  MenuSearch,
  MenuSearchInput,
  SearchInput,
  Spinner,
} from '@patternfly/react-core';
import { APIOptions, useFetchState } from 'mod-arch-core';
import { getConnections } from '~/app/api/dch';
import type { EmbeddableConnectionSelectorProps } from '~/types';

type ConnectionSelectorMenuProps = Pick<
  EmbeddableConnectionSelectorProps,
  'namespace' | 'selectedConnectionId' | 'onSelect'
>;

const ConnectionSelectorMenu: React.FC<ConnectionSelectorMenuProps> = ({
  namespace,
  selectedConnectionId,
  onSelect,
}) => {
  const [search, setSearch] = React.useState('');
  const fetchConnections = React.useCallback(
    (opts: APIOptions) => getConnections('')(opts, namespace),
    [namespace],
  );
  const [connections, loaded, error] = useFetchState(fetchConnections, []);
  const filteredConnections = connections.filter((connection) =>
    connection.resource.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <Menu
      aria-label="Connections"
      role="listbox"
      selected={selectedConnectionId}
      data-testid="connection-selector-menu"
      onSelect={(_event, id) => {
        const connection = connections.find((item) => item.metadata.id === id);
        if (connection) {
          onSelect?.(connection, namespace);
        }
      }}
    >
      <MenuSearch>
        <MenuSearchInput>
          <SearchInput
            aria-label="Search connections"
            placeholder="Search connections"
            value={search}
            onChange={(_event, value) => setSearch(value)}
            onClear={() => setSearch('')}
            data-testid="connection-selector-search"
          />
        </MenuSearchInput>
      </MenuSearch>
      <Divider />
      <MenuContent>
        {error ? (
          <Alert variant="danger" isInline title="Unable to load connections">
            {error.message}
          </Alert>
        ) : (
          <MenuList aria-label="Connections">
            {!loaded ? (
              <MenuItem isDisabled>
                <Spinner size="sm" aria-label="Loading connections" />
              </MenuItem>
            ) : filteredConnections.length === 0 ? (
              <MenuItem isDisabled>
                {connections.length === 0 ? 'No connections available' : 'No connections found'}
              </MenuItem>
            ) : (
              filteredConnections.map((connection) => (
                <MenuItem
                  key={connection.metadata.id}
                  itemId={connection.metadata.id}
                  data-testid={`connection-selector-item-${connection.metadata.id}`}
                >
                  {connection.resource.name}
                </MenuItem>
              ))
            )}
          </MenuList>
        )}
      </MenuContent>
    </Menu>
  );
};

export default ConnectionSelectorMenu;
