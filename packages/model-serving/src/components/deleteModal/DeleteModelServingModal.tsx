import * as React from 'react';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { DeleteModal } from '@odh-dashboard/ui-core';
import { useModelResourceApi } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import {
  isModelServingDeleteModal,
  Deployment,
  type ModelServingDeleteModalComponentProps,
  type ModelServingDeleteOptions,
} from '@odh-dashboard/model-serving/extension-points';
import { useResolvedDeploymentExtension } from '../../concepts/extensionUtils';
import { useModelResourceAccess } from '../../concepts/useModelResourceAccess';

type DeleteModelServingModalProps = {
  onClose: (deleted: boolean) => void;
  deployment: Deployment;
};

// The dynamic-plugin SDK does not unwrap optional ComponentCodeRefs in ResolvedExtension's
// TypeScript type. Validate the resolved module shape before reading its default export.
const isDeleteModalComponentModule = (
  value: unknown,
): value is { default: React.ComponentType<ModelServingDeleteModalComponentProps> } =>
  typeof value === 'object' &&
  value !== null &&
  'default' in value &&
  typeof value.default === 'function';

const DeleteModelServingModal: React.FC<DeleteModelServingModalProps> = ({
  onClose,
  deployment,
}) => {
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [error, setError] = React.useState<Error | undefined>();
  const { namespace, name } = deployment.model.metadata;
  const platformId = deployment.modelServingPlatformId;
  const { allowed, reason } = useModelResourceAccess({
    verb: 'delete',
    platformId,
    namespace,
    name,
  });
  const deploymentApi = useModelResourceApi();
  const preflightRelatedResources =
    !!deploymentApi && (!deploymentApi.platformId || deploymentApi.platformId === platformId);

  const [deleteModal, deleteModalLoaded] = useResolvedDeploymentExtension(
    isModelServingDeleteModal,
    deployment,
  );

  const onBeforeClose = (deleted: boolean) => {
    onClose(deleted);
    setIsDeleting(false);
    setError(undefined);
  };

  const deletePrimaryResource = React.useCallback(
    async (options?: ModelServingDeleteOptions) => {
      if (!allowed) {
        throw new Error(reason);
      }
      if (!deleteModal) {
        throw new Error('The delete action is not available');
      }

      // Hosts that opt into deployment access reviews also preflight related-resource deletion.
      await deleteModal.properties.onDelete(
        deployment,
        preflightRelatedResources ? { ...options, preflightRelatedResources } : options,
      );
    },
    [allowed, reason, deleteModal, deployment, preflightRelatedResources],
  );

  const onDelete = async () => {
    if (!getDisplayNameFromK8sResource(deployment.model)) {
      return;
    }

    setIsDeleting(true);
    try {
      await deletePrimaryResource();
      onBeforeClose(true);
    } catch (e: unknown) {
      if (e instanceof Error) {
        setError(e);
      } else {
        setError(new Error('An unknown error occurred'));
      }
      setIsDeleting(false);
    }
  };

  const DeleteModalComponentModule = deleteModal?.properties.DeleteModalComponent;
  const ResolvedDeleteModalComponent = isDeleteModalComponentModule(DeleteModalComponentModule)
    ? DeleteModalComponentModule.default
    : undefined;
  const deleteName = getDisplayNameFromK8sResource(deployment.model);

  if (!deleteModalLoaded || !deleteModal || !deleteName) {
    return null;
  }

  return ResolvedDeleteModalComponent ? (
    <ResolvedDeleteModalComponent
      key={`${deployment.model.metadata.namespace}/${deployment.model.metadata.name}`}
      deployment={deployment}
      onClose={onBeforeClose}
      onDelete={deletePrimaryResource}
      title={deleteModal.properties.title}
      submitButtonLabel={deleteModal.properties.submitButtonLabel}
    />
  ) : (
    <DeleteModal
      title={deleteModal.properties.title}
      onClose={() => onBeforeClose(false)}
      submitButtonLabel={deleteModal.properties.submitButtonLabel}
      onDelete={onDelete}
      deleting={isDeleting}
      error={error}
      deleteName={deleteName}
    >
      The <strong>{deleteName}</strong> model deployment and its API keys will be deleted, and its
      model endpoint will no longer be available as an AI asset or MaaS.
    </DeleteModal>
  );
};
export default DeleteModelServingModal;
