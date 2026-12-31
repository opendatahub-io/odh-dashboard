import React from 'react';
import { Alert, Bullseye, Spinner } from '@patternfly/react-core';
import { Tearsheet, TearsheetBody, TearsheetHeader } from '@patternfly/react-component-groups';
import CreateConnectionWizard, {
  type ConnectionWizardEditCloseOutcome,
  type CreateConnectionFormData,
} from '~/app/components/CreateConnectionWizard/CreateConnectionWizard';
import { useConnectionCredentials } from '~/app/hooks/useConnectionCredentials';
import type { Connection, UpdateConnectionRequest } from '~/app/types';

type EditConnectionWizardProps = {
  isOpen: boolean;
  namespace: string;
  connection?: Connection;
  onClose: (outcome: ConnectionWizardEditCloseOutcome) => void;
  onUpdate?: (
    data: UpdateConnectionRequest,
    selectedNamespace: string,
    connectionId: string,
  ) => Connection | void | Promise<Connection | void>;
};

const EditConnectionWizard: React.FC<EditConnectionWizardProps> = ({
  isOpen,
  namespace,
  connection,
  onClose,
  onUpdate,
}) => {
  const [credentials, credentialsLoaded, credentialsError] = useConnectionCredentials(
    namespace,
    connection?.metadata.id ?? '',
    isOpen && Boolean(connection),
  );

  const initialFormData = React.useMemo<Partial<CreateConnectionFormData>>(
    () =>
      connection
        ? {
            name: connection.resource.name,
            description: connection.resource.description ?? undefined,
            data_connection_type_id: connection.resource.data_connection_type_id,
            format: connection.resource.format,
            credentials: {
              secret: connection.resource.credentials_ref.secret,
              properties: credentials ?? {},
            },
            properties: connection.resource.properties ?? {},
          }
        : {},
    [connection, credentials],
  );

  if (!isOpen || !connection) {
    return null;
  }

  if (!credentialsLoaded && !credentialsError) {
    return (
      <Tearsheet
        isOpen
        onClose={() => onClose('cancelled')}
        onEscapePress={() => onClose('cancelled')}
        data-testid="edit-connection-wizard-loading-tearsheet"
        modalProps={{ disableFocusTrap: true }}
      >
        <TearsheetHeader title="Edit connection" />
        <TearsheetBody>
          <Bullseye>
            <Spinner
              aria-label="Loading connection credentials"
              data-testid="edit-connection-wizard-loading"
            />
          </Bullseye>
        </TearsheetBody>
      </Tearsheet>
    );
  }

  if (credentialsError) {
    return (
      <Tearsheet
        isOpen
        onClose={() => onClose('cancelled')}
        onEscapePress={() => onClose('cancelled')}
        data-testid="edit-connection-wizard-error-tearsheet"
        modalProps={{ disableFocusTrap: true }}
      >
        <TearsheetHeader title="Edit connection" />
        <TearsheetBody>
          <Alert variant="danger" isInline title="Unable to load connection credentials">
            {credentialsError.message}
          </Alert>
        </TearsheetBody>
      </Tearsheet>
    );
  }

  return (
    <CreateConnectionWizard
      key={connection.metadata.id}
      isOpen
      namespace={namespace}
      mode="edit"
      connectionId={connection.metadata.id}
      initialFormData={initialFormData}
      onClose={onClose}
      onUpdate={
        onUpdate ??
        (() => {
          throw new Error('Connection update handler is not configured');
        })
      }
    />
  );
};

export default EditConnectionWizard;
