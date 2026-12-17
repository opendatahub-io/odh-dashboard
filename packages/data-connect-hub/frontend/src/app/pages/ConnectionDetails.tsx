import React from 'react';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Breadcrumb,
  BreadcrumbItem,
  Button,
  Card,
  CardBody,
  CardTitle,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Divider,
  Dropdown,
  DropdownItem,
  DropdownList,
  Flex,
  FlexItem,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  Label,
  List,
  ListItem,
  MenuToggle,
  PageSection,
  Skeleton,
  Stack,
  StackItem,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
} from '@patternfly/react-core';
import { EllipsisVIcon, InProgressIcon } from '@patternfly/react-icons';
import { t_global_icon_color_status_info_default as InfoIconColor } from '@patternfly/react-tokens';
import HeaderIcon from '@odh-dashboard/ui-core/design/HeaderIcon';
import { ProjectObjectType } from '@odh-dashboard/ui-core';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { updateConnection, verifyConnection } from '~/app/api/dch';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import ConnectionDeleteModal from '~/app/components/ConnectionDeleteModal';
import EditConnectionWizard from '~/app/components/EditConnectionWizard';
import RelativeTimestamp from '~/app/components/RelativeTimestamp';
import { useConnection } from '~/app/hooks/useConnection';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { useDataRegistry } from '~/app/hooks/useDataRegistry';
import { useConnectionType } from '~/app/hooks/useConnectionType';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { getConnectionAccessTooltip } from '~/app/utilities/connectionAccess';
import {
  DATA_CONNECT_HUB_EVENT_NAMES,
  fireDataConnectHubTrackEvent,
  getConnectionTypeProvider,
} from '~/app/utilities/tracking';
import {
  hasVerificationOutcome,
  isVerificationStale,
  isValidTimestamp,
  statusVariant,
} from '~/app/utilities/connectionStatus';
import * as snippets from '~/app/utilities/dchSnippets';
import { ConnectionTypeLabel } from '~/app/components/ConnectionType.tsx';
import useDarkMode from '~/app/hooks/useDarkMode';

const DCHCodeEditor = React.lazy(() => import('~/app/components/DCHCodeEditor'));

type ConnectionDetailsContentProps = {
  namespace: string;
};

const ConnectionDetailsContent: React.FC<ConnectionDetailsContentProps> = ({ namespace }) => {
  const trackEvent = useTrackEvent();
  const { connectionId = '' } = useParams<'connectionId'>();
  const { search } = useLocation();
  const { isAllowed: canVerifyConnection, loaded: verifyAccessLoaded } = useConnectionAccess(
    namespace,
    'create',
  );
  const { isAllowed: canDeleteConnection, loaded: deleteAccessLoaded } = useConnectionAccess(
    namespace,
    'delete',
  );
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
  const { isAllowed: canReadTypes, loaded: typesAccessLoaded } = useConnectionAccess(
    namespace,
    'get',
    'data-connection-types',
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
  const [namespaces] = useNamespaces();
  const [connection, loaded, loadError, refresh] = useConnection(namespace, connectionId);
  const dataRegistryEnabled = useDataRegistry();
  const [assets, assetsLoaded, assetsError] = useConnectionAssets(
    namespace,
    connectionId,
    dataRegistryEnabled && loaded && Boolean(connection),
  );
  const [verifying, setVerifying] = React.useState(false);
  const isEditDisabledByVerification = verifying;
  const [verificationError, setVerificationError] = React.useState<Error>();
  const [actionsOpen, setActionsOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [ingestionExample, setIngestionExample] = React.useState<'python' | 'rest'>('python');
  const verificationOperationRef = React.useRef(0);
  const navigate = useNavigate();
  const connectionsPath = { pathname: '..', search };
  const projectDisplayName = React.useMemo(
    () => namespaces.find((item) => item.name === namespace)?.displayName ?? namespace,
    [namespace, namespaces],
  );
  const loadingSkeleton = <Skeleton screenreaderText="Loading connection" />;
  const connectionName = connection?.resource.name ?? loadingSkeleton;
  const hasValidTimestamp = isValidTimestamp(connection?.status.updated_at);
  const testedConnection =
    connection && hasValidTimestamp && hasVerificationOutcome(connection) ? connection : undefined;
  const isStaleVerification = connection ? isVerificationStale(connection) : false;
  const properties = Object.entries(connection?.resource.properties ?? {});
  const connectionTypeId = connection?.resource.data_connection_type_id ?? '';
  const [connectionType] = useConnectionType(
    namespace,
    connectionTypeId,
    Boolean(connectionTypeId),
  );
  const connectionTypeName = connectionType?.resource.name ?? connectionTypeId;
  const isVerifyDisabled = isVerifyAccessDisabled || !connection || verifying;
  const verifyButton = (
    <Button
      variant="link"
      data-testid="connection-verify-button"
      isAriaDisabled={isVerifyDisabled}
      onClick={() => void handleVerify()}
    >
      Verify connection
    </Button>
  );
  const dataIngestionCode = snippets.python(namespace, connectionId);
  const restIngestionCode = snippets.bash(namespace, connectionId);

  React.useEffect(
    () => () => {
      verificationOperationRef.current += 1;
    },
    [],
  );

  const isDarkMode = useDarkMode();

  const handleVerify = async () => {
    if (isVerifyAccessDisabled || !connection || verifying) {
      return;
    }

    setVerifying(true);
    setVerificationError(undefined);
    const operation = ++verificationOperationRef.current;
    try {
      await verifyConnection('')({}, namespace, connection.metadata.id);
    } catch (failure) {
      if (verificationOperationRef.current !== operation) {
        return;
      }
      setVerificationError(
        failure instanceof Error ? failure : new Error('Unable to verify connection'),
      );
    } finally {
      if (verificationOperationRef.current === operation) {
        await refresh();
        if (verificationOperationRef.current === operation) {
          setVerifying(false);
        }
      }
    }
  };

  return (
    <ApplicationsPage
      title={
        <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
          <FlexItem>
            <HeaderIcon type={ProjectObjectType.connections} />
          </FlexItem>
          <FlexItem>{connectionName}</FlexItem>
          <FlexItem>
            <Label color="grey" data-testid="connection-label">
              Connection
            </Label>
          </FlexItem>
          {connectionType && (
            <FlexItem>
              <ConnectionTypeLabel connectionType={connectionType} />
            </FlexItem>
          )}
        </Flex>
      }
      breadcrumb={
        <Breadcrumb>
          <BreadcrumbItem>
            <Link to={connectionsPath} relative="path">
              Connections - {projectDisplayName}
            </Link>
          </BreadcrumbItem>
          <BreadcrumbItem isActive>{connectionName}</BreadcrumbItem>
        </Breadcrumb>
      }
      loaded={loaded}
      loadError={loadError}
      errorMessage="Unable to load connection"
      empty={loaded && !connection}
      emptyMessage="Connection not found"
      headerAction={
        connection && (
          <Dropdown
            isOpen={actionsOpen}
            onOpenChange={setActionsOpen}
            popperProps={{ placement: 'bottom-end' }}
            toggle={(ref) => (
              <MenuToggle
                ref={ref}
                variant="plain"
                aria-label={`Actions for ${connection.resource.name}`}
                data-testid="connection-actions-toggle"
                onClick={() => setActionsOpen((open) => !open)}
              >
                <EllipsisVIcon />
              </MenuToggle>
            )}
          >
            <DropdownList>
              <DropdownItem
                isAriaDisabled={isVerifyAccessDisabled || verifying}
                tooltipProps={
                  isVerifyAccessDisabled
                    ? {
                        content: verifyAccessLoaded
                          ? getConnectionAccessTooltip('create')
                          : 'Checking access...',
                      }
                    : undefined
                }
                onClick={() => {
                  setActionsOpen(false);
                  void handleVerify();
                }}
              >
                Verify connection
              </DropdownItem>
              <DropdownItem
                isAriaDisabled={isEditAccessDisabled || isEditDisabledByVerification}
                tooltipProps={
                  isEditAccessDisabled || isEditDisabledByVerification
                    ? {
                        content: isEditDisabledByVerification
                          ? 'Wait for verification to finish before editing.'
                          : !isEditAccessLoaded
                            ? 'Checking access...'
                            : !canUpdateConnection
                              ? getConnectionAccessTooltip('update')
                              : !canReadSecrets
                                ? getConnectionAccessTooltip('get', 'secrets')
                                : !canUpdateSecrets
                                  ? getConnectionAccessTooltip('update', 'secrets')
                                  : getConnectionAccessTooltip('get', 'data-connection-types'),
                      }
                    : undefined
                }
                onClick={() => {
                  if (isEditAccessDisabled || isEditDisabledByVerification) {
                    return;
                  }
                  setActionsOpen(false);
                  setEditOpen(true);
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
                  setActionsOpen(false);
                  fireDataConnectHubTrackEvent(trackEvent, {
                    eventName: DATA_CONNECT_HUB_EVENT_NAMES.deleteInitiated,
                    properties: {
                      project: namespace,
                      connectionTypeProvider:
                        getConnectionTypeProvider(connectionType ?? undefined) ?? 'unknown',
                    },
                  });
                  setDeleteOpen(true);
                }}
              >
                Delete
              </DropdownItem>
            </DropdownList>
          </Dropdown>
        )
      }
    >
      <PageSection isFilled data-testid="connection-details" data-connection-id={connectionId}>
        <Grid hasGutter>
          <GridItem lg={8} md={12}>
            <Stack hasGutter>
              <StackItem>
                <Card data-testid="connection-details-card">
                  <CardTitle>Connection details</CardTitle>
                  <CardBody>
                    <DescriptionList columnModifier={{ default: '2Col' }} isCompact isFillColumns>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Name</DescriptionListTerm>
                        <DescriptionListDescription>{connectionName}</DescriptionListDescription>
                      </DescriptionListGroup>
                      {connection?.resource.description ? (
                        <DescriptionListGroup>
                          <DescriptionListTerm>Description</DescriptionListTerm>
                          <DescriptionListDescription
                            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                          >
                            {connection.resource.description}
                          </DescriptionListDescription>
                        </DescriptionListGroup>
                      ) : null}
                      <DescriptionListGroup>
                        <DescriptionListTerm>Type</DescriptionListTerm>
                        <DescriptionListDescription>
                          {connectionTypeName}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Created</DescriptionListTerm>
                        <DescriptionListDescription>
                          <RelativeTimestamp datetime={connection?.metadata.created_at ?? ''} />
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Last modified</DescriptionListTerm>
                        <DescriptionListDescription>
                          <RelativeTimestamp datetime={connection?.metadata.updated_at ?? ''} />
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    </DescriptionList>
                  </CardBody>
                </Card>
              </StackItem>
              {properties.length > 0 && (
                <StackItem>
                  <Card data-testid="connection-properties-card">
                    <CardTitle>Properties</CardTitle>
                    <CardBody>
                      <DescriptionList columnModifier={{ default: '2Col' }} isCompact isFillColumns>
                        {properties.map(([key, value]) => (
                          <DescriptionListGroup key={key}>
                            <DescriptionListTerm>{key}</DescriptionListTerm>
                            <DescriptionListDescription>{value}</DescriptionListDescription>
                          </DescriptionListGroup>
                        ))}
                      </DescriptionList>
                    </CardBody>
                  </Card>
                </StackItem>
              )}
              {connectionType?.isFullIntegration() && (
                <StackItem>
                  <Card data-testid="connection-ingestion-card">
                    <CardTitle>Ingestion integration code</CardTitle>
                    <CardBody>
                      <Stack hasGutter>
                        <StackItem>
                          <DescriptionList
                            columnModifier={{ default: '2Col' }}
                            isCompact
                            isFillColumns
                          >
                            <DescriptionListGroup>
                              <DescriptionListTerm>Format</DescriptionListTerm>
                              <DescriptionListDescription>
                                {connection?.resource.format}
                              </DescriptionListDescription>
                            </DescriptionListGroup>
                          </DescriptionList>
                        </StackItem>
                        <StackItem>
                          <ToggleGroup aria-label="Data ingestion example language">
                            <ToggleGroupItem
                              text="Python"
                              buttonId="ingestion-example-python"
                              data-testid="ingestion-example-python"
                              isSelected={ingestionExample === 'python'}
                              onChange={() => setIngestionExample('python')}
                            />
                            <ToggleGroupItem
                              text="REST API (cURL)"
                              buttonId="ingestion-example-rest"
                              data-testid="ingestion-example-rest"
                              isSelected={ingestionExample === 'rest'}
                              isDisabled={connection?.resource.format === 'tabular'}
                              onChange={() => setIngestionExample('rest')}
                            />
                          </ToggleGroup>
                        </StackItem>
                        <StackItem>
                          <React.Suspense
                            fallback={<Skeleton screenreaderText="Loading ingestion example" />}
                          >
                            <DCHCodeEditor
                              code={
                                ingestionExample === 'python'
                                  ? dataIngestionCode
                                  : restIngestionCode
                              }
                              example={ingestionExample}
                              isDarkTheme={isDarkMode}
                            />
                          </React.Suspense>
                        </StackItem>
                      </Stack>
                    </CardBody>
                  </Card>
                </StackItem>
              )}
            </Stack>
          </GridItem>
          <GridItem lg={4} md={12}>
            <Stack hasGutter>
              <StackItem>
                <Card data-testid="connection-verification-card">
                  <CardTitle>Verification status</CardTitle>
                  <CardBody>
                    <DescriptionList isCompact>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Status</DescriptionListTerm>
                        <DescriptionListDescription data-testid="connection-status-label">
                          {verifying ? (
                            <Label
                              color="blue"
                              variant="outline"
                              icon={
                                <InProgressIcon color={InfoIconColor.var} className="ai-u-spin" />
                              }
                            >
                              Verifying
                            </Label>
                          ) : testedConnection && !isStaleVerification ? (
                            <Label
                              variant="outline"
                              status={statusVariant[testedConnection.status.state]}
                            >
                              {testedConnection.status.state === 'ready' ? 'Verified' : 'Failed'}
                            </Label>
                          ) : (
                            <Label variant="outline" color="grey">
                              Unverified
                            </Label>
                          )}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                      <DescriptionListGroup>
                        <DescriptionListTerm>Last tested</DescriptionListTerm>
                        <DescriptionListDescription data-testid="connection-last-tested">
                          {testedConnection?.status.updated_at && !isStaleVerification ? (
                            <RelativeTimestamp datetime={testedConnection.status.updated_at} />
                          ) : (
                            '-'
                          )}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    </DescriptionList>
                  </CardBody>
                  <CardBody>
                    {isVerifyAccessDisabled ? (
                      <Tooltip
                        content={
                          verifyAccessLoaded
                            ? getConnectionAccessTooltip('create')
                            : 'Checking access...'
                        }
                      >
                        {verifyButton}
                      </Tooltip>
                    ) : (
                      verifyButton
                    )}
                    {verificationError && (
                      <HelperText>
                        <HelperTextItem variant="error">{verificationError.message}</HelperTextItem>
                      </HelperText>
                    )}
                  </CardBody>
                </Card>
              </StackItem>
              {dataRegistryEnabled && (
                <StackItem>
                  <Card data-testid="connection-connected-assets-card">
                    <CardTitle>
                      <Flex alignItems={{ default: 'alignItemsCenter' }}>
                        <FlexItem>Connected assets</FlexItem>
                        {assetsLoaded && !assetsError && (
                          <FlexItem>
                            <Label color="grey" data-testid="connection-connected-assets-count">
                              {assets.length}
                            </Label>
                          </FlexItem>
                        )}
                      </Flex>
                    </CardTitle>
                    <CardBody>
                      {assetsError && (
                        <HelperText>
                          <HelperTextItem variant="error" role="alert">
                            Unable to load connected assets. {assetsError.message}
                          </HelperTextItem>
                        </HelperText>
                      )}
                      {!assetsError && !assetsLoaded && (
                        <Skeleton screenreaderText="Loading connected assets" />
                      )}
                      {!assetsError && assetsLoaded && assets.length === 0 && (
                        <span>No registered assets use this connection.</span>
                      )}
                      {!assetsError && assetsLoaded && Boolean(assets.length) && (
                        <List isPlain>
                          {assets.map((asset) => (
                            <ListItem key={asset.uuid}>
                              <Link
                                data-testid={`connection-connected-asset-${asset.uuid}`}
                                to={`/ai-hub/data/browse/assets/${asset.asset_type}/${encodeURIComponent(
                                  namespace,
                                )}/${encodeURIComponent(asset.collection)}/${encodeURIComponent(asset.name)}`}
                              >
                                {asset.display_name || asset.name}
                              </Link>
                            </ListItem>
                          ))}
                        </List>
                      )}
                    </CardBody>
                  </Card>
                </StackItem>
              )}
            </Stack>
          </GridItem>
        </Grid>
      </PageSection>
      <EditConnectionWizard
        isOpen={editOpen}
        namespace={namespace}
        connection={connection ?? undefined}
        onClose={() => setEditOpen(false)}
        onUpdate={async (data, selectedNamespace, targetConnectionId) => {
          try {
            return await updateConnection('')({}, selectedNamespace, targetConnectionId, data);
          } finally {
            // A failed update can still have partially persisted upstream state.
            await refresh();
          }
        }}
      />
      {deleteOpen && connection && (
        <ConnectionDeleteModal
          key={`${namespace}:${connection.metadata.id}`}
          connection={connection}
          namespace={namespace}
          connectionAssets={[assets, assetsLoaded, assetsError]}
          onClose={() => setDeleteOpen(false)}
          onSuccess={() => navigate(connectionsPath, { relative: 'path', replace: true })}
        />
      )}
    </ApplicationsPage>
  );
};

const ConnectionDetails: React.FC = () => {
  const { search } = useLocation();
  const [searchParams] = useSearchParams();
  const { connectionId = '' } = useParams<'connectionId'>();
  const namespace = searchParams.get('project');

  if (namespace) {
    return <ConnectionDetailsContent key={`${namespace}:${connectionId}`} namespace={namespace} />;
  }

  return <Navigate to={{ pathname: '..', search }} relative="path" replace />;
};

export default ConnectionDetails;
