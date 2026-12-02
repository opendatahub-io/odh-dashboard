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
import {
  COLLECTION_DELETE_CONFIRMATION,
  COLLECTION_DELETE_WITH_ASSETS_BODY,
} from '~/app/utilities/collectionConstants';
import { deleteCollectionWithAssets } from '~/app/utilities/deleteCollectionWithAssets';
import { CollectionInfo } from '~/app/hooks/useCollections';

type DeleteCollectionModalProps = {
  isOpen: boolean;
  onClose: () => void;
  project: string;
  collection: CollectionInfo | null;
  onDeleted: () => void;
};

const DeleteCollectionModal: React.FC<DeleteCollectionModalProps> = ({
  isOpen,
  onClose,
  project,
  collection,
  onDeleted,
}) => {
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [error, setError] = React.useState('');
  const [confirmation, setConfirmation] = React.useState('');

  const assetCount = collection ? collection.tableCount + collection.volumeCount : 0;
  const hasAssets = assetCount > 0;

  const handleDelete = React.useCallback(async () => {
    if (!collection) {
      return;
    }
    const listed = collection.assets;
    if (listed.length !== assetCount) {
      setError(
        'The asset list does not match this collection. Nothing was deleted. Refresh and try again.',
      );
      return;
    }
    setIsDeleting(true);
    setError('');
    try {
      await deleteCollectionWithAssets(project, collection.name, listed);
      onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete collection');
    } finally {
      setIsDeleting(false);
    }
  }, [assetCount, collection, project, onDeleted, onClose]);

  const handleClose = React.useCallback(() => {
    if (!isDeleting) {
      setError('');
      setConfirmation('');
      onClose();
    }
  }, [isDeleting, onClose]);

  React.useEffect(() => {
    if (isOpen) {
      setConfirmation('');
      setError('');
    }
  }, [isOpen, collection?.name]);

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
                    if (event.key === 'Enter' && confirmationMatches && !isDeleting) {
                      handleDelete();
                    }
                  }}
                />
              </Flex>
            </StackItem>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel={hasAssets ? 'Delete collection and assets' : 'Delete'}
          submitButtonVariant="danger"
          onSubmit={handleDelete}
          onCancel={handleClose}
          isSubmitDisabled={isDeleting || (hasAssets && !confirmationMatches)}
          isSubmitLoading={isDeleting}
          submitButtonTestId="confirm-delete-button"
        />
      </ModalFooter>
    </Modal>
  );
};

export default DeleteCollectionModal;
