import React from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Form,
  FormSection,
  Spinner,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import {
  isModelServingCompatible,
  ModelServingCompatibleTypes,
  isConnectionTypeDataField,
} from '@odh-dashboard/k8s-core';
import { ServingRuntimeModelType } from '@odh-dashboard/model-serving/shared';
import { UseModelDeploymentWizardState } from '../useDeploymentWizard';
import {
  ModelLocationType,
  ModelTypeLabel,
  WizardReviewSection,
  WizardStepTitle,
  resolveFieldValue,
} from '../../../shared/types/form-data';
import { deploymentStrategyRecreate } from '../fields/DeploymentStrategyField';
import { filterRuntimeArgsForContainer } from '../fields/RuntimeArgsField';
import { isHuggingFaceApiKeyConfigured } from '../fields/HuggingFaceApiKeyField';
import {
  formatEnvironmentVariableForReview,
  normalizeEnvironmentVariable,
} from '../../../shared/environmentVariablesUtils';
import { ExternalDataMap } from '../ExternalDataLoader';
import { isWizardStepTitle } from '../utils';

type ReviewStepContentProps = {
  wizardState: UseModelDeploymentWizardState;
  projectName?: string;
  externalData?: ExternalDataMap;
};

type WizardState = UseModelDeploymentWizardState['state'];
type WizardStateKey = keyof WizardState;
type StatusItemKey = WizardStateKey | `${WizardStateKey}-${string}` | 'projectName';

type StatusItem<K extends StatusItemKey = StatusItemKey> = {
  key: K;
  replaces?: string;
  label: string;
  comp: (state: WizardState) => React.ReactNode;
  optional?: boolean;
  isVisible?: (wizardState: UseModelDeploymentWizardState) => boolean;
};

type StatusSection = {
  title: string;
  items: StatusItem[];
};

const getExtensionItems = (
  title: WizardStepTitle,
  extensionStatusSections?: StatusSection[],
): StatusItem[] =>
  extensionStatusSections
    ?.filter((section) => section.title === title)
    .flatMap((section) => section.items) ?? [];

export const mergeReviewItems = (
  baseItems: StatusItem[],
  extensionItems: StatusItem[],
): StatusItem[] =>
  extensionItems.reduce<StatusItem[]>((items, extensionItem) => {
    if (extensionItem.replaces) {
      const replacementIndex = items.findIndex((item) => item.key === extensionItem.replaces);
      if (replacementIndex >= 0) {
        return [
          ...items.slice(0, replacementIndex),
          extensionItem,
          ...items.slice(replacementIndex + 1),
        ];
      }
    }
    return [...items, extensionItem];
  }, baseItems);

const mergeSectionItems = (
  title: WizardStepTitle,
  baseItems: StatusItem[],
  extensionStatusSections?: StatusSection[],
): StatusItem[] => mergeReviewItems(baseItems, getExtensionItems(title, extensionStatusSections));

const getStatusSections = (
  projectName: string | undefined,
  extensionStatusSections: StatusSection[] | undefined,
  isGenAiEnabled: boolean,
  hasModelServerExtension: boolean,
): StatusSection[] => {
  const statusSections: StatusSection[] = [
    {
      title: WizardStepTitle.MODEL_DETAILS,
      items: [
        {
          key: 'modelType',
          label: 'Model type',
          comp: (state) =>
            state.modelType.data?.type === ServingRuntimeModelType.PREDICTIVE
              ? ModelTypeLabel.PREDICTIVE
              : ModelTypeLabel.GENERATIVE,
        },
        {
          key: 'huggingFaceApiKey',
          label: 'Hugging Face API key',
          comp: (state) => {
            if (state.huggingFaceApiKey.data?.token.trim()) {
              return 'Provided';
            }
            if (isHuggingFaceApiKeyConfigured(state.huggingFaceApiKey.data)) {
              return 'Configured';
            }
            return undefined;
          },
          isVisible: (wizardState) => wizardState.state.requiresHuggingFaceApiKey,
        },
        {
          key: 'modelLocationData-locationType',
          label: 'Model location',
          comp: (state) => {
            const locationData = state.modelLocationData.data;
            if (!locationData) {
              return '--';
            }
            if (locationData.type === ModelLocationType.PVC) {
              return 'Cluster storage';
            }
            const connectionType = locationData.connectionTypeObject;
            if (
              connectionType &&
              isModelServingCompatible(connectionType, ModelServingCompatibleTypes.S3ObjectStorage)
            ) {
              return 'S3 object storage';
            }
            if (
              connectionType &&
              isModelServingCompatible(connectionType, ModelServingCompatibleTypes.OCI)
            ) {
              return 'OCI compliant registry';
            }
            if (
              connectionType &&
              isModelServingCompatible(connectionType, ModelServingCompatibleTypes.URI)
            ) {
              return 'URI';
            }
            return 'New connection';
          },
        },
        {
          key: 'modelLocationData-existingConnectionName',
          label: 'Connection name',
          comp: (state) => state.modelLocationData.data?.connection || undefined,
          optional: true,
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.EXISTING,
        },
        {
          key: 'modelLocationData-newConnection',
          label: 'New connection',
          comp: (state) => (state.createConnectionData.data.saveConnection === true ? 'Yes' : 'No'),
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.NEW,
        },
        {
          key: 'createConnectionData-name',
          label: 'Connection name',
          comp: (state) => state.createConnectionData.data.nameDesc?.name || undefined,
          optional: true,
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.NEW &&
            wizardState.state.createConnectionData.data.saveConnection === true,
        },
        {
          key: 'createConnectionData-description',
          label: 'Connection description',
          comp: (state) => state.createConnectionData.data.nameDesc?.description || undefined,
          optional: true,
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.NEW &&
            wizardState.state.createConnectionData.data.saveConnection === true,
        },
        {
          key: 'modelLocationData-connectionFields',
          label: 'Location details',
          comp: (state) => {
            const locationData = state.modelLocationData.data;
            if (!locationData || locationData.type !== ModelLocationType.NEW) {
              return undefined;
            }

            const { fieldValues: fields, additionalFields, connectionTypeObject } = locationData;

            return (
              <>
                {Object.entries(fields).map(([key, value]) => {
                  if (!value) {
                    return null;
                  }
                  // Find the field object where envVar matches the key, then use its name
                  const field = connectionTypeObject?.data?.fields?.find(
                    (typeField) =>
                      isConnectionTypeDataField(typeField) &&
                      typeField.envVar.toLowerCase() === key.toLowerCase(),
                  );
                  const label = field?.name || key;

                  const isSensitive = key.toLowerCase().includes('secret');
                  const displayValue = isSensitive
                    ? '•'.repeat(String(value).length)
                    : String(value);

                  return (
                    <div key={key}>
                      {label}: {displayValue}
                    </div>
                  );
                })}
                {additionalFields.modelPath && <>Model path: {additionalFields.modelPath}</>}
                {additionalFields.modelUri && !fields.URI && (
                  <>Model URI: {additionalFields.modelUri}</>
                )}
              </>
            );
          },
          optional: true,
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.NEW,
        },
        {
          key: 'modelLocationData-pvcFields',
          label: 'Storage details',
          comp: (state) => {
            const locationData = state.modelLocationData.data;
            if (!locationData || locationData.type !== ModelLocationType.PVC) {
              return undefined;
            }

            const { additionalFields } = locationData;

            return (
              <>
                {additionalFields.pvcConnection && <>PVC: {additionalFields.pvcConnection}</>}
                {additionalFields.modelPath && <>Path: {additionalFields.modelPath}</>}
              </>
            );
          },
          optional: true,
          isVisible: (wizardState) =>
            wizardState.state.modelLocationData.data?.type === ModelLocationType.PVC,
        },
      ],
    },
    {
      title: WizardStepTitle.MODEL_DEPLOYMENT,
      items: [
        {
          key: 'projectName',
          label: 'Project',
          comp: () => projectName,
        },
        {
          key: 'k8sNameDesc-name',
          label: 'Model deployment name',
          comp: (state) => state.k8sNameDesc.data.name || '--',
        },
        {
          key: 'k8sNameDesc-description',
          label: 'Description',
          comp: (state) => state.k8sNameDesc.data.description || undefined,
          optional: true,
        },
        {
          key: 'hardwareProfileConfig',
          label: 'Hardware profile',
          comp: (state) =>
            state.hardwareProfileConfig.formData.selectedProfile?.metadata.name || 'default',
        },
        {
          key: 'modelFormatState',
          label: 'Model format',
          comp: (state) => {
            const format = state.modelFormatState.modelFormat;
            if (!format) {
              return undefined;
            }
            return format.version ? `${format.name} - ${format.version}` : format.name;
          },
          optional: true,
        },
        ...(hasModelServerExtension
          ? []
          : ([
              {
                key: 'modelServer',
                label: 'Serving runtime',
                comp: (state: WizardState) =>
                  state.modelServer?.data?.selection?.label || 'Auto-selected',
              },
            ] satisfies StatusItem[])),
        {
          key: 'numReplicas',
          label: 'Replicas',
          comp: (state) => state.numReplicas.data ?? 1,
        },
      ],
    },
    {
      title: WizardStepTitle.ADVANCED_SETTINGS,
      items: [
        {
          key: 'modelAvailability-aiAssetEndpoint',
          label: 'AI asset endpoint',
          comp: (state) => (state.modelAvailability.data.saveAsAiAsset ? 'Yes' : 'No'),
          isVisible: (wizardState) =>
            !!wizardState.state.modelAvailability.showField && isGenAiEnabled,
        },
        {
          key: 'modelAvailability-useCase',
          label: 'Use case',
          comp: (state) => state.modelAvailability.data.useCase || undefined,
          optional: true,
          isVisible: (wizardState) =>
            !!wizardState.state.modelAvailability.showField && isGenAiEnabled,
        },
        {
          key: 'externalRoute',
          label: 'External route',
          comp: (state) => (state.externalRoute.data ? 'Yes' : 'No'),
          isVisible: (wizardState) => !!wizardState.advancedOptions.isExternalRouteVisible,
        },
        {
          key: 'tokenAuthentication',
          label: 'Token authentication',
          comp: (state) =>
            state.tokenAuthentication.requiredOnUnpublish || state.tokenAuthentication.data?.length
              ? 'Yes'
              : 'No',
        },
        {
          key: 'tokenAuthentication-serviceAccounts',
          label: 'Token Secrets',
          comp: (state) => {
            const tokens = state.tokenAuthentication.data;
            if (!tokens || tokens.length === 0) {
              return undefined;
            }
            return tokens.map((token) => token.displayName).join(', ');
          },
          optional: true,
        },
        {
          key: 'runtimeArgs',
          label: 'Additional runtime arguments',
          comp: (state) => {
            const runtimeArgs = state.runtimeArgs.data;
            if (!runtimeArgs || !runtimeArgs.enabled || runtimeArgs.args.length === 0) {
              return undefined;
            }
            const allArgs = filterRuntimeArgsForContainer(runtimeArgs.args).flatMap((arg) =>
              arg.trim().split(/\s+/).filter(Boolean),
            );
            if (allArgs.length === 0) {
              return undefined;
            }
            return (
              <>
                <div>{allArgs.length}</div>
                <>{allArgs.join(', ')}</>
              </>
            );
          },
          optional: true,
        },
        {
          key: 'environmentVariables',
          label: 'Additional environment variables',
          comp: (state) => {
            const envVars = state.environmentVariables.data;
            if (!envVars || !envVars.enabled || envVars.variables.length === 0) {
              return undefined;
            }
            return (
              <>
                <>{envVars.variables.length}</>
                {envVars.variables.map((envVar, index: number) => (
                  <div key={index}>
                    {formatEnvironmentVariableForReview(normalizeEnvironmentVariable(envVar))}
                  </div>
                ))}
              </>
            );
          },
          optional: true,
        },
        {
          key: 'deploymentStrategy',
          label: 'Deployment strategy',
          comp: (state) => {
            const strategy = state.deploymentStrategy.data;
            return strategy === deploymentStrategyRecreate ? 'Recreate' : 'Rolling update';
          },
          isVisible: (wizardState) => {
            return wizardState.state.deploymentStrategy.isVisible;
          },
        },
      ],
    },
    ...(extensionStatusSections?.filter((section) => !isWizardStepTitle(section.title)) ?? []),
  ];

  return statusSections.map((section) => {
    if (!isWizardStepTitle(section.title)) {
      return section;
    }
    return {
      ...section,
      items: mergeSectionItems(section.title, section.items, extensionStatusSections),
    };
  });
};

export const ReviewStepContent: React.FC<ReviewStepContentProps> = ({
  wizardState,
  projectName,
  externalData,
}) => {
  const { isGenAiEnabled } = wizardState.state.modelAvailability;

  const extensionSections = React.useMemo((): WizardReviewSection[] => {
    return wizardState.fields.flatMap((field) => {
      if (!field.getReviewSections) {
        return [];
      }
      // Skip inactive fields - they don't have data in the form state
      if (!field.isActive(wizardState.state)) {
        return [];
      }
      const value = resolveFieldValue(field, wizardState.state);
      // Skip if field value is not available (field may be active but data not yet initialized)
      if (value === undefined || value === null) {
        return [];
      }
      const fieldExternalData = externalData?.[field.id];
      return field.getReviewSections(value, wizardState.state, fieldExternalData?.data);
    });
  }, [wizardState.fields, wizardState.state, externalData]);

  const extensionStatusSections = React.useMemo((): StatusSection[] => {
    return extensionSections.map((section) => ({
      title: section.title ?? '',
      items: section.items.map((item) => ({
        key: item.key,
        replaces: item.replaces,
        label: item.label,
        comp: (state) => item.value(state),
        optional: item.optional,
        isVisible: item.isVisible ? (state) => item.isVisible?.(state.state) ?? true : undefined,
      })),
    }));
  }, [extensionSections]);

  const hasModelServerExtension = extensionSections.some(
    (section) =>
      section.title === WizardStepTitle.MODEL_DEPLOYMENT &&
      section.items.some(
        (item) => item.key === 'modelServer' && (item.isVisible?.(wizardState.state) ?? true),
      ),
  );

  const statusSections = React.useMemo(
    () => [
      ...getStatusSections(
        projectName,
        extensionStatusSections,
        isGenAiEnabled,
        hasModelServerExtension,
      ),
    ],
    [projectName, extensionStatusSections, isGenAiEnabled, hasModelServerExtension],
  );

  if (!wizardState.loaded.summaryLoaded) {
    return <Spinner data-testid="spinner" />;
  }

  return (
    <Form>
      <FormSection title={WizardStepTitle.REVIEW}>
        <Stack hasGutter style={{ marginTop: '14px' }}>
          {statusSections.map((section) => {
            const visibleItems = section.items.filter((item) => {
              if (item.isVisible && !item.isVisible(wizardState)) {
                return false;
              }
              if (!item.optional) {
                return true;
              }
              const value = item.comp(wizardState.state);
              return value !== undefined && value !== null && value !== '';
            });

            if (visibleItems.length === 0) {
              return null;
            }

            return (
              <StackItem key={section.title}>
                <FormSection
                  title={section.title}
                  data-testid={`review-step-${section.title.toLowerCase().replace(/\s+/g, '-')}`}
                >
                  <DescriptionList
                    isHorizontal
                    isCompact
                    horizontalTermWidthModifier={{
                      default: '15ch',
                      lg: '18ch',
                      xl: '24ch',
                    }}
                  >
                    {visibleItems.map((item) => (
                      <DescriptionListGroup key={item.key} data-testid={`review-item-${item.key}`}>
                        <DescriptionListTerm style={{ fontWeight: 'normal' }}>
                          {item.label}
                        </DescriptionListTerm>
                        <DescriptionListDescription data-testid={`review-item-${item.key}-value`}>
                          {item.comp(wizardState.state)}
                        </DescriptionListDescription>
                      </DescriptionListGroup>
                    ))}
                  </DescriptionList>
                </FormSection>
              </StackItem>
            );
          })}
        </Stack>
      </FormSection>
    </Form>
  );
};
