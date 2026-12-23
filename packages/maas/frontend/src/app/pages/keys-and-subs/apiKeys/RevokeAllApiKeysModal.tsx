import * as React from 'react';
import {
  Alert,
  Button,
  Form,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
  TextInput,
} from '@patternfly/react-core';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { errorCategory } from '@odh-dashboard/internal/concepts/analyticsTracking/errorTrackingUtils';
import { bulkRevokeApiKeys } from '~/app/api/api-keys';
import { useMaaSTenantOptions } from '~/app/context/MaaSTenantContext';
import useUser from '~/app/hooks/useUser';
import {
  ApiKeyBulkRevokeMode,
  ApiKeysBulkRevokedProperties,
  MaaSEvents,
} from '~/app/types/event-tracking';

type RevokeAllApiKeysModalProps = {
  onClose: (revoked: boolean) => void;
  keyCount: number;
};

const RevokeAllApiKeysModal: React.FC<RevokeAllApiKeysModalProps> = ({ onClose, keyCount }) => {
  const trackEvent = useTrackEvent();
  const { userId } = useUser();
  const tenantOptions = useMaaSTenantOptions();
  const [revoking, setRevoking] = React.useState(false);
  const [error, setError] = React.useState<Error | undefined>();
  const [value, setValue] = React.useState('');

  const isConfirmed = value.trim() === userId;

  const handleRevoke = React.useCallback(async () => {
    setRevoking(true);
    setError(undefined);

    try {
      await bulkRevokeApiKeys()(tenantOptions, userId);
      trackEvent(MaaSEvents.API_KEYS_BULK_REVOKED, {
        outcome: TrackingOutcome.submit,
        success: true,
        bulkMode: ApiKeyBulkRevokeMode.ALL_MY_KEYS,
        keyCount,
        isAdmin: false,
      } satisfies ApiKeysBulkRevokedProperties);
      onClose(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to revoke API keys';
      trackEvent(MaaSEvents.API_KEYS_BULK_REVOKED, {
        outcome: TrackingOutcome.submit,
        success: false,
        error: errorCategory(err),
        bulkMode: ApiKeyBulkRevokeMode.ALL_MY_KEYS,
        keyCount,
        isAdmin: false,
      } satisfies ApiKeysBulkRevokedProperties);
      setError(err instanceof Error ? err : new Error(message));
      setRevoking(false);
    }
  }, [onClose, userId, keyCount, trackEvent, tenantOptions]);

  const onBeforeClose = (revoked: boolean) => {
    if (revoked) {
      handleRevoke();
    } else {
      trackEvent(MaaSEvents.API_KEYS_BULK_REVOKED, {
        outcome: TrackingOutcome.cancel,
        bulkMode: ApiKeyBulkRevokeMode.ALL_MY_KEYS,
        keyCount,
        isAdmin: false,
      } satisfies ApiKeysBulkRevokedProperties);
      onClose(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={() => onBeforeClose(false)}
      variant="medium"
      data-testid="revoke-all-api-keys-modal"
    >
      <ModalHeader title="Revoke all API keys?" titleIconVariant="warning" />
      <ModalBody>
        <Stack hasGutter>
          <StackItem>
            All of your API keys will be revoked, and any applications or services currently using
            them will lose access. The keys will remain visible from within OpenShift AI, but can no
            longer be used for authentication.
          </StackItem>

          <StackItem>
            <Form>
              <FormGroup
                label={
                  <>
                    Type <b>{userId}</b> to confirm revocation:
                  </>
                }
                isRequired
                fieldId="revoke-confirmation-input"
              >
                <TextInput
                  id="revoke-confirmation-input"
                  data-testid="revoke-confirmation-input"
                  aria-label="Type your username to confirm"
                  value={value}
                  onChange={(_e, newValue) => setValue(newValue)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && isConfirmed && !revoking) {
                      handleRevoke();
                    }
                  }}
                />
              </FormGroup>
            </Form>
          </StackItem>

          {error && (
            <StackItem>
              <Alert
                data-testid="revoke-all-error-alert"
                title="Error revoking API keys"
                isInline
                variant="danger"
              >
                {error.message}
              </Alert>
            </StackItem>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button
          key="revoke-button"
          variant="danger"
          isLoading={revoking}
          isDisabled={revoking || !isConfirmed}
          onClick={() => onBeforeClose(true)}
          data-testid="revoke-keys-button"
        >
          Revoke all keys
        </Button>
        <Button
          key="cancel-button"
          variant="link"
          onClick={() => onBeforeClose(false)}
          data-testid="cancel-revoke-button"
        >
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default RevokeAllApiKeysModal;
