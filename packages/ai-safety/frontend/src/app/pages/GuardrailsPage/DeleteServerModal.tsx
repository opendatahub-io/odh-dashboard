import React from 'react';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader } from '@patternfly/react-core';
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
    <Modal
      isOpen
      onClose={onClose}
      variant="small"
      aria-label="Delete guardrails server"
      data-testid="delete-server-modal"
    >
      <ModalHeader title="Delete guardrails server?" />
      <ModalBody>
        <p>
          The server <strong>{server.name}</strong> and its running guardrails server pod will be
          removed from namespace <strong>{server.namespace}</strong>. Its hosted guardrail
          configurations are kept and return to the Configurations tab as detached configurations.
          Any applications routing through this server will lose its protection.
        </p>
        {error && (
          <Alert
            variant="danger"
            title="Failed to delete server"
            isInline
            className="pf-v6-u-mt-md"
          >
            {error.message}
          </Alert>
        )}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="danger"
          onClick={onSubmit}
          isDisabled={isSubmitting}
          data-testid="delete-server-submit-button"
        >
          Delete
        </Button>
        <Button variant="link" onClick={onClose} data-testid="delete-server-cancel-button">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default DeleteGuardrailModal;
