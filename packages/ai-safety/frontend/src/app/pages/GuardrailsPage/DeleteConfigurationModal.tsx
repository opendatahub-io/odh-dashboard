import React from 'react';
import { Alert } from '@patternfly/react-core';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { useNotification } from '~/app/hooks/useNotification';
import { deleteGuardrailConfiguration } from '~/app/api/guardrails';
import { useCanDeleteGuardrailConfiguration } from '~/app/hooks/useGuardrailsAccess';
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

  // The name-aware delete review runs when the modal opens (the action was
  // exposed) and tells the user here when the deletion is not permitted —
  // including grants scoped to exactly this configuration's name.
  const { isAllowed: canDelete, loaded: deleteAccessLoaded } = useCanDeleteGuardrailConfiguration(
    configuration?.namespace ?? '',
    configuration?.name ?? null,
    !!configuration,
  );
  const permissionDenied = !!configuration && deleteAccessLoaded && !canDelete;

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

  const inUse =
    !configuration.attachmentsUnavailable &&
    !!(configuration.attachedServers && configuration.attachedServers.length > 0);

  const blocked = inUse || !!configuration.attachmentsUnavailable || permissionDenied;

  return (
    <DeleteModal
      title="Delete guardrail configuration?"
      onClose={onClose}
      deleting={isSubmitting}
      onDelete={onSubmit}
      deleteName={configuration.name}
      error={error ?? undefined}
      testId="delete-configuration-modal"
      typeConfirmationLabel="deletion"
      // Hide the type-to-confirm prompt when deletion is blocked — the
      // warning alert explains why; asking for confirmation of an
      // impossible action is noise. The button stays disabled for all
      // blocked cases, matching the pre-wrapper behavior.
      removeConfirmation={blocked}
      isSubmitDisabled={blocked}
    >
      {permissionDenied ? (
        <Alert
          variant="warning"
          title="Access denied"
          isInline
          data-testid="delete-configuration-permission-denied"
        >
          You do not have permission to delete the configuration {configuration.name} in namespace{' '}
          {configuration.namespace}.
        </Alert>
      ) : (
        <>
          <p>
            The configuration <strong>{configuration.name}</strong> will be permanently deleted from
            namespace <strong>{configuration.namespace}</strong>.
          </p>
          {inUse && (
            <Alert
              variant="warning"
              title="Configuration is in use"
              isInline
              className="pf-v6-u-mt-md"
              data-testid="delete-configuration-in-use"
            >
              This configuration is attached to {configuration.attachedServers?.join(', ')}.
              Deployments reference it directly — remove it from{' '}
              {configuration.attachedServers?.length === 1 ? 'that server' : 'those servers'} before
              deleting it.
            </Alert>
          )}
          {configuration.attachmentsUnavailable && (
            <Alert
              variant="info"
              title="Attachments unknown"
              isInline
              className="pf-v6-u-mt-md"
              data-testid="delete-configuration-attachments-unknown"
            >
              You do not have permission to list guardrails servers in this project, so attachment
              information is unavailable. Deletion is refused while any server references this
              configuration.
            </Alert>
          )}
          {!inUse && !configuration.attachmentsUnavailable && (
            <p>It is not attached to any server.</p>
          )}
        </>
      )}
    </DeleteModal>
  );
};

export default DeleteTemplateModal;
