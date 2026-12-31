import React from 'react';
import {
  Alert,
  Divider,
  Flex,
  FlexItem,
  Menu,
  MenuContainer,
  MenuContent,
  MenuItem,
  MenuList,
  MenuSearch,
  MenuSearchInput,
  MenuToggle,
  SearchInput,
  Spinner,
  Switch,
  onToggleArrowKeydownDefault,
} from '@patternfly/react-core';
import { APIOptions, useFetchState } from 'mod-arch-core';
import { getConnections } from '~/app/api/dch';
import type { EmbeddableConnectionSelectorProps } from '~/types';

const LOCAL_FEATURE_FLAGS: Record<'GLOBAL_CONNECTIONS', boolean> = {
  GLOBAL_CONNECTIONS: true,
};

const menuMaxWidth = 'calc(100dvw - 2 * var(--pf-t--global--spacer--md))';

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
  const [isOpen, setIsOpen] = React.useState(false);
  const [showGlobal, setShowGlobal] = React.useState(false);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const fetchConnections = React.useCallback(
    (opts: APIOptions) =>
      getConnections('')(
        opts,
        namespace,
        LOCAL_FEATURE_FLAGS.GLOBAL_CONNECTIONS ? { global: showGlobal } : undefined,
      ),
    [namespace, showGlobal],
  );
  const [connections, loaded, error] = useFetchState(fetchConnections, []);
  const filteredConnections = connections.filter((connection) =>
    connection.resource.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selectedConnection = connections.find(
    (connection) => connection.metadata.id === selectedConnectionId,
  );

  React.useEffect(() => {
    if (isOpen) {
      searchRef.current?.focus();
    }
  }, [isOpen]);

  const closeMenu = () => {
    setIsOpen(false);
    setSearch('');
  };

  return (
    <MenuContainer
      isOpen={isOpen}
      menuRef={menuRef}
      toggleRef={toggleRef}
      onOpenChange={closeMenu}
      popperProps={{
        appendTo: 'inline',
        minWidth: `min(44rem, ${menuMaxWidth})`,
        maxWidth: menuMaxWidth,
        preventOverflow: true,
      }}
      toggle={
        <MenuToggle
          ref={toggleRef}
          isExpanded={isOpen}
          aria-haspopup="listbox"
          data-testid="connection-selector-toggle"
          onClick={() => {
            if (isOpen) {
              closeMenu();
            } else {
              setIsOpen(true);
            }
          }}
        >
          {selectedConnection?.resource.name ?? 'Select a connection'}
        </MenuToggle>
      }
      menu={
        <Menu
          ref={menuRef}
          aria-label="Connections"
          role="listbox"
          selected={selectedConnectionId}
          data-testid="connection-selector-menu"
          onSelect={(_event, id) => {
            const connection = connections.find((item) => item.metadata.id === id);
            if (connection) {
              closeMenu();
              toggleRef.current?.focus();
              onSelect?.(connection, namespace);
            }
          }}
        >
          <MenuSearch>
            <Flex alignItems={{ default: 'alignItemsCenter' }}>
              <FlexItem grow={{ default: 'grow' }}>
                <MenuSearchInput
                  onKeyDown={(event) => {
                    if (
                      LOCAL_FEATURE_FLAGS.GLOBAL_CONNECTIONS &&
                      event.key === 'Tab' &&
                      !event.shiftKey
                    ) {
                      event.stopPropagation();
                    }
                  }}
                >
                  <SearchInput
                    ref={searchRef}
                    aria-label="Search connections"
                    placeholder="Search connections"
                    value={search}
                    onChange={(_event, value) => setSearch(value)}
                    onClear={() => setSearch('')}
                    data-testid="connection-selector-search"
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.stopPropagation();
                        onToggleArrowKeydownDefault(event.nativeEvent, menuRef);
                      }
                    }}
                  />
                </MenuSearchInput>
              </FlexItem>
              {LOCAL_FEATURE_FLAGS.GLOBAL_CONNECTIONS && (
                <FlexItem>
                  <Switch
                    label="Show global"
                    isChecked={showGlobal}
                    onChange={(_event, checked) => setShowGlobal(checked)}
                    data-testid="connection-selector-show-global"
                    onKeyDown={(event) => {
                      if (event.key === 'Tab' && event.shiftKey) {
                        event.stopPropagation();
                      }
                    }}
                  />
                </FlexItem>
              )}
            </Flex>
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
      }
    />
  );
};

export default ConnectionSelectorMenu;
