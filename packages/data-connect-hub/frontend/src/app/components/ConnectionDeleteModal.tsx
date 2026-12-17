import React from 'react';
import {
  Alert,
  Content,
  ContentVariants,
  ExpandableSection,
  HelperText,
  HelperTextItem,
  List,
  ListItem,
} from '@patternfly/react-core';
import { t_global_icon_color_status_info_default as InfoIconColor } from '@patternfly/react-tokens';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { deleteConnection } from '~/app/api/dch';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { getConnectedAssetsErrorMessage } from '~/app/utilities/connectedAssets';
import type { Connection } from '~/app/types';
import { InProgressIcon } from '@patternfly/react-icons';

type ConnectionDeleteModalProps = {
  connection: Connection;
  namespace: string;
  onClose: () => void;
  onSuccess?: () => void;
  onError?: (error: Error) => void;
};

const ConnectionDeleteModal: React.FC<ConnectionDeleteModalProps> = ({
  connection,
  namespace,
  onClose,
  onSuccess,
  onError,
}) => {
  const [deleting, setDeleting] = React.useState(false);
  const [assets, assetsLoaded, assetsError] = useConnectionAssets(
    namespace,
    connection.metadata.id,
  );
  const assetsSettled = assetsLoaded || Boolean(assetsError);
  const linkedAssetCount = assetsError ? 0 : assets.length;
  const linkedAssetLabel = `${linkedAssetCount} linked data asset${linkedAssetCount === 1 ? '' : 's'}`;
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

  return (
    <DeleteModal
      title={`Permanently delete connection "${connection.resource.name}"?`}
      deleteName={connection.resource.name}
      deleting={deleting}
      error={error}
      onClose={handleClose}
      onDelete={() => void handleDelete()}
      isSubmitDisabled={!assetsSettled}
    >
      <Content component={ContentVariants.p}>
        Deleting this connection will not delete the external data source, but any linked data
        assets will lose access. Additional active workloads or resources using this connection may
        also lose access.
      </Content>
      {!assetsSettled && (
        <HelperText data-testid="connected-assets-loading">
          <HelperTextItem icon={<InProgressIcon color={InfoIconColor.var} className="ai-u-spin" />}>
            Checking for connected assets...
          </HelperTextItem>
        </HelperText>
      )}
      {assetsError && (
        <Alert
          isInline
          variant="warning"
          title="Unable to load connected assets"
          data-testid="connected-assets-error"
        >
          {getConnectedAssetsErrorMessage(assetsError)}
        </Alert>
      )}
      {linkedAssetCount > 0 && (
        <ExpandableSection
          data-testid="connected-assets-expandable"
          toggleTextCollapsed={`Show ${linkedAssetLabel}`}
          toggleTextExpanded={`Hide ${linkedAssetLabel}`}
        >
          <List data-testid="connected-assets-list">
            {assets.map((asset) => (
              <ListItem key={asset.uuid}>{asset.display_name || asset.name}</ListItem>
            ))}
          </List>
        </ExpandableSection>
      )}
    </DeleteModal>
  );
};

export default ConnectionDeleteModal;
