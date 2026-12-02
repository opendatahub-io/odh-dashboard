import React from 'react';
import { Button, Tooltip } from '@patternfly/react-core';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import {
  type ConnectionAccessResult,
  getConnectionAccessTooltip,
} from '~/app/utilities/connectionAccess';

type CreateConnectionButtonProps = {
  namespace: string;
  onCreate: () => void;
  testId?: string;
  createAccess?: ConnectionAccessResult;
  connectionTypesAccess?: ConnectionAccessResult;
};

const CreateConnectionButton: React.FC<CreateConnectionButtonProps> = ({
  namespace,
  onCreate,
  testId,
  createAccess,
  connectionTypesAccess,
}) => {
  const checkedCreateAccess = useConnectionAccess(
    namespace,
    'create',
    'data-connections',
    createAccess === undefined,
  );
  const checkedConnectionTypesAccess = useConnectionAccess(
    namespace,
    'get',
    'data-connection-types',
    connectionTypesAccess === undefined,
  );
  const { isAllowed: canCreateConnection, loaded: createAccessLoaded } =
    createAccess ?? checkedCreateAccess;
  const { isAllowed: canGetConnectionTypes, loaded: connectionTypesAccessLoaded } =
    connectionTypesAccess ?? checkedConnectionTypesAccess;
  const loaded = createAccessLoaded && connectionTypesAccessLoaded;
  const isDisabled = !canCreateConnection || !canGetConnectionTypes || !loaded;

  const button = (
    <Button
      variant="primary"
      data-testid={testId}
      isAriaDisabled={isDisabled}
      onClick={() => {
        if (!isDisabled) {
          onCreate();
        }
      }}
    >
      Create connection
    </Button>
  );

  if (isDisabled) {
    return (
      <Tooltip
        content={
          !loaded
            ? 'Checking access...'
            : canCreateConnection
              ? getConnectionAccessTooltip('get', 'data-connection-types')
              : getConnectionAccessTooltip('create')
        }
      >
        {button}
      </Tooltip>
    );
  }

  return button;
};

export default CreateConnectionButton;
