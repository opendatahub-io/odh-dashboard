import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared';
import { useServingRuntimeTemplates } from './servingRuntimeTemplates/useServingRuntimeTemplates';
import { useModelServingDeployMethods } from './useModelServingDeployMethods';
import { useModelResourceAccess } from './useModelResourceAccess';

/** Platforms whose deploy path still depends on serving-runtime templates. */
const PLATFORMS_REQUIRING_SERVING_RUNTIME_TEMPLATES = new Set(['kserve']);

export const useCanMakeNewDeployment = (
  project?: ProjectKind | null,
): {
  disabled: boolean;
  disabledReason: string;
} => {
  const { deployMethods, hasDeployMethods } = useModelServingDeployMethods();
  const isMissingDeployMethods = !hasDeployMethods;
  const singleMethod = deployMethods.length === 1 ? deployMethods[0] : undefined;
  const createAccess = useModelResourceAccess({
    verb: 'create',
    platformId: singleMethod?.properties.platform,
    namespace: project?.metadata.name,
    enabled: !!singleMethod,
  });

  const { isKueueDisabled } = useKueueConfiguration(project ?? undefined);

  const [globalTemplates, globalTemplatesLoaded] = useServingRuntimeTemplates();
  const needsServingRuntimeTemplates = deployMethods.some((ext) =>
    PLATFORMS_REQUIRING_SERVING_RUNTIME_TEMPLATES.has(ext.properties.platform),
  );
  const isMissingTemplates =
    needsServingRuntimeTemplates && globalTemplates.length === 0 && globalTemplatesLoaded;

  // The all-projects action opens the project chooser. The wizard reviews the selected target.
  const accessReason =
    project && singleMethod && !createAccess.allowed ? createAccess.reason : undefined;
  const disabled =
    isMissingTemplates || isKueueDisabled || isMissingDeployMethods || !!accessReason;
  const disabledReason = isMissingTemplates
    ? 'At least one serving runtime must be enabled to deploy a model. Contact your administrator.'
    : isKueueDisabled
    ? 'Kueue is not enabled. Contact your administrator.'
    : isMissingDeployMethods
    ? 'At least one model serving platform must be enabled to deploy a model. Contact your administrator.'
    : accessReason ?? 'Deploying a model is not possible. Contact your administrator.';

  return { disabled, disabledReason };
};
