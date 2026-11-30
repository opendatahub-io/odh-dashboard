import React from 'react';
import { Alert, AlertActionCloseButton } from '@patternfly/react-core';
import { useLocation, useSearchParams } from 'react-router-dom';
import DeploymentStatusModal from './DeploymentStatusModal';
import type { Deployment } from '../../../extension-points';
import { useNavigateToDeploymentWizard } from '../deploymentWizard/useNavigateToDeploymentWizard';

const RedeployFromNotification: React.FC<{ deployment: Deployment }> = ({ deployment }) => {
  const navigateToWizard = useNavigateToDeploymentWizard(deployment);
  const started = React.useRef(false);

  React.useEffect(() => {
    // The existing wizard hook queues navigation until form data has loaded.
    if (!started.current) {
      started.current = true;
      navigateToWizard(deployment.model.metadata.namespace);
    }
  }, [deployment.model.metadata.namespace, navigateToWizard]);

  return null;
};

/** Resolve notification links against live data, including clicks from the drawer on another page. */
const ModelDeploymentNotificationAction: React.FC<{
  deployments?: Deployment[];
  loaded: boolean;
}> = ({ deployments, loaded }) => {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const action = params.get('modelAction');
  const uid = params.get('modelUID');
  if (!loaded || !uid || (action !== 'details' && action !== 'redeploy')) return null;

  const deployment = deployments?.find(({ model }) => model.metadata.uid === uid);
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete('modelAction');
    next.delete('modelUID');
    setParams(next, { replace: true });
  };

  if (!deployment) {
    return (
      <Alert
        isInline
        variant="warning"
        title="Model deployment is no longer available"
        actionClose={<AlertActionCloseButton onClose={close} />}
      >
        The deployment referenced by this notification could not be found in this project.
      </Alert>
    );
  }
  return action === 'details' ? (
    <DeploymentStatusModal deployment={deployment} onClose={close} />
  ) : (
    <RedeployFromNotification key={location.key} deployment={deployment} />
  );
};

export default ModelDeploymentNotificationAction;
