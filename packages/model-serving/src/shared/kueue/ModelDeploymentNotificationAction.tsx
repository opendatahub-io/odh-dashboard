import React from 'react';
import { Alert, AlertActionCloseButton } from '@patternfly/react-core';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { ModelDeploymentsContext } from '../../concepts/ModelDeploymentsContext';
import { useNavigateToDeploymentWizard } from '../../components/deploymentWizard/useNavigateToDeploymentWizard';

const ModelDeploymentNotificationAction: React.FC<{ projectsLoaded: boolean }> = ({
  projectsLoaded,
}) => {
  const { deployments, loaded, errors } = React.useContext(ModelDeploymentsContext);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const uid = params.get('modelUID');
  const redeploy = params.get('modelAction') === 'redeploy';
  const deployment = deployments?.find(({ model }) => model.metadata.uid === uid);
  const model = deployment?.model;
  const navigate = useNavigateToDeploymentWizard(
    deployment,
    undefined,
    undefined,
    undefined,
    undefined,
    { replace: true },
  );
  const [canUpdate, accessLoaded] = useAccessReview(
    {
      group: model?.apiVersion.split('/')[0],
      resource:
        model?.kind === 'LLMInferenceService' ? 'llminferenceservices' : 'inferenceservices',
      verb: 'update',
      namespace: model?.metadata.namespace,
      name: model?.metadata.name,
    },
    Boolean(redeploy && model),
  );
  const ready = projectsLoaded && loaded;
  const authorizedModel = ready && redeploy && accessLoaded && canUpdate ? model : undefined;
  const started = React.useRef<string>();
  React.useEffect(() => {
    if (authorizedModel && started.current !== location.key) {
      started.current = location.key;
      navigate(authorizedModel.metadata.namespace);
    }
  }, [authorizedModel, location.key, navigate]);
  if (!uid || !ready) return null;
  if (!deployment) {
    if (errors?.length) return null;
    const dismiss = () => {
      const next = new URLSearchParams(params);
      next.delete('modelUID');
      next.delete('modelAction');
      setParams(next, { replace: true });
    };
    return (
      <Alert
        isInline
        variant="warning"
        title="Model deployment not found"
        actionClose={<AlertActionCloseButton onClose={dismiss} />}
      />
    );
  }
  return redeploy && accessLoaded && !canUpdate ? (
    <Alert
      isInline
      variant="warning"
      title="You do not have permission to edit this model deployment."
    />
  ) : null;
};
export default ModelDeploymentNotificationAction;
