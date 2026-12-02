import React from 'react';
import {
  convertResourcesToYaml,
  convertYamlToResources,
  ResourcesParseResult,
  YamlParseResult,
} from './yamlUtils';
import { type Deployment } from '../../../../extension-points';
import {
  useExtractFormDataFromDeployment,
  UseExtractFormDataFromDeploymentReturn,
} from '../useExtractFormDataFromDeployment';
import {
  DeploymentAssemblyResources,
  isModelServingDeploymentFormDataExtension,
} from '../../../../extension-points/deployment-wizard';
import { useResolvedDeploymentExtension } from '../../../concepts/extensionUtils';

type UseFormYamlResourcesResult = {
  yaml?: YamlParseResult;
  /** The YAML generated from the form when entering YAML mode; compare with `isYamlDirty`. */
  yamlAtEntry?: string;
  setYaml: (yaml: YamlParseResult) => void;
  reinitYamlFromResources: (newResourcesFromForm: DeploymentAssemblyResources) => void;
  resources: ResourcesParseResult;
  yamlValidationPending: boolean;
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
  const resourcesAtTimeOfYamlParsing = React.useRef<DeploymentAssemblyResources | undefined>(
    existingDeployment,
  );
  const [editorYaml, setEditorYaml] = React.useState<YamlParseResult>(() =>
    convertResourcesToYaml(resourcesAtTimeOfYamlParsing.current),
  );
  // Only set from the form, so YAML seeded from an existing deployment has no snapshot (dirty)
  const [yamlAtEntry, setYamlAtEntry] = React.useState<string>();

  const reinitYamlFromResources = React.useCallback(
    (newResourcesFromForm: DeploymentAssemblyResources) => {
      resourcesAtTimeOfYamlParsing.current = newResourcesFromForm;
      const generated = convertResourcesToYaml(newResourcesFromForm);
      setYamlAtEntry(generated.yaml);
      setEditorYaml(generated);
    },
    [setEditorYaml],
  );

  // Only the model is editable in YAML; preserve the server from the latest form snapshot.
  const parsedYaml = React.useMemo<ResourcesParseResult>(() => {
    const result = convertYamlToResources(editorYaml.yaml);
    const server = resourcesAtTimeOfYamlParsing.current?.server;
    return {
      ...result,
      resources: {
        ...result.resources,
        ...(server ? { server } : {}),
      },
    };
  }, [editorYaml]);

  const yamlDeployment = React.useMemo<Deployment | null>(
    () =>
      parsedYaml.resources.model?.kind === 'LLMInferenceService'
        ? {
            modelServingPlatformId: 'llmd-serving',
            ...parsedYaml.resources,
            model: parsedYaml.resources.model,
          }
        : null,
    [parsedYaml.resources],
  );
  const [formDataExtension, extensionLoaded, extensionErrors] = useResolvedDeploymentExtension(
    isModelServingDeploymentFormDataExtension,
    yamlDeployment,
  );
  const yamlValidationPending = !!yamlDeployment && !extensionLoaded;
  const yamlResourcesResult = React.useMemo<ResourcesParseResult>(() => {
    if (!yamlDeployment || !extensionLoaded) {
      return parsedYaml;
    }
    const validateYamlModel = formDataExtension?.properties.validateYamlModel;
    const resolutionError = formDataExtension ? undefined : extensionErrors[0];
    const error =
      typeof validateYamlModel === 'function'
        ? validateYamlModel(yamlDeployment.model)
        : resolutionError;
    return error ? { resources: { ...parsedYaml.resources, model: undefined }, error } : parsedYaml;
  }, [extensionErrors, extensionLoaded, formDataExtension, parsedYaml, yamlDeployment]);
  const extractFormDataFromYamlResult: UseExtractFormDataFromDeploymentReturn =
    useExtractFormDataFromDeployment(
      yamlValidationPending || yamlResourcesResult.error ? null : yamlDeployment,
    );

  return React.useMemo(() => {
    return {
      yaml: editorYaml,
      yamlAtEntry,
      setYaml: setEditorYaml,
      reinitYamlFromResources,
      resources: yamlResourcesResult,
      yamlValidationPending,
      initialData: extractFormDataFromYamlResult,
      yamlSubmitErrors: [editorYaml.error, yamlResourcesResult.error].filter(
        (error): error is Error => error instanceof Error,
      ),
      yamlToFormErrors: [
        ...[editorYaml.error, yamlResourcesResult.error].filter(
          (error): error is Error => error instanceof Error,
        ),
        ...(extractFormDataFromYamlResult.errors ?? []),
      ],
    } satisfies UseFormYamlResourcesResult;
  }, [
    editorYaml,
    yamlAtEntry,
    setEditorYaml,
    reinitYamlFromResources,
    yamlResourcesResult,
    yamlValidationPending,
    extractFormDataFromYamlResult,
  ]);
};
