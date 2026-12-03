import React from 'react';
import { Alert, Button } from '@patternfly/react-core';
import EmbeddableConnectionWizard from '@odh-dashboard/data-connect-hub/EmbeddableConnectionWizard';
import type {
  ConnectionWizardAvailability,
  DchConnection,
} from '@odh-dashboard/data-connect-hub/types';

type DchConnectionCreatorProps = {
  namespace: string;
  isOpen: boolean;
  isDisabled?: boolean;
  isUnavailable: boolean;
  isFallback?: boolean;
  onOpen: () => void;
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
  onOpen,
  onClose,
  onCreated,
  onAvailabilityChange,
}) => (
  <>
    {isUnavailable && !isFallback ? (
      <Alert
        variant="warning"
        isInline
        title="Unable to create a connection"
        data-testid="dch-connection-wizard-unavailable"
      >
        Data Connect Hub is unavailable. Select an existing connection or try again later.
      </Alert>
    ) : null}
    {!isUnavailable ? (
      <Button
        variant="link"
        isInline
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

export default DchConnectionCreator;
