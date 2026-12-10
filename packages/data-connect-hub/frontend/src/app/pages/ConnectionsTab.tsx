import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Badge,
  Button,
  Divider,
  Dropdown,
  DropdownItem,
  DropdownList,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  HelperText,
  HelperTextItem,
  Label,
  LabelGroup,
  MenuToggle,
  PageSection,
  SearchInput,
  Spinner,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
  ToolbarToggleGroup,
} from '@patternfly/react-core';
import { EllipsisVIcon, FilterIcon, InProgressIcon, SearchIcon } from '@patternfly/react-icons';
import { t_global_icon_color_status_info_default as InfoIconColor } from '@patternfly/react-tokens';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Link, useLocation } from 'react-router-dom';
import TruncatedText from '@odh-dashboard/ui-core/components/TruncatedText';
import UnauthorizedError from '@odh-dashboard/ui-core/components/UnauthorizedError';
import {
  createConnection,
  isConnectionAccessForbidden,
  updateConnection,
  verifyConnection,
} from '~/app/api/dch';
import ConnectionDeleteModal from '~/app/components/ConnectionDeleteModal';
import CreateConnectionButton from '~/app/components/CreateConnectionButton';
import CreateConnectionWizard from '~/app/components/CreateConnectionWizard';
import EditConnectionWizard from '~/app/components/EditConnectionWizard';
import { ConnectionTypeLabel } from '~/app/components/ConnectionType';
import { useConnections } from '~/app/hooks/useConnections';
import type { Connection } from '~/app/types';
import {
  DATA_CONNECT_HUB_EVENT_NAMES,
  fireDataConnectHubTrackEvent,
  getConnectionTypeProvider,
} from '~/app/utilities/tracking';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { getConnectionAccessTooltip } from '~/app/utilities/connectionAccess';
import {
  hasVerificationOutcome,
  isVerificationStale,
  isValidTimestamp,
  statusVariant,
} from '~/app/utilities/connectionStatus';
import emptyStateImage from '~/images/RHOAI-Noconnections-RGB.svg';

type ConnectionsTabProps = { namespace: string; isActive?: boolean };

export const synchronizeTypeSelection = (
  current: string[] | null,
  availableIds: string[],
): string[] | null => {
  if (current === null || current.length === 0) {
    return current;
  }
  const next = current.filter((id) => availableIds.includes(id));
  return next.length === current.length && next.every((id, index) => id === current[index])
    ? current
    : next;
};

const ConnectionsTab: React.FC<ConnectionsTabProps> = ({ namespace, isActive = true }) => {
  const trackEvent = useTrackEvent();
  const { search } = useLocation();
  const createAccess = useConnectionAccess(namespace, 'create');
  const { isAllowed: canVerifyConnection, loaded: verifyAccessLoaded } = createAccess;
  const { isAllowed: canDeleteConnection, loaded: deleteAccessLoaded } = useConnectionAccess(
    namespace,
    'delete',
  );
  const connectionTypesAccess = useConnectionAccess(namespace, 'get', 'data-connection-types');
  const { isAllowed: canReadTypes, loaded: typesAccessLoaded } = connectionTypesAccess;
  const { isAllowed: canUpdateConnection, loaded: updateAccessLoaded } = useConnectionAccess(
    namespace,
    'update',
  );
  const { isAllowed: canReadSecrets, loaded: secretsAccessLoaded } = useConnectionAccess(
    namespace,
    'get',
    'secrets',
  );
  const { isAllowed: canUpdateSecrets, loaded: updateSecretsAccessLoaded } = useConnectionAccess(
    namespace,
    'update',
    'secrets',
  );
  const isVerifyAccessDisabled = !canVerifyConnection || !verifyAccessLoaded;
  const isEditAccessLoaded =
    updateAccessLoaded && secretsAccessLoaded && updateSecretsAccessLoaded && typesAccessLoaded;
  const isEditAccessDisabled =
    !isEditAccessLoaded ||
    !canUpdateConnection ||
    !canReadSecrets ||
    !canUpdateSecrets ||
    !canReadTypes;
  const [connections, loaded, error, refresh] = useConnections(namespace, isActive, {
    resolveConnectionTypes: typesAccessLoaded && canReadTypes,
    enabled: typesAccessLoaded,
  });
  const [nameFilter, setNameFilter] = React.useState('');
  const [selectedTypes, setSelectedTypes] = React.useState<string[] | null>(null);
  const [typeOpen, setTypeOpen] = React.useState(false);
  const [actionsFor, setActionsFor] = React.useState<string>();
  const [verifying, setVerifying] = React.useState<Set<string>>(new Set());
  const [verificationErrors, setVerificationErrors] = React.useState<Map<string, Error>>(new Map());
  const [verificationResponses, setVerificationResponses] = React.useState<Set<string>>(new Set());
  const verifyingIdsRef = React.useRef<Set<string>>(new Set());
  const [verificationBaselines, setVerificationBaselines] = React.useState<
    Map<string, string | undefined>
  >(new Map());
  const [deleteTarget, setDeleteTarget] = React.useState<Connection>();
  const [editTarget, setEditTarget] = React.useState<Connection>();
  const [isCreateModalOpen, setIsCreateModalOpen] = React.useState(false);
  // Pass the latest connection for the edit target so the wizard sees upstream
  // changes (e.g. a rename committed by a failed save) after a refresh. The
  // wizard keeps its own session baseline separately.
  const editConnection = React.useMemo(
    () =>
      editTarget
        ? (connections.find((item) => item.metadata.id === editTarget.metadata.id) ?? editTarget)
        : undefined,
    [connections, editTarget],
  );
  const nameFilterTrackingTimerRef = React.useRef<number>();
  const [sortColumn, setSortColumn] = React.useState<'name' | 'type' | 'status'>('name');
  const [sortDirection, setSortDirection] = React.useState<'asc' | 'desc'>('asc');
  const trackListFilterApplied = React.useCallback(
    (filterType: 'type' | 'name') => {
      fireDataConnectHubTrackEvent(trackEvent, {
        eventName: DATA_CONNECT_HUB_EVENT_NAMES.listFilterApplied,
        properties: { filterType, project: namespace },
      });
    },
    [namespace, trackEvent],
  );
  React.useEffect(
    () => () => {
      if (nameFilterTrackingTimerRef.current !== undefined) {
        clearTimeout(nameFilterTrackingTimerRef.current);
      }
    },
    [],
  );
  const connectionTypesMap = new Map(
    connections.flatMap((connection) => {
      const connectionType = connection.resource.data_connection_type;
      return connectionType
        ? [[connection.resource.data_connection_type_id, connectionType] as const]
        : [];
    }),
  );
  const typeIds = React.useMemo(
    () =>
      Array.from(
        new Set(connections.map((connection) => connection.resource.data_connection_type_id)),
      ),
    [connections],
  );
  const selectedTypeIds = (selectedTypes ?? []).filter((typeId) => typeIds.includes(typeId));
  const hasTypeFilter = selectedTypeIds.length > 0;
  const filterTypes = hasTypeFilter ? selectedTypeIds : typeIds;
  React.useEffect(() => {
    setSelectedTypes((current) => synchronizeTypeSelection(current, typeIds));
  }, [typeIds]);

  const previousConnections = React.useRef(connections);
  React.useEffect(() => {
    if (previousConnections.current !== connections) {
      previousConnections.current = connections;
      setVerifying((current) => {
        const next = new Set(current);
        let changed = false;
        current.forEach((id) => {
          const connection = connections.find((item) => item.metadata.id === id);
          const baseline = verificationBaselines.get(id);
          if (
            verificationResponses.has(id) ||
            (connection?.status.updated_at && connection.status.updated_at !== baseline)
          ) {
            next.delete(id);
            verifyingIdsRef.current.delete(id);
            changed = true;
          }
        });
        return changed ? next : current;
      });
    }
  }, [connections, verificationBaselines, verificationResponses]);

  if (!namespace) {
    return null;
  }
  if (error) {
    if (isConnectionAccessForbidden(error)) {
      return <UnauthorizedError accessDomain="connections" />;
    }
    return (
      <PageSection isFilled hasBodyWrapper={false}>
        <EmptyState
          headingLevel="h2"
          titleText="Unable to load data connections"
          variant={EmptyStateVariant.lg}
        >
          <EmptyStateBody>{error.message}</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }
  if (!typesAccessLoaded || !loaded) {
    return (
      <PageSection isFilled hasBodyWrapper={false}>
        <EmptyState
          headingLevel="h2"
          titleText="Loading data connections"
          variant={EmptyStateVariant.lg}
        >
          <Spinner size="xl" />
        </EmptyState>
      </PageSection>
    );
  }

  const getType = (id: string) => connectionTypesMap.get(id);

  const filtered = connections.filter(
    (connection) =>
      connection.resource.name.toLowerCase().includes(nameFilter.toLowerCase()) &&
      filterTypes.includes(connection.resource.data_connection_type_id),
  );

  const sorted = filtered.toSorted((left, right) => {
    const leftValue =
      sortColumn === 'name'
        ? left.resource.name
        : sortColumn === 'type'
          ? (getType(left.resource.data_connection_type_id)?.resource.name ??
            left.resource.data_connection_type_id)
          : left.status.state;
    const rightValue =
      sortColumn === 'name'
        ? right.resource.name
        : sortColumn === 'type'
          ? (getType(right.resource.data_connection_type_id)?.resource.name ??
            right.resource.data_connection_type_id)
          : right.status.state;
    const result = leftValue.localeCompare(rightValue);
    return sortDirection === 'asc' ? result : -result;
  });

  const getSort = (index: number) => ({
    sortBy: { index: ['name', 'type', 'status'].indexOf(sortColumn), direction: sortDirection },
    onSort: (_event: unknown, columnIndex: number, direction: 'asc' | 'desc') => {
      setSortColumn(['name', 'type', 'status'][columnIndex] as 'name' | 'type' | 'status');
      setSortDirection(direction);
    },
    columnIndex: index,
  });
  const hasFilters = nameFilter !== '' || hasTypeFilter;
  const toggleType = (id: string) => {
    trackListFilterApplied('type');
    setSelectedTypes((current) => {
      const values = current ?? [];
      return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
    });
  };
  const handleCreateConnection = (source: 'connections_tab' | 'empty_state') => {
    fireDataConnectHubTrackEvent(trackEvent, {
      eventName: DATA_CONNECT_HUB_EVENT_NAMES.addStarted,
      properties: { project: namespace, source },
    });
    setIsCreateModalOpen(true);
  };
  const handleNameFilterChange = (value: string) => {
    setNameFilter(value);
    if (nameFilterTrackingTimerRef.current !== undefined) {
      clearTimeout(nameFilterTrackingTimerRef.current);
    }
    nameFilterTrackingTimerRef.current = window.setTimeout(() => {
      nameFilterTrackingTimerRef.current = undefined;
      trackListFilterApplied('name');
    }, 750);
  };
  const handleNameFilterClear = () => {
    if (nameFilterTrackingTimerRef.current !== undefined) {
      clearTimeout(nameFilterTrackingTimerRef.current);
      nameFilterTrackingTimerRef.current = undefined;
    }
    if (nameFilter !== '') {
      setNameFilter('');
      trackListFilterApplied('name');
    }
  };

  const handleVerify = async (id: string) => {
    if (isVerifyAccessDisabled || verifyingIdsRef.current.has(id)) {
      return;
    }
    verifyingIdsRef.current.add(id);
    const connection = connections.find((item) => item.metadata.id === id);
    setVerificationBaselines((current) => new Map(current).set(id, connection?.status.updated_at));
    setVerificationErrors((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    setVerificationResponses((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setVerifying((current) => new Set(current).add(id));
    setActionsFor(undefined);
    try {
      await verifyConnection('')({}, namespace, id);
      refresh();
      setVerificationErrors((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
      setVerificationResponses((current) => new Set(current).add(id));
    } catch (verificationFailure) {
      verifyingIdsRef.current.delete(id);
      refresh();
      setVerifying((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setVerificationBaselines((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
      setVerificationErrors((current) => {
        const next = new Map(current);
        next.set(
          id,
          verificationFailure instanceof Error
            ? verificationFailure
            : new Error('Unable to verify connection'),
        );
        return next;
      });
      setVerificationResponses((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  return (
    <PageSection isFilled>
      <p className="pf-v6-u-mb-md">
        View and manage connections to external data sources. Connections enable you to securely
        store credentials, and can be used in workbenches, pipelines, and to create data assets.
      </p>
      <Title headingLevel="h2" size="xl" className="pf-v6-u-mb-md">
        Data connections
      </Title>
      <Toolbar isStatic>
        <ToolbarContent>
          {connections.length > 0 && (
            <>
              <ToolbarToggleGroup breakpoint="md" toggleIcon={<FilterIcon />}>
                <ToolbarGroup variant="filter-group">
                  <ToolbarItem>
                    <Dropdown
                      isOpen={typeOpen}
                      onOpenChange={setTypeOpen}
                      onSelect={() => setTypeOpen(true)}
                      toggle={(ref) => (
                        <MenuToggle
                          ref={ref}
                          icon={<FilterIcon />}
                          onClick={() => setTypeOpen((open) => !open)}
                          badge={
                            hasTypeFilter ? (
                              <Badge isRead data-testid="connections-type-filter-badge">
                                {selectedTypeIds.length}
                              </Badge>
                            ) : undefined
                          }
                          data-testid="connection-type-filter-toggle"
                        >
                          Type
                        </MenuToggle>
                      )}
                    >
                      <DropdownList>
                        {typeIds.map((id) => (
                          <DropdownItem
                            key={id}
                            value={id}
                            hasCheckbox
                            isSelected={selectedTypeIds.includes(id)}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleType(id);
                            }}
                          >
                            {getType(id)?.resource.name ?? id}
                          </DropdownItem>
                        ))}
                      </DropdownList>
                    </Dropdown>
                  </ToolbarItem>
                </ToolbarGroup>
              </ToolbarToggleGroup>
              <ToolbarItem>
                <SearchInput
                  aria-label="Filter by name"
                  placeholder="Filter by name..."
                  value={nameFilter}
                  onChange={(_event, value) => handleNameFilterChange(value)}
                  onClear={handleNameFilterClear}
                />
              </ToolbarItem>
            </>
          )}
          {connections.length > 0 ? (
            <ToolbarItem>
              <CreateConnectionButton
                namespace={namespace}
                onCreate={() => handleCreateConnection('connections_tab')}
                testId="connections-toolbar-create-button"
                createAccess={createAccess}
                connectionTypesAccess={connectionTypesAccess}
              />
            </ToolbarItem>
          ) : null}
        </ToolbarContent>
        {connections.length > 0 && hasTypeFilter && (
          <ToolbarContent>
            <ToolbarItem>
              <LabelGroup categoryName="Type" data-testid="connections-type-filter-labels">
                {selectedTypeIds.map((id) => (
                  <Label key={id} variant="outline" onClose={() => toggleType(id)}>
                    {getType(id)?.resource.name ?? id}
                  </Label>
                ))}
              </LabelGroup>
            </ToolbarItem>
          </ToolbarContent>
        )}
      </Toolbar>
      {connections.length === 0 ? (
        <EmptyState
          headingLevel="h3"
          icon={() => <img src={emptyStateImage} alt="" width={320} height={320} />}
          titleText="Get started with data connections"
          data-testid="connections-empty-state"
        >
          <EmptyStateBody>
            Create a connection in this project to link storage credentials to catalog assets and
            workloads.
          </EmptyStateBody>
          <EmptyStateFooter>
            <EmptyStateActions>
              <CreateConnectionButton
                namespace={namespace}
                onCreate={() => handleCreateConnection('empty_state')}
                testId="connections-empty-state-create-button"
                createAccess={createAccess}
                connectionTypesAccess={connectionTypesAccess}
              />
            </EmptyStateActions>
          </EmptyStateFooter>
        </EmptyState>
      ) : (
        <Table aria-label="Data connections" variant="compact" data-testid="connections-table">
          <Thead>
            <Tr>
              <Th sort={getSort(0)}>Name</Th>
              <Th sort={getSort(1)}>Type</Th>
              <Th sort={getSort(2)}>Verification status</Th>
              <Th screenReaderText="Actions" />
            </Tr>
          </Thead>
          <Tbody>
            {filtered.length === 0 ? (
              <Tr>
                <Td colSpan={4}>
                  <EmptyState
                    headingLevel="h3"
                    icon={SearchIcon}
                    titleText={hasFilters ? 'No results found' : 'No data connections found'}
                  >
                    <EmptyStateBody>
                      {hasFilters
                        ? 'Adjust your filters and try again.'
                        : 'There are no data connections in this project.'}
                    </EmptyStateBody>
                    {hasFilters && (
                      <EmptyStateActions>
                        <Button
                          variant="link"
                          onClick={() => {
                            if (nameFilterTrackingTimerRef.current !== undefined) {
                              clearTimeout(nameFilterTrackingTimerRef.current);
                              nameFilterTrackingTimerRef.current = undefined;
                            }
                            setNameFilter('');
                            setSelectedTypes(null);
                          }}
                        >
                          Clear all filters
                        </Button>
                      </EmptyStateActions>
                    )}
                  </EmptyState>
                </Td>
              </Tr>
            ) : (
              sorted.map((connection) => {
                const connectionTypeId = connection.resource.data_connection_type_id;
                const connectionType = getType(connectionTypeId);
                const isVerifyingConnection = verifying.has(connection.metadata.id);
                const isEditDisabledForConnection = isEditAccessDisabled || isVerifyingConnection;

                return (
                  <Tr key={connection.metadata.id}>
                    <Td dataLabel="Name">
                      <Link
                        className="pf-v6-u-font-weight-bold"
                        to={{ pathname: encodeURIComponent(connection.metadata.id), search }}
                      >
                        {connection.resource.name}
                      </Link>
                      {connection.resource.description ? (
                        <div
                          className="pf-v6-u-font-size-sm pf-v6-u-text-color-subtle"
                          data-testid="connection-name-description"
                        >
                          <TruncatedText
                            maxLines={2}
                            content={
                              <span
                                style={{
                                  whiteSpace: 'pre-wrap',
                                  overflowWrap: 'anywhere',
                                }}
                              >
                                {connection.resource.description}
                              </span>
                            }
                            style={{ whiteSpace: 'pre-wrap' }}
                            tabIndex={0}
                            data-testid="connection-name-description-text"
                          />
                        </div>
                      ) : null}
                    </Td>
                    <Td dataLabel="Type">
                      {connectionType?.resource.name ?? connectionTypeId}
                      {connectionType?.status?.flight_ready && (
                        <ConnectionTypeLabel
                          className="pf-v6-u-ml-sm"
                          connectionType={connectionType}
                        />
                      )}
                    </Td>
                    <Td dataLabel="Verification status">
                      {verifying.has(connection.metadata.id) ? (
                        <Label
                          color="blue"
                          variant="outline"
                          icon={<InProgressIcon color={InfoIconColor.var} className="ai-u-spin" />}
                        >
                          Verifying
                        </Label>
                      ) : isValidTimestamp(connection.status.updated_at) &&
                        hasVerificationOutcome(connection) &&
                        !isVerificationStale(connection) ? (
                        <>
                          <Label variant="outline" status={statusVariant[connection.status.state]}>
                            {connection.status.state === 'ready' ? 'Verified' : 'Failed'}
                          </Label>
                          <HelperText>
                            <HelperTextItem>
                              Last tested {new Date(connection.status.updated_at).toLocaleString()}
                            </HelperTextItem>
                          </HelperText>
                        </>
                      ) : (
                        <Label variant="outline" color="grey">
                          Unverified
                        </Label>
                      )}
                      {verificationErrors.has(connection.metadata.id) && (
                        <HelperText>
                          <HelperTextItem variant="error">
                            {verificationErrors.get(connection.metadata.id)?.message}
                          </HelperTextItem>
                        </HelperText>
                      )}
                    </Td>
                    <Td isActionCell>
                      <Dropdown
                        isOpen={actionsFor === connection.metadata.id}
                        onOpenChange={(open) =>
                          setActionsFor(open ? connection.metadata.id : undefined)
                        }
                        popperProps={{ placement: 'bottom-end' }}
                        toggle={(ref) => (
                          <MenuToggle
                            ref={ref}
                            variant="plain"
                            aria-label={`Actions for ${connection.resource.name}`}
                            onClick={() =>
                              setActionsFor(
                                actionsFor === connection.metadata.id
                                  ? undefined
                                  : connection.metadata.id,
                              )
                            }
                          >
                            <EllipsisVIcon />
                          </MenuToggle>
                        )}
                      >
                        <DropdownList>
                          <DropdownItem
                            isAriaDisabled={
                              isVerifyAccessDisabled || verifying.has(connection.metadata.id)
                            }
                            tooltipProps={
                              isVerifyAccessDisabled
                                ? {
                                    content: verifyAccessLoaded
                                      ? getConnectionAccessTooltip('create')
                                      : 'Checking access...',
                                  }
                                : undefined
                            }
                            onClick={() => void handleVerify(connection.metadata.id)}
                          >
                            Verify connection
                          </DropdownItem>
                          <DropdownItem
                            isAriaDisabled={isEditDisabledForConnection}
                            tooltipProps={
                              isEditDisabledForConnection
                                ? {
                                    content: isVerifyingConnection
                                      ? 'Wait for verification to finish before editing.'
                                      : !isEditAccessLoaded
                                        ? 'Checking access...'
                                        : !canUpdateConnection
                                          ? getConnectionAccessTooltip('update')
                                          : !canReadSecrets
                                            ? getConnectionAccessTooltip('get', 'secrets')
                                            : !canUpdateSecrets
                                              ? getConnectionAccessTooltip('update', 'secrets')
                                              : getConnectionAccessTooltip(
                                                  'get',
                                                  'data-connection-types',
                                                ),
                                  }
                                : undefined
                            }
                            onClick={() => {
                              if (isEditDisabledForConnection) {
                                return;
                              }
                              setActionsFor(undefined);
                              setEditTarget(connection);
                            }}
                          >
                            Edit
                          </DropdownItem>
                          <Divider />
                          <DropdownItem
                            isAriaDisabled={!canDeleteConnection || !deleteAccessLoaded}
                            tooltipProps={
                              !canDeleteConnection || !deleteAccessLoaded
                                ? {
                                    content: deleteAccessLoaded
                                      ? getConnectionAccessTooltip('delete')
                                      : 'Checking access...',
                                  }
                                : undefined
                            }
                            onClick={() => {
                              if (!canDeleteConnection || !deleteAccessLoaded) {
                                return;
                              }
                              setActionsFor(undefined);
                              fireDataConnectHubTrackEvent(trackEvent, {
                                eventName: DATA_CONNECT_HUB_EVENT_NAMES.deleteInitiated,
                                properties: {
                                  project: namespace,
                                  connectionTypeProvider:
                                    getConnectionTypeProvider(connectionType) ?? 'unknown',
                                },
                              });
                              setDeleteTarget(connection);
                            }}
                          >
                            Delete
                          </DropdownItem>
                        </DropdownList>
                      </Dropdown>
                    </Td>
                  </Tr>
                );
              })
            )}
          </Tbody>
        </Table>
      )}
      {deleteTarget && (
        <ConnectionDeleteModal
          key={`${namespace}:${deleteTarget.metadata.id}`}
          connection={deleteTarget}
          namespace={namespace}
          onClose={() => setDeleteTarget(undefined)}
          onSuccess={refresh}
        />
      )}
      <EditConnectionWizard
        isOpen={Boolean(editTarget)}
        namespace={namespace}
        connection={editConnection}
        onClose={() => setEditTarget(undefined)}
        onUpdate={async (data, selectedNamespace, connectionId) => {
          try {
            return await updateConnection('')({}, selectedNamespace, connectionId, data);
          } finally {
            // A failed update can still have partially persisted upstream state.
            refresh();
          }
        }}
      />
      <CreateConnectionWizard
        isOpen={isCreateModalOpen}
        namespace={namespace}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={async (data, selectedNamespace) => {
          const connection = await createConnection('')({}, selectedNamespace, data);
          refresh();
          return connection;
        }}
      />
    </PageSection>
  );
};

export default ConnectionsTab;
