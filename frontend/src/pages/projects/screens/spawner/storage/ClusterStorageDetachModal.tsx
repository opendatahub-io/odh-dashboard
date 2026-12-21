import React from 'react';
import ContentModal, { ButtonAction } from '@odh-dashboard/ui-core/components/ContentModal';

interface ClusterStorageDetachModalProps {
  storageName: string;
  isNewStorage: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export const ClusterStorageDetachModal: React.FC<ClusterStorageDetachModalProps> = ({
  storageName,
  isNewStorage,
  onConfirm,
  onClose,
}) => {
  const buttonActions: ButtonAction[] = [
    {
      label: isNewStorage ? 'Remove' : 'Detach',
      onClick: onConfirm,
      variant: 'primary',
      dataTestId: 'detach-storage-modal-button',
    },
    {
      label: 'Cancel',
      onClick: onClose,
      variant: 'link',
      dataTestId: 'cancel-storage-modal-button',
    },
  ];

  const contents = (
    <div>
      The <b>{storageName}</b> storage
      {isNewStorage
        ? ' will be removed from this form. It has not been created in the cluster yet.'
        : ' and all of its resources will be detached from the workbench.'}
    </div>
  );
  return (
    <ContentModal
      onClose={onClose}
      title={isNewStorage ? 'Remove storage?' : 'Detach storage?'}
      contents={contents}
      buttonActions={buttonActions}
      dataTestId="detach-storage-modal"
      variant="small"
    />
  );
};
