import React from 'react';
import { Button, Flex, FlexItem } from '@patternfly/react-core';
import { PencilAltIcon } from '@patternfly/react-icons';

export const userAccessColumn = {
  label: 'User access',
  field: 'userAccess',
  sortable: false,
  info: { popover: 'The audience configured to access this model.' },
};

type ModelUserAccessProps = React.PropsWithChildren<{
  isSubscribed: boolean;
  onEdit?: () => void;
}>;

const ModelUserAccess: React.FC<ModelUserAccessProps> = ({ isSubscribed, onEdit, children }) => {
  const audience = isSubscribed ? 'Subscribed users (MaaS)' : 'Project members';

  return (
    <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
      <FlexItem>
        {onEdit ? (
          <Button
            variant="link"
            isInline
            icon={<PencilAltIcon />}
            iconPosition="end"
            onClick={onEdit}
            aria-label={`Edit user access: ${audience}`}
            data-testid="edit-model-user-access"
          >
            {audience}
          </Button>
        ) : (
          audience
        )}
      </FlexItem>
      {children}
    </Flex>
  );
};

export default ModelUserAccess;
