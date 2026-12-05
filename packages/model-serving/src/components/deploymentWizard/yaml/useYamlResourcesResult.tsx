import React from 'react';
import { omit } from 'lodash-es';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { convertResourcesToYaml, convertYamlToResources, YamlParseResult } from './yamlUtils';
import { type Deployment } from '../../../../extension-points';
import {
  useExtractFormDataFromDeployment,
  UseExtractFormDataFromDeploymentReturn,
} from '../useExtractFormDataFromDeployment';
import {
  DeploymentAssemblyResources,
  isModelServingDeploymentFormDataExtension,
  ResourcesValidationResult,
} from '../../../../extension-points/deployment-wizard';

type UseFormYamlResourcesResult = {
  yaml?: YamlParseResult;
  /** The YAML generated from the form when entering YAML mode; compare with `isYamlDirty`. */
  yamlAtEntry?: string;
  setYaml: (yaml: YamlParseResult) => void;
  reinitYamlFromResources: (newResourcesFromForm: DeploymentAssemblyResources) => void;
  /** The YAML's resources; the model is only set once it passes the platform's schema */
  resources: DeploymentAssemblyResources;
  initialData?: UseExtractFormDataFromDeploymentReturn;
  yamlSubmitErrors: Error[];
  yamlToFormErrors: Error[];
};

/**
 * Parses the editable model YAML and preserves the server from the last form snapshot.
 * Call reinitYamlFromResources when entering YAML mode to capture the current form resources.
 */
export const useFormYamlResources = (
  existingDeployment?: Deployment,
): UseFormYamlResourcesResult => {
  // The latest form snapshot: only the model is editable in YAML, so the other resources come from
  // here. Only a deployment's resources, so its other fields (e.g. live endpoints) don't leak in.
  const [formResources, setFormResources] = React.useState<DeploymentAssemblyResources>(() =>
    existingDeployment
      ? { model: existingDeployment.model, server: existingDeployment.server }
      : {},
  );
  const [editorYaml, setEditorYaml] = React.useState<YamlParseResult>(() =>
    convertResourcesToYaml(formResources),
  );
  // Only set from the form, so YAML seeded from an existing deployment has no snapshot (dirty)
  const [yamlAtEntry, setYamlAtEntry] = React.useState<string>();

  const reinitYamlFromResources = React.useCallback(
    (newResourcesFromForm: DeploymentAssemblyResources) => {
      setFormResources(newResourcesFromForm);
      const generated = convertResourcesToYaml(newResourcesFromForm);
      setYamlAtEntry(generated.yaml);
      setEditorYaml(generated);
    },
    [setEditorYaml],
  );

  const unsafeYamlResourcesResult = React.useMemo(
    () => convertYamlToResources(editorYaml.yaml),
    [editorYaml],
  );

  const [formDataExtensions, formDataExtensionsLoaded] = useResolvedExtensions(
    isModelServingDeploymentFormDataExtension,
  );

  // The only place the YAML becomes a typed deployment: each platform checks it against its own
  // schema, and the platform that accepts it owns the deployment. Nothing reads it before that.
  const safeYamlDeploymentResult = React.useMemo((): {
    deployment: Deployment | null;
    errors: Error[];
    isValidatorLoading: boolean;
  } => {
    const { resources } = unsafeYamlResourcesResult;

    // Not a resource: the parse error is already reported
    if (resources.model === undefined) {
      return { deployment: null, errors: [], isValidatorLoading: false };
    }
    if (!formDataExtensionsLoaded) {
      return { deployment: null, errors: [], isValidatorLoading: true };
    }

    const errors: Error[] = [];
    for (const { properties } of formDataExtensions) {
      if (typeof properties.validateResources === 'function') {
        // Optional code refs lose their type when resolved, so restate the contract
        const result: ResourcesValidationResult = properties.validateResources(resources);
        if (result.success) {
          return {
            deployment: {
              modelServingPlatformId: properties.platform,
              // Resources checked from the YAML win over the form snapshot
              ...formResources,
              ...result.resources,
            },
            errors: [],
            isValidatorLoading: false,
          };
        }
        // Every platform that refused it says why
        errors.push(...result.errors.map((message) => new Error(message)));
      }
    }

    return {
      deployment: null,
      errors:
        errors.length > 0
          ? errors
          : [new Error('This YAML could not be checked, so it cannot be used')],
      isValidatorLoading: false,
    };
  }, [unsafeYamlResourcesResult, formResources, formDataExtensions, formDataExtensionsLoaded]);

  const extractFormDataFromYamlResult: UseExtractFormDataFromDeploymentReturn =
    useExtractFormDataFromDeployment(safeYamlDeploymentResult.deployment);

  return React.useMemo(() => {
    const { deployment } = safeYamlDeploymentResult;
    const yamlErrors = [
      ...[editorYaml.error, unsafeYamlResourcesResult.error].filter(
        (error): error is Error => error instanceof Error,
      ),
      ...safeYamlDeploymentResult.errors,
    ];
    return {
      yaml: editorYaml,
      yamlAtEntry,
      setYaml: setEditorYaml,
      reinitYamlFromResources,
      // Until a platform accepts the YAML there's no model: never fall back to the form's
      resources: deployment
        ? omit(deployment, 'modelServingPlatformId')
        : { ...formResources, model: undefined },
      initialData: safeYamlDeploymentResult.isValidatorLoading
        ? { ...extractFormDataFromYamlResult, loaded: false }
        : extractFormDataFromYamlResult,
      yamlSubmitErrors: yamlErrors,
      yamlToFormErrors: [...yamlErrors, ...(extractFormDataFromYamlResult.errors ?? [])],
    } satisfies UseFormYamlResourcesResult;
  }, [
    editorYaml,
    yamlAtEntry,
    setEditorYaml,
    reinitYamlFromResources,
    unsafeYamlResourcesResult,
    safeYamlDeploymentResult,
    formResources,
    extractFormDataFromYamlResult,
  ]);
};
