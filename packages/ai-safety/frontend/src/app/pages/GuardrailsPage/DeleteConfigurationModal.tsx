import React from 'react';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader } from '@patternfly/react-core';
import { useNotification } from '~/app/hooks/useNotification';
import { deleteGuardrailConfiguration } from '~/app/api/guardrails';
import { GuardrailConfiguration } from '~/app/types';

type DeleteTemplateModalProps = {
  configuration: GuardrailConfiguration | null;
  onClose: () => void;
  onDeleted: () => void;
};

const DeleteTemplateModal: React.FC<DeleteTemplateModalProps> = ({
  configuration,
  onClose,
  onDeleted,
}) => {
  const notification = useNotification();
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  React.useEffect(() => {
    if (configuration) {
      setError(null);
    }
  }, [configuration]);

  const onSubmit = React.useCallback(async () => {
    if (!configuration) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await deleteGuardrailConfiguration('', configuration.namespace, configuration.name);
      notification.success(
        'Configuration deleted',
        `Guardrail configuration ${configuration.name} was deleted from namespace ${configuration.namespace}.`,
      );
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [configuration, notification, onDeleted]);

  if (!configuration) {
    return null;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="small"
      aria-label="Delete guardrail configuration"
      data-testid="delete-configuration-modal"
    >
      <ModalHeader title="Delete guardrail configuration?" />
      <ModalBody>
        <p>
          The configuration <strong>{configuration.name}</strong> will be permanently deleted from
          namespace <strong>{configuration.namespace}</strong>.
        </p>
        {configuration.attachedServers && configuration.attachedServers.length > 0 ? (
          <Alert
            variant="warning"
            title="Configuration is in use"
            isInline
            className="pf-v6-u-mt-md"
            data-testid="delete-configuration-in-use"
          >
            This configuration is attached to {configuration.attachedServers.join(', ')}.
            Deployments reference it directly — remove it from{' '}
            {configuration.attachedServers.length === 1 ? 'that deployment' : 'those deployments'}{' '}
            before deleting it.
          </Alert>
        ) : (
          <p>It is not attached to any deployment.</p>
        )}
        {error && (
          <Alert
            variant="danger"
            title="Failed to delete configuration"
            isInline
            className="pf-v6-u-mt-md"
            data-testid="delete-configuration-error"
          >
            {error.message}
          </Alert>
        )}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="danger"
          onClick={onSubmit}
          isDisabled={
            isSubmitting ||
            !!(configuration.attachedServers && configuration.attachedServers.length > 0)
          }
          data-testid="delete-configuration-submit-button"
        >
          Delete
        </Button>
        <Button variant="link" onClick={onClose} data-testid="delete-configuration-cancel-button">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default DeleteTemplateModal;
