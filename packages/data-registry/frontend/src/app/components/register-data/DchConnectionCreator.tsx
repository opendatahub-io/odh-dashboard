import React from 'react';
import { Alert, AlertActionLink, Button } from '@patternfly/react-core';
import EmbeddableConnectionWizard from '@odh-dashboard/data-connect-hub/EmbeddableConnectionWizard';
import type {
  ConnectionWizardAvailability,
  DchConnection,
} from '@odh-dashboard/data-connect-hub/types';

type ConnectionWizardUnavailableReason = Extract<
  ConnectionWizardAvailability,
  { status: 'unavailable' }
>['reason'];

type DchConnectionCreatorProps = {
  namespace: string;
  isOpen: boolean;
  isDisabled?: boolean;
  isUnavailable: boolean;
  isFallback?: boolean;
  unavailableReason?: ConnectionWizardUnavailableReason;
  onOpen: () => void;
  onRetry: () => void;
  onClose: () => void;
  onCreated: (connection: DchConnection, namespace: string) => void;
  onAvailabilityChange: (availability: ConnectionWizardAvailability) => void;
};

const DchConnectionCreator: React.FC<DchConnectionCreatorProps> = ({
  namespace,
  isOpen,
  isDisabled = false,
  isUnavailable,
  isFallback = false,
  unavailableReason,
  onOpen,
  onRetry,
  onClose,
  onCreated,
  onAvailabilityChange,
}) => {
  const isRetryable = unavailableReason === 'remote' || unavailableReason === 'backend';
  const shouldShowUnavailableAlert = isUnavailable && (!isFallback || isRetryable);

  return (
    <>
      {shouldShowUnavailableAlert ? (
        <Alert
          variant="warning"
          isInline
          title="Unable to create a connection"
          data-testid="dch-connection-wizard-unavailable"
          actionLinks={
            isRetryable ? (
              <AlertActionLink onClick={onRetry} data-testid="dch-connection-wizard-retry">
                Retry
              </AlertActionLink>
            ) : undefined
          }
        >
          Data Connect Hub is unavailable. Select an existing connection or try again later.
        </Alert>
      ) : null}
      {!isUnavailable ? (
        <Button
          variant="tertiary"
          isDisabled={isDisabled}
          onClick={onOpen}
          data-testid="create-connection-button"
        >
          Create connection
        </Button>
      ) : null}
      <EmbeddableConnectionWizard
        isOpen={isOpen}
        namespace={namespace}
        tearsheetStackLevel={1}
        onCreated={onCreated}
        onClose={onClose}
        onAvailabilityChange={onAvailabilityChange}
      />
    </>
  );
};

export default DchConnectionCreator;
