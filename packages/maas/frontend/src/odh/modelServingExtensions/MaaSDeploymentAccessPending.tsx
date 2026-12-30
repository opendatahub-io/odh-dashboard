import React from 'react';
import type { LLMdDeployment } from '@odh-dashboard/llmd-serving/types';
import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import { FlexItem, Label } from '@patternfly/react-core';
import MaaSAccessPending from '~/app/shared/MaaSAccessPending';
import type { ModelReference } from '~/app/types/subscriptions';
import { maasModelRefModel } from './maasModelRefModel';

type MaaSModelRef = K8sResourceCommon & {
  spec?: { modelRef?: ModelReference };
  status?: { phase?: string; conditions?: { type: string; status: string }[] };
};

const MaaSDeploymentAccessPending: React.FC<{ deployment: LLMdDeployment }> = ({ deployment }) => {
  const { name, namespace } = deployment.model.metadata;
  const watch = React.useMemo(() => ({ namespace, kind: maasModelRefModel.kind }), [namespace]);
  const [modelRefs, loaded, error] = useK8sWatchResourceList<MaaSModelRef[]>(
    watch,
    maasModelRefModel,
  );
  if (error) {
    return (
      <FlexItem>
        <Label isCompact>Status unavailable</Label>
      </FlexItem>
    );
  }
  if (!loaded) {
    return null;
  }

  const modelRef = modelRefs.find(
    ({ spec }) => spec?.modelRef?.kind === deployment.model.kind && spec.modelRef.name === name,
  );
  const conditions = modelRef?.status?.conditions;
  const ready = conditions?.find(({ type }) => type === 'Ready');
  const governanceAttached = conditions?.find(({ type }) => type === 'GovernanceAttached');
  const isReady = ready ? ready.status === 'True' : modelRef?.status?.phase === 'Ready';

  return isReady && governanceAttached?.status === 'True' ? null : (
    <MaaSAccessPending isMissingModelRef={!modelRef} />
  );
};

export default MaaSDeploymentAccessPending;
