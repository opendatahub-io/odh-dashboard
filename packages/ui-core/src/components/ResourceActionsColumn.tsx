import * as React from 'react';
import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import { Button, Tooltip } from '@patternfly/react-core';
import { BanIcon } from '@patternfly/react-icons';
import { ActionsColumn } from '@patternfly/react-table';

type Props = Omit<React.ComponentProps<typeof ActionsColumn>, 'resource'> & {
  resource: K8sResourceCommon;
};

const ResourceActionsColumn: React.FC<Props> = ({ resource, ...props }) =>
  !resource.metadata?.deletionTimestamp ? (
    <ActionsColumn {...props} />
  ) : (
    <Tooltip
      content={
        <>
          This resource is marked for deletion:{' '}
          {/* A plain <time> inherits the tooltip's inverse text color; PF Timestamp forces the regular text color. */}
          <time dateTime={resource.metadata.deletionTimestamp} data-testid="deletion-timestamp">
            {new Date(resource.metadata.deletionTimestamp).toLocaleString()}
          </time>
        </>
      }
    >
      <Button
        icon={<BanIcon />}
        variant="plain"
        isAriaDisabled
        aria-label="This resource is marked for deletion."
      />
    </Tooltip>
  );

export default ResourceActionsColumn;
