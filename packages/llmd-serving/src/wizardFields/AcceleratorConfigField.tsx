import React from 'react';
import { z } from 'zod';
import type {
  InitialWizardFormData,
  WizardField,
  WizardFormData,
  WizardReviewSection,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import type { RecursivePartial } from '@odh-dashboard/foundation';
import {
  ModelServerTemplateSelectField,
  type ModelServerOption,
  type ModelServerSelectFieldData,
  resolveAutomaticSelection,
} from '@odh-dashboard/model-serving/shared/wizard-fields';
import { RUNTIME_VERSION_ANNOTATION } from '@odh-dashboard/model-serving/concepts/versions';
import { useDashboardNamespace } from '@odh-dashboard/plugin-core/host-api';
import {
  getDisplayNameFromK8sResource,
  isCompatibleWithIdentifier,
  IdentifierResourceType,
} from '@odh-dashboard/k8s-core';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { LLMD_DEPLOYMENT_METHOD_KEY } from './deploymentMethodField';
import {
  TopologyType,
  isTopologyTypeFieldData,
  type TopologyTypeFieldData,
  type LLMInferenceServiceConfigKind,
  getConfigSupportedTopologies,
} from '../types';
import { isConfigEffectivelyEnabled } from '../utils';
import {
  useFetchLLMInferenceServiceConfig,
  useFetchLLMInferenceServiceConfigs,
} from '../api/LLMInferenceServiceConfigs';
import { isLLMInferenceServiceActive } from '../formUtils';
import { ACCELERATOR_CONFIG_FIELD_ID, ACCELERATOR_CONFIG_DEFAULT } from '../const';

// Synthetic "no override / use the built-in image" option surfaced in the Manual selection list.
// Its `name` doubles as the placeholder we persist (ACCELERATOR_CONFIG_DEFAULT); it carries no
// `template`, so ModelServerTemplateSelectField renders no version labels for it.
const BUILT_IN_IMAGE_OPTION: ModelServerOption = {
  name: ACCELERATOR_CONFIG_DEFAULT,
  // needs-ux: wording
  label: 'Built-in image (default)',
};

// --- Dependencies ---

type AcceleratorConfigDependencies = {
  topologyFieldData?: TopologyTypeFieldData;
  hardwareProfile?: HardwareProfileKind;
  project?: WizardFormData['state']['project'];
  /** The accelerator config this deployment already references, from the edit extractor. */
  configRef?: string;
};

const isRecord = (data: unknown): data is Record<string, unknown> =>
  typeof data === 'object' && data !== null;

const readProperty = (data: unknown, key: string): unknown =>
  isRecord(data) ? data[key] : undefined;

const resolveAcceleratorConfigDependencies = (
  formData: Partial<WizardFormData['state']>,
  initialData?: InitialWizardFormData,
): AcceleratorConfigDependencies => {
  const rawTopologyData = formData['llmd-serving/topology-type'];
  const configRef = readProperty(initialData?.[ACCELERATOR_CONFIG_FIELD_ID], 'configRef');
  return {
    topologyFieldData: isTopologyTypeFieldData(rawTopologyData) ? rawTopologyData : undefined,
    hardwareProfile: formData.hardwareProfileConfig?.formData.selectedProfile,
    project: formData.project,
    configRef: typeof configRef === 'string' ? configRef : undefined,
  };
};

// --- External data hook ---

export type AcceleratorConfigExternalData = { configs: LLMInferenceServiceConfigKind[] };

/**
 * The dashboard accelerator configs, plus the config the deployment already references on edit.
 *
 * On edit, the deployment's accelerator baseRef points at a copy of the config that lives in the
 * deployment's own project namespace (created at deploy time), not in the dashboard namespace.
 * That copy is fetched by name from the project namespace and folded into the configs so the edit
 * form can resolve + pre-select it.
 */
export const useAcceleratorConfigData = (
  dependencies?: AcceleratorConfigDependencies,
): {
  data: AcceleratorConfigExternalData;
  loaded: boolean;
  loadError?: Error;
} => {
  const { dashboardNamespace } = useDashboardNamespace();
  const { data: configs, loaded, error } = useFetchLLMInferenceServiceConfigs(dashboardNamespace);

  const { configRef } = dependencies ?? {};
  const projectName = dependencies?.project?.projectName;
  const {
    data: referencedConfig,
    loaded: referencedLoaded,
    error: referencedError,
  } = useFetchLLMInferenceServiceConfig(configRef, projectName);

  const combined = React.useMemo(() => {
    const enabled = configs.filter(isConfigEffectivelyEnabled);
    if (
      referencedConfig &&
      !enabled.some((c) => c.metadata.name === referencedConfig.metadata.name)
    ) {
      return [...enabled, referencedConfig];
    }
    return enabled;
  }, [configs, referencedConfig]);

  return React.useMemo(
    () => ({
      data: { configs: combined },
      // The referenced config only matters for an existing selection, so an unreadable project
      // namespace shouldn't hold up the field.
      loaded: loaded && (!configRef || !projectName || referencedLoaded || !!referencedError),
      loadError: error,
    }),
    [combined, loaded, error, configRef, projectName, referencedLoaded, referencedError],
  );
};

// --- Field value ---

export type AcceleratorConfigFieldData = {
  suggestion?: LLMInferenceServiceConfigKind;
  selectedConfig?: LLMInferenceServiceConfigKind | typeof ACCELERATOR_CONFIG_DEFAULT;
  configRef?: string;
  /** Stored commands use this as intent; resolved values use it as the displayed radio state. */
  autoSelect?: boolean;
};

export type AcceleratorConfigFieldType = WizardField<
  AcceleratorConfigFieldData,
  AcceleratorConfigExternalData,
  AcceleratorConfigDependencies
>;

// --- Compatibility / suggestion ---

const isConfigCompatible = (
  config: LLMInferenceServiceConfigKind,
  hardwareProfile?: HardwareProfileKind,
): boolean =>
  hardwareProfile?.spec.identifiers?.some((identifier) =>
    isCompatibleWithIdentifier(identifier.identifier, config),
  ) ?? false;

const suggestConfig = (
  configs: LLMInferenceServiceConfigKind[],
  hardwareProfile?: HardwareProfileKind,
): LLMInferenceServiceConfigKind | undefined => {
  // Suggestions require an explicitly typed accelerator, unlike the broader compatibility labels.
  // Consider every accelerator in the profile, but choose by config-list order, not accelerator order.
  const accelerators =
    hardwareProfile?.spec.identifiers?.filter(
      (identifier) => identifier.resourceType === IdentifierResourceType.ACCELERATOR,
    ) ?? [];
  return configs.find((config) =>
    accelerators.some((identifier) => isCompatibleWithIdentifier(identifier.identifier, config)),
  );
};

// Map an accelerator config to a ModelServerOption (mirrors LlmConfigOptionsField so the shared
// ModelServerTemplateSelectField renders version labels + hardware-profile compatibility labels).
// A config living in the deployment's own project namespace (the local copy folded in on edit) is
// marked project-scoped so the dropdown groups/labels it correctly; dashboard admin configs are left
// unscoped (rendered as global).
const toModelServerOption = (
  config: LLMInferenceServiceConfigKind,
  hardwareProfile?: HardwareProfileKind,
  projectName?: string,
): ModelServerOption => ({
  name: config.metadata.name,
  namespace: config.metadata.namespace,
  label: getDisplayNameFromK8sResource(config),
  version: config.metadata.annotations?.[RUNTIME_VERSION_ANNOTATION],
  template: config,
  compatibleWithHardwareProfile: isConfigCompatible(config, hardwareProfile),
  scope: projectName && config.metadata.namespace === projectName ? 'project' : undefined,
});

// --- Visibility ---

const configSupportsTopology = (
  config: LLMInferenceServiceConfigKind,
  topologyType?: TopologyType,
): boolean => {
  // An absent topology field (LLMD_TOPOLOGY_CONFIGS off) means the deployment is implicitly
  // single-node — same as isActive treats it — so all single-node configs are visible. Without this,
  // visibleConfigs would be empty in the vLLMDeploymentOnMaaS-on / llmdTemplates-off combination and
  // no accelerator config could be selected.
  if (topologyType === TopologyType.SINGLE_NODE || !topologyType) {
    return true;
  }
  return getConfigSupportedTopologies(config).includes(topologyType);
};

// --- Component ---
//
// Renders the shared ModelServerTemplateSelectField (Automatic/Manual radios, version labels,
// project-scoped search) but keeps this field's persisted data model as
// { selectedConfig, configRef }. The component bridges to/from the component's
// ModelServerSelectFieldData ({ selection, autoSelect, suggestion }) internally so the deploy
// pipeline (apply/extract/preDeploy in ../deployments/accelerator) is unchanged.

export const AcceleratorConfigFieldComponent: AcceleratorConfigFieldType['component'] = ({
  value,
  onChange,
  externalData,
  dependencies,
  isEditing,
}) => {
  const topologyType = dependencies?.topologyFieldData?.topologyType;
  const hardwareProfile = dependencies?.hardwareProfile;
  const projectName = dependencies?.project?.projectName;
  const configs = React.useMemo(() => externalData?.data.configs ?? [], [externalData?.data]);
  const isLoaded = externalData?.loaded ?? false;

  const visibleConfigs = React.useMemo(
    () => configs.filter((c) => configSupportsTopology(c, topologyType)),
    [configs, topologyType],
  );

  // Options presented to the shared component: the "Built-in image (default)" placeholder first,
  // then the topology-compatible accelerator configs.
  const options: ModelServerOption[] = React.useMemo(
    () => [
      BUILT_IN_IMAGE_OPTION,
      ...visibleConfigs.map((c) => toModelServerOption(c, hardwareProfile, projectName)),
    ],
    [visibleConfigs, hardwareProfile, projectName],
  );

  const configRef = value?.configRef;
  const existingSelection = value?.selectedConfig;
  const suggestionOption = value?.suggestion
    ? toModelServerOption(value.suggestion, hardwareProfile, projectName)
    : undefined;

  const autoSelect = value?.autoSelect ?? false;
  // A failed list request does not make an unresolved saved reference a built-in image choice.
  const hasUnresolvedReferenceOnError =
    !!externalData?.loadError && !!configRef && !existingSelection;
  let selection: ModelServerOption | undefined;
  if (hasUnresolvedReferenceOnError) {
    selection = undefined;
  } else if (existingSelection && existingSelection !== ACCELERATOR_CONFIG_DEFAULT) {
    selection = toModelServerOption(existingSelection, hardwareProfile, projectName);
  } else {
    selection = BUILT_IN_IMAGE_OPTION;
  }

  const modelServerData: ModelServerSelectFieldData = {
    selection,
    autoSelect,
    suggestion: suggestionOption,
  };

  return (
    <ModelServerTemplateSelectField
      label="Accelerator configuration"
      isLoading={!isLoaded || (!!configRef && !existingSelection)}
      loadError={externalData?.loadError}
      // needs-ux: wording
      helperText="Optionally override the container image with an accelerator-specific configuration."
      isEditing={isEditing}
      modelServerState={{
        data: modelServerData,
        options,
        setData: (data: ModelServerSelectFieldData) => {
          if (data.autoSelect) {
            onChange({ autoSelect: true });
            return;
          }
          const picked = data.selection;
          if (!picked || picked.name === ACCELERATOR_CONFIG_DEFAULT) {
            onChange({ selectedConfig: ACCELERATOR_CONFIG_DEFAULT, autoSelect: data.autoSelect });
            return;
          }
          const config = visibleConfigs.find((c) => c.metadata.name === picked.name);
          onChange({
            selectedConfig: config ?? value?.selectedConfig,
            autoSelect: data.autoSelect,
          });
        },
      }}
    />
  );
};

// --- Review ---

const getReviewSections = (value: AcceleratorConfigFieldData): WizardReviewSection[] => [
  {
    title: 'Model deployment',
    items: [
      {
        key: 'accelerator-config',
        label: 'Accelerator configuration',
        value: () =>
          value.selectedConfig && value.selectedConfig !== ACCELERATOR_CONFIG_DEFAULT
            ? getDisplayNameFromK8sResource(value.selectedConfig)
            : 'Built-in image (default)',
      },
    ],
  },
];

// --- isActive ---

const isActive = (wizardState: RecursivePartial<WizardFormData['state']>): boolean => {
  if (!isLLMInferenceServiceActive(wizardState)) {
    return false;
  }
  if (wizardState.deploymentMethod?.method !== LLMD_DEPLOYMENT_METHOD_KEY) {
    return false;
  }
  const rawTopology = wizardState['llmd-serving/topology-type'];
  const topologyType = isTopologyTypeFieldData(rawTopology) ? rawTopology.topologyType : undefined;
  // The field is flag-gated on VLLM_ON_MAAS (not LLMD_TOPOLOGY_CONFIGS), so it can be active even
  // when the topology field isn't present (llmdTemplates off) — in that case the deployment is
  // implicitly single-node, so show the field. When the topology field IS present, restrict to
  // single node (other topologies rely on supported-topologies, gated in the component's
  // visibleConfigs). `undefined` = topology feature off → eligible.
  return topologyType === undefined || topologyType === TopologyType.SINGLE_NODE;
};

// --- Field definition ---

export const AcceleratorConfigFieldWizardField: AcceleratorConfigFieldType = {
  id: ACCELERATOR_CONFIG_FIELD_ID,
  step: 'modelDeployment',
  type: 'addition',
  isActive,
  reducerFunctions: {
    resolveEffectiveDependencies: resolveAcceleratorConfigDependencies,
    setFieldData: (value: AcceleratorConfigFieldData) => value,
    getInitialFieldData: (
      existingFieldData?: AcceleratorConfigFieldData,
      externalData?: AcceleratorConfigExternalData,
      dependencies?: AcceleratorConfigDependencies,
    ): AcceleratorConfigFieldData => {
      if (existingFieldData) {
        return existingFieldData;
      }
      // Filter candidates with the same configSupportsTopology logic the dropdown uses, so the
      // initial automatic choice can never select a config the dropdown hides.
      const topologyType = dependencies?.topologyFieldData?.topologyType;
      const visibleConfigs = (externalData?.configs ?? []).filter((config) =>
        configSupportsTopology(config, topologyType),
      );
      const suggestion = suggestConfig(visibleConfigs, dependencies?.hardwareProfile);
      // A compatible config suggestion starts the field on Automatic. No suggestion → Manual with
      // the built-in image default.
      return suggestion
        ? { selectedConfig: suggestion, autoSelect: true }
        : { selectedConfig: ACCELERATOR_CONFIG_DEFAULT, autoSelect: false };
    },
    resolveEffectiveValue: ({ storedIntent, existingFieldData, dependencies, externalData }) => {
      const configs = externalData?.loaded ? externalData.data.configs : [];
      // A saved config reference is not permission to choose a different automatic config.
      if (!storedIntent && existingFieldData) {
        const { configRef, selectedConfig } = existingFieldData;
        if (!selectedConfig && configRef && externalData?.loaded) {
          const saved = configs.find((config) => config.metadata.name === configRef);
          // An unreadable saved choice is not an explicit built-in choice. Keep the reference
          // unresolved so validation blocks Save rather than removing the override (RHAI-137491).
          return saved ? { ...existingFieldData, selectedConfig: saved } : existingFieldData;
        }
        return existingFieldData;
      }
      const visibleConfigs = configs.filter((config) =>
        configSupportsTopology(config, dependencies.topologyFieldData?.topologyType),
      );
      const suggestion = suggestConfig(visibleConfigs, dependencies.hardwareProfile);
      const intent =
        storedIntent?.autoSelect === false
          ? { mode: 'manual' as const, selection: storedIntent.selectedConfig }
          : undefined;
      // Do not publish the built-in fallback while the automatic candidates are still loading.
      const fallback =
        externalData?.loaded || externalData?.loadError ? ACCELERATOR_CONFIG_DEFAULT : undefined;
      const effective = resolveAutomaticSelection<
        NonNullable<AcceleratorConfigFieldData['selectedConfig']>
      >(intent, suggestion, fallback);
      return { autoSelect: effective.autoSelect, selectedConfig: effective.selection, suggestion };
    },
    validationSchema: z.object({
      selectedConfig: z.union([
        z.custom<LLMInferenceServiceConfigKind>(
          (val) => typeof val === 'object' && val !== null && 'kind' in val,
        ),
        z.literal(ACCELERATOR_CONFIG_DEFAULT),
      ]),
      configRef: z.string().optional(),
      autoSelect: z.boolean().optional(),
    }),
  },
  externalDataScope: ({ project, configRef }) => ({ project: project?.projectName, configRef }),
  externalDataHook: useAcceleratorConfigData,
  component: AcceleratorConfigFieldComponent,
  getReviewSections,
};
