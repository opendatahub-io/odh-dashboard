import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared';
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

  const [globalTemplates, globalTemplatesLoaded] = useServingRuntimeTemplates();
  const needsServingRuntimeTemplates = deployMethods.some((ext) =>
    PLATFORMS_REQUIRING_SERVING_RUNTIME_TEMPLATES.has(ext.properties.platform),
  );
  const isMissingTemplates =
    needsServingRuntimeTemplates && globalTemplates.length === 0 && globalTemplatesLoaded;

  // Gate the deploy action on the caller's create permission in the target project. The
  // reviews are keyed on the namespace, so they re-run when the effective project changes.
  const namespace = project?.metadata.name;
  const platforms = deployMethods.map((ext) => ext.properties.platform);
  const [canCreateKserve, kserveReviewLoaded, kserveReviewErrored] = useDeploymentModelAccess(
    SupportedArea.K_SERVE,
    'create',
    namespace,
    platforms.includes(SupportedArea.K_SERVE) && !!namespace,
  );
  const [canCreateLlmd, llmdReviewLoaded, llmdReviewErrored] = useDeploymentModelAccess(
    SupportedArea.LLMD_SERVING,
    'create',
    namespace,
    platforms.includes(SupportedArea.LLMD_SERVING) && !!namespace,
  );
  const activeReviews: [boolean, boolean, boolean][] = [];
  if (platforms.includes(SupportedArea.K_SERVE) && namespace) {
    activeReviews.push([canCreateKserve, kserveReviewLoaded, kserveReviewErrored]);
  }
  if (platforms.includes(SupportedArea.LLMD_SERVING) && namespace) {
    activeReviews.push([canCreateLlmd, llmdReviewLoaded, llmdReviewErrored]);
  }
  // Pending and failed reviews deny: the button stays disabled while the create permission
  // is being checked (or re-checked after a project or identity change) and when denied.
  // However, if any deploy method is for a platform we don't gate (e.g. NIM, which has
  // no SSAR check because it's not in DEPLOYMENT_MODEL_RESOURCES), the button stays
  // enabled — the ungated platform is available even when the gated ones deny.
  // Derived from GATED_DEPLOYMENT_PLATFORMS so adding a new gated platform
  // automatically removes it from the ungated exemption.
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

  const disabled =
    isMissingTemplates || isKueueDisabled || isMissingDeployMethods || isCreateBlocked;
  const disabledReason = isCreateBlocked
    ? reviewsSettled
      ? hasGenuineDenial
        ? 'Deploying models is not available in this project. Contact your administrator if you believe you should have access.'
        : 'Unable to verify your permission to deploy models in this project. Try again later.'
      : 'Checking your permission to deploy models in this project…'
    : isMissingTemplates
    ? 'At least one serving runtime must be enabled to deploy a model. Contact your administrator.'
    : isKueueDisabled
    ? 'Kueue is not enabled. Contact your administrator.'
    : isMissingDeployMethods
    ? 'At least one model serving platform must be enabled to deploy a model. Contact your administrator.'
    : 'Deploying a model is not possible. Contact your administrator.';

  return { disabled, disabledReason };
};
