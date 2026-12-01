import { useContext } from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { useServingRuntimeTemplates } from './servingRuntimeTemplates/useServingRuntimeTemplates';
import { useModelServingDeployMethods } from './useModelServingDeployMethods';
import { useDeploymentModelAccess, GATED_DEPLOYMENT_PLATFORMS } from './deploymentAccess';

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

  const { isKueueDisabled } = useKueueConfiguration(project ?? undefined);

  const { deploymentPolicy } = useContext(ModelServingDataContext);
  const supportsTemplates = deploymentPolicy?.supportsTemplates !== false;
  const [globalTemplates, globalTemplatesLoaded] = useServingRuntimeTemplates(
    undefined,
    supportsTemplates,
  );
  const needsServingRuntimeTemplates = deployMethods.some((ext) =>
    PLATFORMS_REQUIRING_SERVING_RUNTIME_TEMPLATES.has(ext.properties.platform),
  );
  const platforms = deployMethods
    .map((ext) => ext.properties.platform)
    .filter(
      (platform) =>
        supportsTemplates || !PLATFORMS_REQUIRING_SERVING_RUNTIME_TEMPLATES.has(platform),
    );
  const isMissingTemplates =
    needsServingRuntimeTemplates &&
    (supportsTemplates ? globalTemplates.length === 0 && globalTemplatesLoaded : !platforms.length);

  // Gate the deploy action on the caller's create permission in the target project.
  const namespace = project?.metadata.name;
  const shouldReview = deploymentPolicy?.reviewCreateAccess !== false && !!namespace;
  const reviewKserve = shouldReview && platforms.includes(SupportedArea.K_SERVE);
  const reviewLlmd = shouldReview && platforms.includes(SupportedArea.LLMD_SERVING);
  const [canCreateKserve, kserveReviewLoaded, kserveReviewErrored] = useDeploymentModelAccess(
    SupportedArea.K_SERVE,
    'create',
    namespace,
    undefined,
    reviewKserve,
  );
  const [canCreateLlmd, llmdReviewLoaded, llmdReviewErrored] = useDeploymentModelAccess(
    SupportedArea.LLMD_SERVING,
    'create',
    namespace,
    undefined,
    reviewLlmd,
  );
  const activeReviews: [boolean, boolean, boolean][] = [];
  if (reviewKserve) {
    activeReviews.push([canCreateKserve, kserveReviewLoaded, kserveReviewErrored]);
  }
  if (reviewLlmd) {
    activeReviews.push([canCreateLlmd, llmdReviewLoaded, llmdReviewErrored]);
  }
  // A platform we don't gate (e.g. NIM, which has no SSAR check because it's not in
  // DEPLOYMENT_MODEL_RESOURCES) keeps the button enabled even when the gated ones deny.
  const hasUngatedPlatform = platforms.some(
    (platform) => !GATED_DEPLOYMENT_PLATFORMS.has(platform),
  );
  const isCreateBlocked =
    !hasUngatedPlatform && activeReviews.length > 0 && !activeReviews.some(([allowed]) => allowed);
  const reviewsSettled = activeReviews.every(([, loaded]) => loaded);
  // A settled review that neither allowed nor errored is a genuine RBAC denial; an
  // errored one means the verdict could not be verified (checkAccess outage, retry
  // exhaustion). The disabled copy must not assert a permissions problem for the latter.
  const hasGenuineDenial = activeReviews.some(
    ([allowed, loaded, errored]) => loaded && !allowed && !errored,
  );
  const hasUnverifiableReview = activeReviews.some(
    ([allowed, loaded, errored]) => loaded && !allowed && errored,
  );

  const disabled =
    isMissingTemplates || isKueueDisabled || isMissingDeployMethods || isCreateBlocked;
  const disabledReason = isMissingTemplates
    ? 'At least one serving runtime must be enabled to deploy a model. Contact your administrator.'
    : isKueueDisabled
    ? 'Kueue is not enabled. Contact your administrator.'
    : isMissingDeployMethods
    ? 'At least one model serving platform must be enabled to deploy a model. Contact your administrator.'
    : isCreateBlocked
    ? reviewsSettled
      ? hasGenuineDenial
        ? hasUnverifiableReview
          ? 'Deploying models is not available in this project and your permission for some platforms could not be verified. Contact your administrator if you believe you should have access.'
          : 'Deploying models is not available in this project. Contact your administrator if you believe you should have access.'
        : 'Unable to verify your permission to deploy models in this project. Try again later.'
      : 'Checking your permission to deploy models in this project…'
    : 'Deploying a model is not possible. Contact your administrator.';

  return { disabled, disabledReason };
};
