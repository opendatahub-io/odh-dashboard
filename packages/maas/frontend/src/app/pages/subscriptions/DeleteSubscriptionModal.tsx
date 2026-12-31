import * as React from 'react';
import { Stack, StackItem } from '@patternfly/react-core';
import DeleteModal from '~/app/shared/DeleteModal';
import { MaaSSubscription } from '~/app/types/subscriptions';
import { useDeleteSubscription } from '~/app/hooks/useDeleteSubscription';

type DeleteSubscriptionModalProps = {
  subscription: Pick<MaaSSubscription, 'name' | 'displayName'>;
  onClose: (deleted?: boolean) => void;
};

const DeleteSubscriptionModal: React.FC<DeleteSubscriptionModalProps> = ({
  subscription,
  onClose,
}) => {
  const { isDeleting, error, deleteSubscriptionCallback } = useDeleteSubscription();
  if (!subscription.name) {
    return null;
  }

  return (
    <DeleteModal
      title="Delete subscription?"
      onClose={() => {
        onClose();
      }}
      deleting={isDeleting}
      onDelete={async () => {
        try {
          await deleteSubscriptionCallback(subscription.name);
        } catch {
          // Error is handled by the hook and displayed in the modal
          return;
        }
        onClose(true);
      }}
      submitButtonLabel="Delete"
      deleteName={subscription.displayName || subscription.name}
      error={error}
      genericLabel
      testId="delete-subscription-modal"
    >
      <Stack hasGutter>
        <StackItem data-testid="delete-modal-confirmation-message">
          Are you sure you want to delete the subscription{' '}
          <strong>{subscription.displayName || subscription.name}</strong>?
        </StackItem>
      </Stack>
    </DeleteModal>
  );
};

export default DeleteSubscriptionModal;
