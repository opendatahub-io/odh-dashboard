import React from 'react';
import { Button, FlexItem, Label, Popover } from '@patternfly/react-core';
import { PendingIcon } from '@patternfly/react-icons';

type MaaSAccessPendingProps = {
  isMissingModelRef?: boolean;
  onOpen?: () => void;
};

const MaaSAccessPending: React.FC<MaaSAccessPendingProps> = ({ isMissingModelRef, onOpen }) => (
  <FlexItem>
    <Popover
      headerContent="Pending"
      bodyContent={
        <>
          Consumers can&apos;t access this model yet.{' '}
          {isMissingModelRef && 'A MaaSModelRef is required to register the model. '}A MaaS admin
          must attach a subscription and an authorization policy in <strong>MaaS Governance</strong>
          . The HTTPRoute must also be ready.
        </>
      }
      data-testid="maas-access-pending-popover"
      onShow={onOpen}
    >
      <Button
        variant="plain"
        size="sm"
        aria-label="MaaS access pending"
        data-testid="maas-access-pending"
      >
        <Label color="purple" isCompact>
          <PendingIcon />
        </Label>
      </Button>
    </Popover>
  </FlexItem>
);

export default MaaSAccessPending;
