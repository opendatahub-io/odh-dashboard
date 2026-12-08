import React from 'react';
import { Alert } from '@patternfly/react-core';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { useNotification } from '~/app/hooks/useNotification';
import { deleteGuardrailServer } from '~/app/api/guardrails';
import { useCanDeleteGuardrailServer } from '~/app/hooks/useGuardrailsAccess';
import { GuardrailServer } from '~/app/types';

type DeleteGuardrailModalProps = {
  server: GuardrailServer | null;
  onClose: () => void;
  onDeleted: () => void;
};

const DeleteGuardrailModal: React.FC<DeleteGuardrailModalProps> = ({
  server,
  onClose,
  onDeleted,
}) => {
  const notification = useNotification();
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  // The name-aware delete review runs when the modal opens (the action was
  // exposed) and tells the user here when the deletion is not permitted —
  // including grants scoped to exactly this server's name.
  const { isAllowed: canDelete, loaded: deleteAccessLoaded } = useCanDeleteGuardrailServer(
    server?.namespace ?? '',
    server?.name ?? null,
    !!server,
  );
  const permissionDenied = !!server && deleteAccessLoaded && !canDelete;

  React.useEffect(() => {
    if (server) {
      setError(null);
    }
  }, [server]);

  const onSubmit = React.useCallback(async () => {
    if (!server) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await deleteGuardrailServer('', server.namespace, server.name);
      notification.success(
        'Server deleted',
        `Guardrails server ${server.name} was deleted from namespace ${server.namespace}.`,
      );
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [server, notification, onDeleted]);

  if (!server) {
    return null;
  }

  return (
    <DeleteModal
      title="Delete guardrails server?"
      onClose={onClose}
      deleting={isSubmitting}
      onDelete={onSubmit}
      deleteName={server.name}
      error={error ?? undefined}
      testId="delete-server-modal"
      typeConfirmationLabel="deletion"
      removeConfirmation={permissionDenied}
      isSubmitDisabled={permissionDenied}
    >
      {permissionDenied ? (
        <Alert
          variant="warning"
          title="Access denied"
          isInline
          data-testid="delete-server-permission-denied"
        >
          You do not have permission to delete the guardrails server {server.name} in namespace{' '}
          {server.namespace}.
        </Alert>
      ) : (
        <p>
          The guardrails server <strong>{server.name}</strong> — its running pod, route, and any
          other deployment resources — will be removed from namespace{' '}
          <strong>{server.namespace}</strong>. Its configuration ConfigMaps are kept: they remain in
          the project and return to the Configurations tab as detached configurations. Any
          application routing through this server will lose its protection.
        </p>
      )}
    </DeleteModal>
  );
};

export default DeleteGuardrailModal;
