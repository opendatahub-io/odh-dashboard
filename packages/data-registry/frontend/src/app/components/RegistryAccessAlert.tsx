import React from 'react';
import { Alert, Button } from '@patternfly/react-core';
import { UNABLE_TO_CHECK_PERMISSIONS_MESSAGE, type RegistryAccess } from '~/app/utilities/access';

type RegistryAccessAlertProps = {
  access: RegistryAccess;
};

const RegistryAccessAlert: React.FC<RegistryAccessAlertProps> = ({ access }) => {
  if (!access.error) {
    return null;
  }
  return (
    <Alert
      variant="warning"
      isInline
      title={UNABLE_TO_CHECK_PERMISSIONS_MESSAGE}
      data-testid="registry-access-error"
      actionLinks={
        <Button variant="link" onClick={() => access.refresh()}>
          Retry
        </Button>
      }
    />
  );
};

export default RegistryAccessAlert;
