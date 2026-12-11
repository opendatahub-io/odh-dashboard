import React from 'react';
import type { LLMdDeployment } from '@odh-dashboard/llmd-serving/types';
import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import MaaSAccessPending from '~/app/shared/MaaSAccessPending';
import type { ModelReference } from '~/app/types/subscriptions';

const modelRefResource = {
  apiVersion: 'v1alpha1',
  apiGroup: 'maas.opendatahub.io',
  kind: 'MaaSModelRef',
  plural: 'maasmodelrefs',
};

type MaaSModelRef = K8sResourceCommon & {
  spec?: { modelRef?: ModelReference };
  status?: { phase?: string; conditions?: { type: string; status: string }[] };
};

const MaaSDeploymentAccessPending: React.FC<{ deployment: LLMdDeployment }> = ({ deployment }) => {
  const { name, namespace } = deployment.model.metadata;
  const watch = React.useMemo(() => ({ namespace, kind: modelRefResource.kind }), [namespace]);
  const [modelRefs, loaded, error] = useK8sWatchResourceList<MaaSModelRef[]>(
    watch,
    modelRefResource,
  );
  if (!loaded || error) {
    return null;
  }

  const modelRef = modelRefs.find(
    ({ spec }) => spec?.modelRef?.kind === deployment.model.kind && spec.modelRef.name === name,
  );
  const conditions = modelRef?.status?.conditions;
  const ready = conditions?.find(({ type }) => type === 'Ready');
  const governanceAttached = conditions?.find(({ type }) => type === 'GovernanceAttached');
  const isReady = ready ? ready.status === 'True' : modelRef?.status?.phase === 'Ready';

  return isReady && governanceAttached?.status !== 'False' ? null : (
    <MaaSAccessPending isMissingModelRef={!modelRef} />
  );
};

export default MaaSDeploymentAccessPending;
