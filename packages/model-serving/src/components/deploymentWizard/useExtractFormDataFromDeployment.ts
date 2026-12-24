import React from 'react';
import { setupDefaults } from '@odh-dashboard/k8s-core';
import { useDashboardNamespace } from '@odh-dashboard/plugin-core';
import useFetch, { NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { getExternalRouteFromDeployment, getTokenAuthenticationFromDeployment } from './utils';
import { useWizardFieldExtractors } from './useWizardFieldExtractors';
import { type InitialWizardFormData } from '../../shared/types/form-data';
import { type Deployment, type ExtractionResult } from '../../../extension-points';
import { isModelServingDeploymentFormDataExtension } from '../../../extension-points/deployment-wizard';
import { isModelServingAuthExtension } from '../../../extension-points';
import { useResolvedDeploymentExtension } from '../../concepts/extensionUtils';
import { useDeploymentAuthTokens } from '../../concepts/auth';
import { isExistingResource } from '../../concepts/utils';
import { mergeModelLocationData } from '../../concepts/modelLocation';
import type { HuggingFaceApiKeyFieldData } from '../../shared/wizard-fields';

const collectExtractionErrors = (
  ...results: (ExtractionResult<unknown> | undefined | null)[]
): string[] => results.flatMap((r) => (r?.error ? [r.error] : []));

const toExtractionError = (error: unknown): Error =>
  error instanceof Error ? error : new Error('Failed to read this deployment configuration');

/**
 * Return type for the useExtractFormDataFromDeployment hook
 */
export type UseExtractFormDataFromDeploymentReturn = {
  /** The extracted form data from the deployment, undefined while loading or on error */
  formData: InitialWizardFormData | undefined;
  /** Whether extraction has settled — successfully loaded or terminally failed (see `errors`) */
  loaded: boolean;
  /** Any errors that occurred during data loading */
  errors: Error[] | undefined;
  /** Whether the availability editor loaded token data it can safely edit. */
  authTokensAvailable?: boolean;
};

/**
 * Custom hook that extracts form data from an existing deployment for editing purposes.
 * This hook processes deployment data and transforms it into the format expected by
 * the deployment wizard form, enabling users to edit existing deployments.
 *
 * @param deployment - The deployment object to extract form data from. Deployments from YAML must
 * pass the platform's `validateResources` first (see `useFormYamlResources`).
 * @returns Object containing form data, loading state, and error information
 *
 * @example
 * ```tsx
 * const { formData, loaded, error } = useExtractFormDataFromDeployment(deployment);
 *
 * if (!loaded) {
 *   return <LoadingSpinner />;
 * }
 *
 * if (error) {
 *   return <ErrorMessage error={error} />;
 * }
 *
 * // Use formData to populate the deployment wizard form
 * return <DeploymentWizard initialData={formData} />;
 * ```
 *
 * @remarks
 * - All form data extraction is memoized for performance
 * - Loading and error states are memoized to prevent unnecessary re-renders
 * - The hook handles both standard and platform-specific deployment configurations
 * - Form data is only available when both extension data and secrets are loaded
 */
export const useExtractFormDataFromDeployment = (
  deployment?: Deployment | null,
  { availabilityOnly = false, canListSecrets = true } = {},
): UseExtractFormDataFromDeploymentReturn => {
  const { dashboardNamespace } = useDashboardNamespace();

  // Resolve deployment extension to get platform-specific form data extraction functions
  const [formDataExtension, formDataExtensionLoaded, formDataExtensionErrors] =
    useResolvedDeploymentExtension(isModelServingDeploymentFormDataExtension, deployment);

  // Resolve platform-specific auth check
  const [authExtension, authExtensionLoaded] = useResolvedDeploymentExtension(
    isModelServingAuthExtension,
    deployment,
  );
  const platformAuthCheck = authExtension?.properties.usePlatformAuthEnabled;

  // Fetch deployment authentication tokens/secrets
  const {
    data: savedAuthTokenSecrets,
    loaded: deploymentSecretsLoaded,
    error: deploymentSecretsError,
  } = useDeploymentAuthTokens(canListSecrets ? deployment : undefined);
  const authTokensAvailable =
    !!deployment && canListSecrets && deploymentSecretsLoaded && !deploymentSecretsError;

  // Extract dynamic field data from packages for the deployment
  const { extractedFieldData, fieldExtractionErrors, extractorsLoaded, extractorErrors } =
    useWizardFieldExtractors(deployment);

  const extractHuggingFaceApiKeyFn = formDataExtension?.properties.extractHuggingFaceApiKey;
  const extractHuggingFaceApiKeyCallback = React.useCallback(async () => {
    if (availabilityOnly) {
      return null;
    }
    if (!deployment) {
      throw new NotReadyError('No deployment');
    }
    if (!formDataExtensionLoaded) {
      throw new NotReadyError('Form data extension not resolved');
    }
    if (typeof extractHuggingFaceApiKeyFn !== 'function') {
      return null;
    }
    return Promise.resolve(extractHuggingFaceApiKeyFn(deployment));
  }, [availabilityOnly, deployment, formDataExtensionLoaded, extractHuggingFaceApiKeyFn]);

  const {
    data: huggingFaceApiKey,
    loaded: huggingFaceApiKeyLoaded,
    error: huggingFaceApiKeyError,
  } = useFetch<HuggingFaceApiKeyFieldData | null>(extractHuggingFaceApiKeyCallback, null);

  const loaded =
    !deployment ||
    (formDataExtensionLoaded &&
      (!canListSecrets ||
        deploymentSecretsLoaded ||
        (availabilityOnly && !!deploymentSecretsError)) &&
      extractorsLoaded &&
      authExtensionLoaded &&
      huggingFaceApiKeyLoaded);

  // Memoize error computation to prevent unnecessary recalculations
  const loadingError = React.useMemo((): Error | undefined => {
    if (!deployment) {
      return undefined;
    }
    if (formDataExtensionErrors.length > 0) {
      return new Error(formDataExtensionErrors[0]?.message || 'Failed to load form data extension');
    }
    if (deploymentSecretsError && !availabilityOnly) {
      return new Error(deploymentSecretsError.message || 'Failed to load deployment secrets');
    }
    if (huggingFaceApiKeyError) {
      return new Error(
        huggingFaceApiKeyError.message || 'Failed to load Hugging Face API key configuration',
      );
    }
    if (extractorErrors.length > 0) {
      const firstError = extractorErrors[0];
      const errorMessage =
        firstError instanceof Error ? firstError.message : 'Failed to load field extractors';
      return new Error(errorMessage);
    }
    return undefined;
  }, [
    availabilityOnly,
    deployment,
    formDataExtensionErrors,
    deploymentSecretsError,
    huggingFaceApiKeyError,
    extractorErrors,
  ]);

  /**
   * Platform extractors assume a well-formed spec. YAML deployments already passed the platform's
   * `validateResources`, but its schema doesn't model everything, so all synchronous extraction is
   * guarded and a throw is reported as an extraction error instead of crashing the wizard.
   */
  const extraction = React.useMemo((): {
    formData: InitialWizardFormData | undefined;
    fieldErrors: string[];
    errors: Error[];
  } => {
    // Only extract form data if everything is loaded and there are no loading errors
    if (!deployment || !loaded || loadingError) {
      return { formData: undefined, fieldErrors: [], errors: [] };
    }
    // A field that can't read this resource can't be applied onto it either, so there's no
    // form data to continue with (see `useWizardFieldExtractors`)
    if (fieldExtractionErrors.length > 0) {
      return {
        formData: undefined,
        fieldErrors: [],
        errors: fieldExtractionErrors.map((message) => new Error(message)),
      };
    }

    const isEditing = isExistingResource(deployment.model);
    const existingAuthTokens = authTokensAvailable ? savedAuthTokenSecrets : undefined;

    try {
      const hardwareProfileResult =
        formDataExtension?.properties.extractHardwareProfileConfig(deployment);
      const replicasResult = formDataExtension?.properties.extractReplicas(deployment);
      const tokenAuthentication = getTokenAuthenticationFromDeployment(
        {
          ...deployment,
          // A deployment assembled from the wizard form holds the form's token secrets, saved or
          // not. Otherwise, or when the form had none, they are the saved ones.
          authTokenSecrets: deployment.authTokenSecrets?.length
            ? deployment.authTokenSecrets
            : existingAuthTokens,
        },
        platformAuthCheck,
      );

      const formData: InitialWizardFormData = {
        modelTypeField:
          typeof formDataExtension?.properties.extractModelType === 'function'
            ? formDataExtension.properties.extractModelType(deployment) ?? undefined
            : undefined,

        // Setup K8s name and description fields with deployment model data
        k8sNameDesc: setupDefaults({
          initialData: deployment.model,
          editableK8sName: !isEditing,
        }),

        hardwareProfile: hardwareProfileResult?.data ?? undefined,

        // Extract model format information if available
        modelFormat:
          typeof formDataExtension?.properties.extractModelFormat === 'function'
            ? formDataExtension.properties.extractModelFormat(deployment) ?? undefined
            : undefined,

        numReplicas: replicasResult?.data ?? undefined,

        // Extract model location data (where the model is stored), then restore form-only
        // fields from the snapshot taken when the form entered YAML
        modelLocationData: mergeModelLocationData(
          formDataExtension?.properties.extractModelLocationData(deployment),
          deployment.modelLocation,
        ),

        // Restore the save-connection choice; an unsaved connection has no model representation
        createConnectionData: deployment.modelLocation?.createConnectionData,

        // Determine if external route is enabled for this deployment
        externalRoute: getExternalRouteFromDeployment(deployment),

        // The access-only editor starts with the saved settings and only adds tokens on request.
        tokenAuthentication: availabilityOnly ? tokenAuthentication ?? [] : tokenAuthentication,

        // Include existing authentication tokens
        existingAuthTokens,

        // Extract deployment strategy configuration
        deploymentStrategy:
          typeof formDataExtension?.properties.extractDeploymentStrategy === 'function'
            ? formDataExtension.properties.extractDeploymentStrategy(deployment) ?? undefined
            : undefined,

        // Extract runtime arguments if available
        runtimeArgs: formDataExtension?.properties.extractRuntimeArgs(deployment) ?? undefined,

        // Extract environment variables configuration
        environmentVariables:
          formDataExtension?.properties.extractEnvironmentVariables(deployment) ?? undefined,

        huggingFaceApiKey: huggingFaceApiKey ?? undefined,
        // Only assert what the deployment shows: no key doesn't mean the model isn't gated, so
        // leave the flag unset and keep what the caller knows (e.g. a catalog prefill)
        ...(huggingFaceApiKey ? { requiresHuggingFaceApiKey: true } : {}),

        // Extract model availability data
        modelAvailability:
          formDataExtension?.properties.extractModelAvailabilityData(deployment) ?? undefined,

        // Determine model server configuration based on deployment type
        modelServer:
          formDataExtension?.properties.extractModelServerTemplate(
            deployment,
            dashboardNamespace,
          ) ?? undefined,
        // Set to true if resource already exists
        isEditing,
        ...(availabilityOnly && {
          accessEditorDeployment: {
            name: deployment.model.metadata.name,
            namespace: deployment.model.metadata.namespace,
          },
        }),
        // Include extracted data from dynamic wizard fields (spread as top-level properties)
        ...extractedFieldData,
      };

      return {
        formData,
        // Field-level extraction failures are reported, the rest of the form data is still usable
        fieldErrors: collectExtractionErrors(hardwareProfileResult, replicasResult),
        errors: [],
      };
    } catch (error) {
      return { formData: undefined, fieldErrors: [], errors: [toExtractionError(error)] };
    }
  }, [
    availabilityOnly,
    authTokensAvailable,
    deployment,
    formDataExtension,
    savedAuthTokenSecrets,
    dashboardNamespace,
    loaded,
    loadingError,
    extractedFieldData,
    fieldExtractionErrors,
    platformAuthCheck,
    huggingFaceApiKey,
  ]);

  const { formData, fieldErrors, errors: extractionErrors } = extraction;

  // Collect errors from platform-specific extract functions and validation
  const validationErrors = React.useMemo((): Error[] => {
    if (!deployment || loadingError || !formData) {
      return [];
    }

    const errors: string[] = [...fieldErrors];

    if (typeof formDataExtension?.properties.validateExtraction === 'function') {
      try {
        errors.push(...formDataExtension.properties.validateExtraction(deployment));
      } catch (error) {
        errors.push(toExtractionError(error).message);
      }
    }

    const rawModelType = deployment.model.metadata.annotations?.['opendatahub.io/model-type'];
    if (rawModelType && !formData.modelTypeField) {
      errors.push(
        `Unsupported model type "${rawModelType}". Only "predictive" and "generative" are supported.`,
      );
    }

    if (errors.length > 0) {
      return errors.map((e) => new Error(e));
    }
    return [];
  }, [deployment, formData, formDataExtension, fieldErrors, loadingError]);

  const errors = React.useMemo(
    () => [...(loadingError ? [loadingError] : []), ...extractionErrors, ...validationErrors],
    [loadingError, extractionErrors, validationErrors],
  );

  return React.useMemo(
    () => ({
      formData,
      // `loaded` means settled, not just successful: a terminal failure must not read as
      // pending, or consumers gating on it (the edit-navigation queue, the YAML form
      // toggle) wait forever instead of running their error-recovery path
      loaded: loaded || !!loadingError,
      errors,
      ...(availabilityOnly && { authTokensAvailable }),
    }),
    [formData, loaded, loadingError, errors, availabilityOnly, authTokensAvailable],
  );
};
