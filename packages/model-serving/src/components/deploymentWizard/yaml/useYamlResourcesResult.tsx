import React from 'react';
import { omit } from 'lodash-es';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import {
  convertResourcesToYaml,
  convertYamlToResources,
  getImmutableIdentityError,
  type YamlParseResult,
} from './yamlUtils';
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

const UNCHECKED_YAML_MESSAGE = 'This YAML could not be checked, so it cannot be used';

const toErrors = (messages: string[]): Error[] => messages.map((message) => new Error(message));

/** A check that throws (e.g. on a YAML anchor that contains itself) refuses the resources */
const validateSafely = (validate: () => ResourcesValidationResult): ResourcesValidationResult => {
  try {
    return validate();
  } catch {
    return { success: false, errors: [UNCHECKED_YAML_MESSAGE] };
  }
};

type UseFormYamlResourcesResult = {
  yaml?: YamlParseResult;
  /** The YAML generated from the form when entering YAML mode; compare with `isYamlDirty`. */
  yamlAtEntry?: string;
  setYaml: (yaml: YamlParseResult) => void;
  reinitYamlFromResources: (newResourcesFromForm: DeploymentAssemblyResources) => void;
  /**
   * The YAML's resources; the model is only set once a platform's schema accepts it, which may
   * drop what doesn't match (listed in `yamlToFormErrors`)
   */
  resources: DeploymentAssemblyResources;
  initialData?: UseExtractFormDataFromDeploymentReturn;
  /** Why the YAML can't be submitted as written, including anything the form would drop */
  yamlSubmitErrors: Error[];
  /** What to tell the user before the form takes the YAML: why it can't, or what it drops */
  yamlToFormErrors: Error[];
  hasImmutableIdentityError: boolean;
};

/**
 * Parses the editable model YAML and preserves the server, token secrets, and model-location snapshot from the
 * last form state.
 * Call reinitYamlFromResources when entering YAML mode to capture the current form resources.
 */
type UseFormYamlResourcesOptions = {
  existingDeployment?: Deployment;
  defaultNamespace?: string;
};

export const useFormYamlResources = ({
  existingDeployment,
  defaultNamespace,
}: UseFormYamlResourcesOptions = {}): UseFormYamlResourcesResult => {
  // The latest form snapshot: only the model is editable in YAML, so the other resources and
  // form-only model-location state come from here. Only a deployment's resources are kept, so
  // other fields (e.g. live endpoints) don't leak in.
  const [formResources, setFormResources] = React.useState<DeploymentAssemblyResources>(() =>
    existingDeployment
      ? {
          model: existingDeployment.model,
          server: existingDeployment.server,
          ...(existingDeployment.modelLocation
            ? { modelLocation: existingDeployment.modelLocation }
            : {}),
        }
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
    () => convertYamlToResources(editorYaml.yaml, { defaultNamespace }),
    [editorYaml, defaultNamespace],
  );

  const [formDataExtensions, formDataExtensionsLoaded] = useResolvedExtensions(
    isModelServingDeploymentFormDataExtension,
  );

  // The only place the YAML becomes a typed deployment: each platform checks it against its own
  // schema, and the platform that accepts it owns the deployment. Nothing reads it before that.
  const safeYamlDeploymentResult = React.useMemo((): {
    deployment: Deployment | null;
    submitErrors: Error[];
    toFormErrors: Error[];
    isValidatorLoading: boolean;
    immutableIdentityError?: Error;
  } => {
    const { resources } = unsafeYamlResourcesResult;

    // Not a resource: the parse error is already reported
    if (resources.model === undefined) {
      return {
        deployment: null,
        submitErrors: [],
        toFormErrors: [],
        isValidatorLoading: false,
      };
    }
    if (!formDataExtensionsLoaded) {
      return {
        deployment: null,
        submitErrors: [],
        toFormErrors: [],
        isValidatorLoading: true,
      };
    }

    const refusals: string[] = [];
    for (const { properties } of formDataExtensions) {
      const { validateResources } = properties;
      if (typeof validateResources === 'function') {
        // Optional code refs lose their type when resolved, so restate the contract
        const result = validateSafely(
          (): ResourcesValidationResult => validateResources(resources),
        );
        if (result.success) {
          const dropped = result.dropped ?? [];
          const immutableIdentityError = getImmutableIdentityError(
            existingDeployment?.model,
            result.resources.model,
            defaultNamespace,
          );

          return {
            deployment: {
              modelServingPlatformId: properties.platform,
              // Resources checked from the YAML win over the form snapshot
              ...formResources,
              ...result.resources,
            },
            // The YAML is never submitted without what was dropped: it's refused with what's
            // wrong with it as written
            submitErrors: [
              ...toErrors(result.errors ?? dropped),
              ...(immutableIdentityError ? [immutableIdentityError] : []),
            ],
            // The form only takes what's left after the user agrees to what's dropped
            toFormErrors: [
              ...toErrors(dropped),
              ...(immutableIdentityError ? [immutableIdentityError] : []),
            ],
            isValidatorLoading: false,
            immutableIdentityError,
          };
        }
        // Every platform that refused it says why
        refusals.push(...result.errors);
      }
    }

    const errors = toErrors(refusals.length > 0 ? refusals : [UNCHECKED_YAML_MESSAGE]);
    return {
      deployment: null,
      submitErrors: errors,
      toFormErrors: errors,
      isValidatorLoading: false,
    };
  }, [
    unsafeYamlResourcesResult,
    formResources,
    formDataExtensions,
    formDataExtensionsLoaded,
    existingDeployment,
    defaultNamespace,
  ]);

  const hasImmutableIdentityError =
    safeYamlDeploymentResult.immutableIdentityError?.message.startsWith('YAML cannot change ') ===
    true;

  const extractFormDataFromYamlResult: UseExtractFormDataFromDeploymentReturn =
    useExtractFormDataFromDeployment(safeYamlDeploymentResult.deployment);

  return React.useMemo(() => {
    const { deployment } = safeYamlDeploymentResult;
    const parseErrors = [editorYaml.error, unsafeYamlResourcesResult.error].filter(
      (error): error is Error => error instanceof Error,
    );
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
      yamlSubmitErrors: [...parseErrors, ...safeYamlDeploymentResult.submitErrors],
      yamlToFormErrors: [
        ...parseErrors,
        ...safeYamlDeploymentResult.toFormErrors,
        ...(extractFormDataFromYamlResult.errors ?? []),
      ],
      hasImmutableIdentityError,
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
    hasImmutableIdentityError,
  ]);
};
