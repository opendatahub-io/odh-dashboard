import React from 'react';
import { Alert, AlertActionCloseButton } from '@patternfly/react-core';
import { useIsAreaAvailable, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useBrowserStorage } from '@odh-dashboard/ui-core/utilities';
import PipelineMigrationNoteLinks from '#~/concepts/pipelines/content/PipelineMigrationNoteLinks';
import { PRODUCT_IDENTITY_NAME } from '#~/utilities/const';

export const InvalidArgoDeploymentAlert: React.FC = () => {
  const [invalidArgoDeploymentAlertDismissed, setInvalidArgoDeploymentAlertDismissed] =
    useBrowserStorage('invalidArgoDeploymentAlertDismissed', false, true, true);

  const showMessage =
    useIsAreaAvailable(SupportedArea.DS_PIPELINES_ARGO_INVALID).status &&
    !invalidArgoDeploymentAlertDismissed;

  if (!showMessage) {
    return null;
  }

  return (
    <Alert
      data-testid="invalid-argo-alert"
      actionLinks={<PipelineMigrationNoteLinks />}
      actionClose={
        <AlertActionCloseButton onClose={() => setInvalidArgoDeploymentAlertDismissed(true)} />
      }
      isInline
      variant="warning"
      title="Pipelines enablement failed"
    >
      Pipelines could not be enabled because a version of Argo Workflows that is not managed by Red
      Hat is installed on your cluster. To learn more, view the {PRODUCT_IDENTITY_NAME} 2.9
      documentation.
    </Alert>
  );
};
