import React from 'react';
import {
  ExpandableSection,
  HelperText,
  HelperTextItem,
  List,
  ListItem,
  Skeleton,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { deleteConnection } from '~/app/api/dch';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { useDataRegistry } from '~/app/hooks/useDataRegistry';
import { getConnectedAssetsErrorMessage } from '~/app/utilities/connectedAssets';
import type { Connection } from '~/app/types';

type ConnectionDeleteModalProps = {
  connection: Connection;
  namespace: string;
  connectionAssets?: ReturnType<typeof useConnectionAssets>;
  onClose: () => void;
  onSuccess?: () => void;
  onError?: (error: Error) => void;
};

const ConnectionDeleteModal: React.FC<ConnectionDeleteModalProps> = ({
  connection,
  namespace,
  connectionAssets,
  onClose,
  onSuccess,
  onError,
}) => {
  const dataRegistryEnabled = useDataRegistry();
  // The parent owns supplied lookup state, including pending and failed requests.
  const checkedConnectionAssets = useConnectionAssets(
    namespace,
    connection.metadata.id,
    dataRegistryEnabled && connectionAssets === undefined,
  );
  const [assets, assetsLoaded, assetsError] = connectionAssets ?? checkedConnectionAssets;
  const [isExpanded, setIsExpanded] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<Error>();
  const operationRef = React.useRef(0);

  React.useEffect(
    () => () => {
      operationRef.current += 1;
    },
    [],
  );

  const handleClose = () => {
    operationRef.current += 1;
    setDeleting(false);
    setError(undefined);
    onClose();
  };

  const handleDelete = async () => {
    if (deleting) {
      return;
    }

    const operation = ++operationRef.current;
    setDeleting(true);
    setError(undefined);
    try {
      await deleteConnection('')({}, namespace, connection.metadata.id);
      if (operationRef.current !== operation) {
        return;
      }
      setDeleting(false);
      handleClose();
      onSuccess?.();
    } catch (failure) {
      if (operationRef.current !== operation) {
        return;
      }
      const deleteError =
        failure instanceof Error ? failure : new Error('Unable to delete connection');
      setDeleting(false);
      setError(deleteError);
      onError?.(deleteError);
    }
  };

  const connectionName = connection.resource.name;
  const linkedAssetsLabel = `${assets.length} linked data ${
    assets.length === 1 ? 'asset' : 'assets'
  }`;
  return (
    <DeleteModal
      title={`Permanently delete connection "${connectionName}"?`}
      deleteName={connectionName}
      deleting={deleting}
      error={error}
      onClose={handleClose}
      onDelete={() => void handleDelete()}
    >
      <Stack hasGutter>
        <StackItem>
          <p>
            The <strong>{connectionName}</strong> connection will be deleted and access to linked
            data assets will be lost. Deleting this connection will not delete the external data
            source. Additional active workloads or resources using this connection may also lose
            access.
          </p>
        </StackItem>
        {dataRegistryEnabled && (
          <StackItem>
            {assetsError && (
              <HelperText>
                <HelperTextItem variant="warning" role="status">
                  Unable to check linked data assets. {getConnectedAssetsErrorMessage(assetsError)}{' '}
                  You can still delete this connection.
                </HelperTextItem>
              </HelperText>
            )}
            {!assetsError && !assetsLoaded && (
              <Skeleton screenreaderText="Loading linked data assets" />
            )}
            {!assetsError && assetsLoaded && assets.length === 0 && (
              <p>No registered assets use this connection.</p>
            )}
            {!assetsError && assetsLoaded && assets.length > 0 && (
              <ExpandableSection
                data-testid="connection-delete-linked-assets"
                isExpanded={isExpanded}
                onToggle={(_event, expanded) => setIsExpanded(expanded)}
                toggleTextCollapsed={`Show ${linkedAssetsLabel}`}
                toggleTextExpanded={`Hide ${linkedAssetsLabel}`}
              >
                <List isPlain>
                  {assets.map((asset) => (
                    <ListItem key={asset.uuid}>
                      {asset.display_name || asset.name} (Data Registry)
                    </ListItem>
                  ))}
                </List>
              </ExpandableSection>
            )}
          </StackItem>
        )}
      </Stack>
    </DeleteModal>
  );
};

export default ConnectionDeleteModal;
