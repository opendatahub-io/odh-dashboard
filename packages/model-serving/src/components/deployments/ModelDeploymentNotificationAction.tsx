import React from 'react';
import { Alert, AlertActionCloseButton, Flex } from '@patternfly/react-core';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import DeploymentStatusModal from './DeploymentStatusModal';
import type { Deployment } from '../../../extension-points';
import { useNavigateToDeploymentWizard } from '../deploymentWizard/useNavigateToDeploymentWizard';
import {
  MODEL_NOTIFICATION_ACTION_PARAM,
  MODEL_NOTIFICATION_UID_PARAM,
  useKueueDeploymentAlerts,
} from '../../hooks/useKueueDeploymentAlerts';

const RedeployFromNotification: React.FC<{ deployment: Deployment }> = ({ deployment }) => {
  const navigateToWizard = useNavigateToDeploymentWizard(
    deployment,
    undefined,
    undefined,
    undefined,
    undefined,
    { replace: true },
  );
  const started = React.useRef(false);
  const [canUpdate, accessLoaded] = useAccessReview({
    group: deployment.model.apiVersion.split('/')[0],
    resource:
      deployment.model.kind === 'LLMInferenceService'
        ? 'llminferenceservices'
        : 'inferenceservices',
    verb: 'update',
    namespace: deployment.model.metadata.namespace,
    name: deployment.model.metadata.name,
  });

  React.useEffect(() => {
    if (accessLoaded && canUpdate && !started.current) {
      started.current = true;
      navigateToWizard(deployment.model.metadata.namespace);
    }
  }, [deployment.model.metadata.namespace, navigateToWizard, accessLoaded, canUpdate]);

  return accessLoaded && !canUpdate ? (
    <Flex direction={{ default: 'column' }} className="pf-v6-u-px-lg">
      <Alert
        isInline
        variant="warning"
        title="You do not have permission to edit this model deployment."
      />
    </Flex>
  ) : null;
};

const ModelDeploymentNotificationAction: React.FC<{
  deployments?: Deployment[];
  loaded: boolean;
  hasErrors?: boolean;
}> = ({ deployments, loaded, hasErrors = false }) => {
  useKueueDeploymentAlerts(deployments, loaded);

  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const action = params.get(MODEL_NOTIFICATION_ACTION_PARAM);
  const uid = params.get(MODEL_NOTIFICATION_UID_PARAM);
  if (!uid || (action !== 'details' && action !== 'redeploy')) return null;

  const deployment = deployments?.find(({ model }) => model.metadata.uid === uid);
  if (!deployment && (!loaded || hasErrors)) return null;

  const close = () => {
    const next = new URLSearchParams(params);
    next.delete(MODEL_NOTIFICATION_ACTION_PARAM);
    next.delete(MODEL_NOTIFICATION_UID_PARAM);
    setParams(next, { replace: true });
  };

  if (!deployment) {
    return (
      <Flex direction={{ default: 'column' }} className="pf-v6-u-px-lg">
        <Alert
          isInline
          variant="warning"
          title="Model deployment not found"
          actionClose={<AlertActionCloseButton onClose={close} />}
        >
          The model deployment associated with this notification could not be found in this project.
          Check the current deployments in this project.
        </Alert>
      </Flex>
    );
  }
  return action === 'details' ? (
    <DeploymentStatusModal deployment={deployment} onClose={close} />
  ) : (
    <RedeployFromNotification key={location.key} deployment={deployment} />
  );
};

export default ModelDeploymentNotificationAction;
