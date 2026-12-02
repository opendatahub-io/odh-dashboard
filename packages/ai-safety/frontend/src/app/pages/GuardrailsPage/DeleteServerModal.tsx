import React from 'react';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { useNotification } from '~/app/hooks/useNotification';
import { deleteGuardrailServer } from '~/app/api/guardrails';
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
    >
      <p>
        The server <strong>{server.name}</strong> and its running guardrails server pod will be
        removed from namespace <strong>{server.namespace}</strong>. Its hosted guardrail
        configurations are kept and return to the Configurations tab as detached configurations. Any
        application routing through this server will lose its protection.
      </p>
    </DeleteModal>
  );
};

export default DeleteGuardrailModal;
