import { useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import React from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { getDeploymentWizardRoute } from './utils';
import { useExtractFormDataFromDeployment } from './useExtractFormDataFromDeployment';
import { InitialWizardFormData } from '../../shared/types/form-data';
import {
  fireDeployWizardStarted,
  getDeployWizardStartedProperties,
  type DeployWizardNavSource,
} from '../../shared/tracking/deployWizardTracking';
import { type Deployment } from '../../../extension-points';

/**
 * Custom hook that provides a navigation function to the deployment wizard.
 * This hook handles loading form data from existing deployments and ensures
 * all data is ready before navigating to the wizard.
 *
 * @param deployment - Optional deployment object for editing existing deployments.
 *                     If provided, the hook will extract form data from this deployment
 *                     and wait for it to load before allowing navigation.
 * @param initialData - Optional initial data to prefill data in the wizard.
 * @param returnRouteValue - Optional return route value to use instead of the current location pathname.
 * @param options - Navigation options; replace replaces the current browser-history entry.
 * @returns A memoized navigation function that takes a project name and navigates
 *          to the deployment wizard with the appropriate state data.
 *
 * @example
 * ```tsx
 * // For creating a new deployment
 * const navigateToWizard = useNavigateToDeploymentWizard();
 *
 * const handleCreate = () => {
 *   navigateToWizard('my-project');
 * };
 *
 * // For editing an existing deployment
 * const navigateToEdit = useNavigateToDeploymentWizard(existingDeployment);
 *
 * const handleEdit = () => {
 *   navigateToEdit('my-project');
 * };
 *
 * // For creating a new deployment with a custom return route
 * const navigateToWizard = useNavigateToDeploymentWizard(undefined, undefined,'/ai-hub/models/deployments/');
 *
 * const handleCreate = () => {
 *   navigateToWizard('my-project');
 * };
 * ```
 *
 * @remarks
 * - The hook automatically handles loading states when editing deployments
 * - Navigation is delayed if form data is still loading
 * - Errors during form data extraction prevent navigation
 * - The hook includes return route information for proper navigation flow
 */
export const useNavigateToDeploymentWizard = (
  deployment?: Deployment | null,
  initialData?: InitialWizardFormData | null,
  returnRouteValue?: string,
  cancelReturnRouteValue?: string,
  navSource?: DeployWizardNavSource,
  options?: { replace?: boolean },
): ((projectName?: string, initialDataOnNavigate?: InitialWizardFormData | null) => void) => {
  const navigate: NavigateFunction = useNavigate();
  const trackEvent = useTrackEvent();
  const isYAMLViewerEnabled = useIsAreaAvailable(SupportedArea.YAML_VIEWER).status;
  const fromCatalog = navSource?.fromCatalog;
  const catalogModelId = navSource?.catalogModelId;
  const extraDeployTrackingProperties = navSource?.extraDeployTrackingProperties;
  const fromProject = navSource?.fromProject;
  const fromProjectNavigator = navSource?.fromProjectNavigator;

  // Load hooks needed for the deployment wizard
  const { formData, loaded, errors } = useExtractFormDataFromDeployment(deployment);
  const location = useLocation();
  let returnRoute = returnRouteValue ?? location.pathname;
  if (returnRoute.includes('projects')) {
    returnRoute += '?section=model-server';
  }
  let cancelReturnRoute = cancelReturnRouteValue ?? location.pathname;
  if (cancelReturnRoute.includes('projects')) {
    cancelReturnRoute += '?section=model-server';
  }

  // Track pending navigation requests while waiting for form data to load
  const [pendingNavigate, setPendingNavigate] = React.useState<
    | {
        projectName?: string;
        initialData?: InitialWizardFormData | null;
        deploymentUid?: string | null;
      }
    | undefined
  >(undefined);

  // Extract the navigation logic into a reusable callback
  const executeNavigation = React.useCallback(
    (projectName?: string, initialDataOnNavigate?: InitialWizardFormData | null): void => {
      const mergedInitialData: InitialWizardFormData = {
        ...(formData ?? {}),
        ...(initialData ?? {}),
        ...(initialDataOnNavigate ?? {}),
        // If extraction failed for an existing deployment, auto-fallback to YAML edit mode
        viewMode:
          deployment && errors && errors.length > 0 && isYAMLViewerEnabled
            ? 'yaml-edit'
            : undefined,
      };

      fireDeployWizardStarted(
        trackEvent,
        getDeployWizardStartedProperties({
          navSource: {
            fromCatalog,
            catalogModelId,
            extraDeployTrackingProperties,
            fromProject,
            fromProjectNavigator,
          },
          projectName,
          isEditMode: Boolean(deployment),
          validatedConfigurations: mergedInitialData.validatedConfigurations,
        }),
      );

      navigate(getDeploymentWizardRoute(), {
        replace: options?.replace ?? false,
        state: {
          initialData: mergedInitialData,
          existingDeployment: deployment,
          returnRoute,
          cancelReturnRoute,
          projectName,
          fromCatalog,
          catalogModelId,
          extraDeployTrackingProperties,
          fromProject,
          fromProjectNavigator,
          editMode: Boolean(deployment),
        },
      });
    },
    [
      navigate,
      options?.replace,
      formData,
      initialData,
      deployment,
      returnRoute,
      cancelReturnRoute,
      trackEvent,
      errors,
      isYAMLViewerEnabled,
      fromCatalog,
      catalogModelId,
      extraDeployTrackingProperties,
      fromProject,
      fromProjectNavigator,
    ],
  );

  // Execute pending navigation when form data finishes loading
  React.useEffect(() => {
    if (!pendingNavigate || !loaded) return;
    if (
      pendingNavigate.deploymentUid !== undefined &&
      deployment?.model.metadata.uid !== pendingNavigate.deploymentUid
    ) {
      setPendingNavigate(undefined);
      return;
    }
    if (pendingNavigate.deploymentUid === undefined || deployment) {
      executeNavigation(pendingNavigate.projectName, pendingNavigate.initialData);
      setPendingNavigate(undefined);
    }
  }, [pendingNavigate, loaded, deployment, executeNavigation]);

  // Memoize the navigation function to prevent unnecessary re-renders
  return React.useCallback(
    (projectName?: string, initialDataOnNavigate?: InitialWizardFormData | null): void => {
      // Log extraction errors but allow navigation with YAML fallback
      if (deployment && errors && errors.length > 0) {
        console.warn(
          'useNavigateToDeploymentWizard: Extraction error, will fallback to YAML mode:',
          errors,
        );
      }

      // If we're editing a deployment and form data isn't loaded yet, queue the navigation
      if (deployment && !loaded) {
        console.info(
          'useNavigateToDeploymentWizard: Form data is still loading, navigation queued',
        );
        setPendingNavigate({
          projectName,
          initialData: initialDataOnNavigate,
          deploymentUid: deployment.model.metadata.uid ?? null,
        });
        return;
      }

      // Navigate immediately if data is ready or no deployment is being edited
      executeNavigation(projectName, initialDataOnNavigate);
    },
    [executeNavigation, loaded, errors, deployment],
  );
};
