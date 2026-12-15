import React from 'react';
import { Alert } from '@patternfly/react-core';
import RegistryAccessAlert from '~/app/components/RegistryAccessAlert';
import type { RegistryAccess } from '~/app/utilities/access';

type RegistrySubmitNoticeProps = {
  access: RegistryAccess;
  reason?: string;
};

const RegistrySubmitNotice: React.FC<RegistrySubmitNoticeProps> = ({ access, reason }) => {
  if (access.error) {
    return <RegistryAccessAlert access={access} />;
  }
  if (!reason) {
    return null;
  }
  return <Alert variant="warning" isInline title={reason} data-testid="registry-submit-notice" />;
};

export default RegistrySubmitNotice;
