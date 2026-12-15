import React from 'react';
import DashboardModalFooter from '@odh-dashboard/ui-core/components/DashboardModalFooter';
import {
  Alert,
  Flex,
  FlexItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
  TextInput,
} from '@patternfly/react-core';
import { is403Error } from '~/app/api/dataRegistry';
import {
  COLLECTION_DELETE_CONFIRMATION,
  COLLECTION_DELETE_WITH_ASSETS_BODY,
} from '~/app/utilities/collectionConstants';
import {
  deleteCollectionWithAssets,
  listCollectionAssetRefs,
} from '~/app/utilities/deleteCollectionWithAssets';
import {
  remainingConfirmedAssets,
  unexpectedCollectionAssets,
  type CollectionAssetRef,
} from '~/app/utilities/collectionUtils';
import { CollectionInfo } from '~/app/hooks/useCollections';
import RegistrySubmitNotice from '~/app/components/RegistrySubmitNotice';
import {
  registryAccessBlockReason,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';

type DeleteCollectionModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  collection: CollectionInfo | null;
  access: RegistryAccess;
  onDeleted: () => void | Promise<void>;
};

const DeleteCollectionModal: React.FC<DeleteCollectionModalProps> = ({
  isOpen,
  onClose,
  project,
  collection,
  access,
  onDeleted,
}) => {
  const deleteReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this collection'),
  );
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [error, setError] = React.useState('');
  const [confirmation, setConfirmation] = React.useState('');
  const [confirmedAssets, setConfirmedAssets] = React.useState<CollectionAssetRef[]>([]);
  const [liveAssets, setLiveAssets] = React.useState<CollectionAssetRef[]>([]);

  const hasAssets = liveAssets.length > 0;

  const handleDelete = React.useCallback(async () => {
    if (!collection || deleteReason) {
      return;
    }
    setIsDeleting(true);
    setError('');
    try {
      const current = await listCollectionAssetRefs(project, collection.name);
      setLiveAssets(current);
      if (unexpectedCollectionAssets(confirmedAssets, current).length > 0) {
        setConfirmedAssets(current);
        setConfirmation('');
        setError(
          'Collection contents changed after this confirmation. Review the current assets and confirm again. Nothing was deleted.',
        );
        return;
      }
      const remaining = remainingConfirmedAssets(confirmedAssets, current);
      await deleteCollectionWithAssets(project, collection.name, remaining);
      try {
        await onDeleted();
      } catch {
        // The deletion already succeeded. Refresh hooks own their error state, so do not present a
        // refresh failure as a failed deletion or leave the dialog open for a duplicate attempt.
      }
      onClose();
    } catch (err) {
      try {
        const current = await listCollectionAssetRefs(project, collection.name);
        setLiveAssets(current);
      } catch {
        // Keep the last known list when the refresh itself fails.
      }
      if (is403Error(err)) {
        setError(registryPermissionDeniedMessage('delete', 'this collection'));
        access.refresh();
      } else {
        setError(err instanceof Error ? err.message : 'Failed to delete collection');
      }
    } finally {
      setIsDeleting(false);
    }
  }, [access, collection, confirmedAssets, deleteReason, project, onDeleted, onClose]);

  const handleClose = React.useCallback(() => {
    if (!isDeleting) {
      setError('');
      setConfirmation('');
      onClose();
    }
  }, [isDeleting, onClose]);

  React.useEffect(() => {
    if (isOpen && collection) {
      setConfirmation('');
      setError('');
      setConfirmedAssets(collection.assets);
      setLiveAssets(collection.assets);
    }
  }, [isOpen, collection]);

  if (!collection) {
    return null;
  }

  const confirmationMatches = confirmation.trim() === COLLECTION_DELETE_CONFIRMATION;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      variant="small"
      data-testid="delete-collection-modal"
    >
      <ModalHeader
        title={
          hasAssets ? `Delete ${collection.name} and its assets?` : `Delete ${collection.name}?`
        }
        titleIconVariant="warning"
      />
      <ModalBody>
        <Stack hasGutter>
          {error ? (
            <StackItem>
              <Alert variant="danger" isInline title="Delete failed">
                {error}
              </Alert>
            </StackItem>
          ) : null}
          <StackItem>
            {hasAssets ? (
              <p>{COLLECTION_DELETE_WITH_ASSETS_BODY}</p>
            ) : (
              <p>
                The <strong>{collection.name}</strong> collection will be deleted. It contains no
                data assets.
              </p>
            )}
          </StackItem>
          {hasAssets ? (
            <StackItem>
              <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsSm' }}>
                <FlexItem>
                  Type <strong>{COLLECTION_DELETE_CONFIRMATION}</strong> to confirm:
                </FlexItem>
                <TextInput
                  value={confirmation}
                  onChange={(_event, value) => setConfirmation(value)}
                  aria-label="Type DELETE to confirm"
                  data-testid="confirm-delete-input"
                  isDisabled={isDeleting}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      confirmationMatches &&
                      !isDeleting &&
                      !deleteReason
                    ) {
                      void handleDelete();
                    }
                  }}
                />
              </Flex>
            </StackItem>
          ) : null}
          {deleteReason ? (
            <StackItem>
              <RegistrySubmitNotice access={access} reason={deleteReason} />
            </StackItem>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel={hasAssets ? 'Delete collection and assets' : 'Delete'}
          submitButtonVariant="danger"
          onSubmit={() => {
            void handleDelete();
          }}
          onCancel={handleClose}
          isSubmitDisabled={
            Boolean(deleteReason) || isDeleting || (hasAssets && !confirmationMatches)
          }
          isSubmitLoading={isDeleting}
          submitButtonTestId="confirm-delete-button"
        />
      </ModalFooter>
    </Modal>
  );
};

export default DeleteCollectionModal;
