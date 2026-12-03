import React from 'react';
import {
  Alert,
  Button,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
  TextInput,
} from '@patternfly/react-core';
import { is403Error } from '~/app/api/dataRegistry';
import { GuardedButton } from '~/app/components/AccessAction';
import {
  registryAccessBlockReason,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';

type DeleteAssetModalProps = {
  assetName: string;
  access: RegistryAccess;
  onDelete: () => Promise<void>;
  onClose: () => void;
};

const DeleteAssetModal: React.FC<DeleteAssetModalProps> = ({
  assetName,
  access,
  onDelete,
  onClose,
}) => {
  const deleteReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this data asset'),
  );
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [error, setError] = React.useState<string>();
  const [confirmation, setConfirmation] = React.useState('');

  const handleDelete = React.useCallback(async () => {
    if (deleteReason || confirmation !== assetName) {
      return;
    }
    setIsDeleting(true);
    setError(undefined);
    try {
      await onDelete();
    } catch (e) {
      if (is403Error(e)) {
        setError(registryPermissionDeniedMessage('delete', 'this data asset'));
        access.refresh();
      } else {
        setError(e instanceof Error ? e.message : 'Failed to delete asset');
      }
      setIsDeleting(false);
    }
  }, [access, assetName, confirmation, deleteReason, onDelete]);

  return (
    <Modal
      isOpen
      onClose={isDeleting ? undefined : onClose}
      variant="medium"
      data-testid="delete-asset-modal"
    >
      <ModalHeader title="Delete data asset?" titleIconVariant="warning" />
      <ModalBody>
        <Stack hasGutter>
          <StackItem>
            <p>
              The <strong>{assetName}</strong> data asset will be deleted.
            </p>
          </StackItem>
          <StackItem>
            <FormGroup
              label={
                <>
                  To confirm deletion, type <strong>{assetName}</strong>&#58;
                  <span aria-hidden="true" className="pf-v6-u-text-color-status-danger">
                    *
                  </span>
                </>
              }
              fieldId="delete-asset-confirmation"
            >
              <TextInput
                id="delete-asset-confirmation"
                value={confirmation}
                onChange={(_event, value) => setConfirmation(value)}
                aria-label={`To confirm deletion, type ${assetName}:`}
                isRequired
                isDisabled={isDeleting}
                data-testid="delete-asset-confirmation"
              />
            </FormGroup>
          </StackItem>
          {error ? (
            <StackItem>
              <Alert variant="danger" isInline title={error} />
            </StackItem>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <GuardedButton
          variant="danger"
          onClick={() => {
            void handleDelete();
          }}
          reason={deleteReason}
          isLoading={isDeleting}
          isDisabled={isDeleting || confirmation !== assetName}
          data-testid="delete-asset-confirm"
        >
          Delete
        </GuardedButton>
        <Button variant="link" onClick={onClose} isDisabled={isDeleting}>
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default DeleteAssetModal;
