import { Stack, StackItem } from '@patternfly/react-core';
import * as React from 'react';
import DeleteModal from '~/app/shared/DeleteModal';
import { MaaSAuthPolicy } from '~/app/types/subscriptions';
import { useDeleteAuthPolicy } from '~/app/hooks/useDeleteAuthPolicy';

type DeleteAuthPolicyModalProps = {
  authPolicy: Pick<MaaSAuthPolicy, 'name' | 'displayName'>;
  onClose: (deleted?: boolean) => void;
};

const DeleteAuthPolicyModal: React.FC<DeleteAuthPolicyModalProps> = ({ authPolicy, onClose }) => {
  const { isDeleting, error, deleteAuthPolicyCallback } = useDeleteAuthPolicy();
  if (!authPolicy.name) {
    return null;
  }
  return (
    <DeleteModal
      title="Delete policy?"
      onClose={() => {
        onClose();
      }}
      deleting={isDeleting}
      onDelete={async () => {
        try {
          await deleteAuthPolicyCallback(authPolicy.name);
        } catch {
          // Error is handled by the hook and displayed in the modal
          return;
        }
        onClose(true);
      }}
      deleteName={authPolicy.displayName || authPolicy.name}
      genericLabel
      testId="delete-auth-policy-modal"
      error={error}
    >
      <Stack hasGutter>
        <StackItem data-testid="delete-modal-confirmation-message">
          Are you sure you want to delete the policy{' '}
          <strong>{authPolicy.displayName || authPolicy.name}</strong>?
        </StackItem>
      </Stack>
    </DeleteModal>
  );
};

export default DeleteAuthPolicyModal;
