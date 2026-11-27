import React from 'react';
import {
  FormGroup,
  FormHelperText,
  Alert,
  HelperTextItem,
  Stack,
  StackItem,
  Tooltip,
} from '@patternfly/react-core';
import { type ZodIssue } from 'zod';
import SimpleSelect from '@odh-dashboard/ui-core/components/SimpleSelect';
import { FieldValidationProps } from '@odh-dashboard/ui-core/hooks/useZodFormValidation';
import { ZodErrorHelperText } from '@odh-dashboard/ui-core/components/ZodErrorFormHelperText';
import {
  ModelServingCompatibleTypes,
  isModelServingCompatible,
  getModelServingCompatibility,
  isGeneratedSecretName,
} from '@odh-dashboard/k8s-core';
import type {
  Connection,
  ConnectionTypeConfigMapObj,
  PersistentVolumeClaimKind,
} from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { hasOnlyExtensionFields, ModelLocationInputFields } from './ModelLocationInputFields';
import { NIMModelLocationOption } from './modelLocationFields/NIMModelLocation';
import { useEnabledModelServingConnectionTypes } from './modelLocationFields/useEnabledConnectionTypes';
import { ociOption, s3Option, uriOption } from './modelLocationFields/modelLocationTypes';
import { useWizardFieldOverrides } from '../dynamicFormUtils';
import {
  isModelLocationFieldOverride,
  isModelLocationType,
  ModelLocationData,
  ModelLocationType,
} from '../../../shared/types/form-data';
import { UseModelDeploymentWizardState } from '../useDeploymentWizard';

// Component

type ModelLocationSelectFieldProps = {
  wizardState: UseModelDeploymentWizardState;
  modelLocation?: ModelLocationData['type'];
  validationProps?: FieldValidationProps;
  validationIssues?: ZodIssue[];
  setModelLocationData: (data: ModelLocationData | undefined) => void;
  resetModelLocationData: () => void;
  modelLocationData?: ModelLocationData;
  connections: Connection[];
  connectionsError?: Error;
  setSelectedConnection: (connection: Connection | undefined) => void;
  selectedConnection: Connection | undefined;
  pvcs: PersistentVolumeClaimKind[];
  connectionTypes: ConnectionTypeConfigMapObj[];
};
export const ModelLocationSelectField: React.FC<ModelLocationSelectFieldProps> = ({
  wizardState,
  modelLocation,
  validationProps,
  validationIssues = [],
  setModelLocationData,
  resetModelLocationData,
  modelLocationData,
  connections,
  connectionsError,
  setSelectedConnection,
  selectedConnection,
  pvcs,
  connectionTypes,
}) => {
  const isEditing = wizardState.initialData?.isEditing ?? false;
  const isNimWizardEnabled = useIsAreaAvailable(SupportedArea.NIM_WIZARD).status;
  const modelLocationOverrides = useWizardFieldOverrides(
    isModelLocationFieldOverride,
    wizardState.state,
  );
  const hiddenLocationKeys = React.useMemo(
    () =>
      new Set(
        modelLocationOverrides
          .filter(
            (override) =>
              override.hideOptionWhenEditingOtherLocation &&
              isEditing &&
              modelLocation &&
              modelLocation !== override.locationKey,
          )
          .map((override) => override.locationKey),
      ),
    [modelLocationOverrides, isEditing, modelLocation],
  );
  const editingLocationOverride = React.useMemo(
    () =>
      modelLocationOverrides.find(
        (override) =>
          override.disableWhenEditing && isEditing && modelLocation === override.locationKey,
      ),
    [modelLocationOverrides, isEditing, modelLocation],
  );
  const isLocationSelectDisabled =
    modelLocationData?.disableInputFields || !!editingLocationOverride;
  const locationDisabledTooltip = editingLocationOverride?.disabledTooltip;

  // Filtered types for the dropdown so only enabled types are shown
  const { s3ConnectionTypes, ociConnectionTypes, uriConnectionTypes } =
    useEnabledModelServingConnectionTypes(connectionTypes);

  // Compute selectedKey from connectionTypeObject when available (for prefilled data)
  const computeSelectedOption = React.useMemo<{ key: string; label: string } | undefined>(() => {
    if (modelLocationData?.connectionTypeObject && modelLocation === ModelLocationType.NEW) {
      const connectionType = modelLocationData.connectionTypeObject;
      return {
        key: isModelServingCompatible(connectionType, ModelServingCompatibleTypes.S3ObjectStorage)
          ? s3Option.key
          : isModelServingCompatible(connectionType, ModelServingCompatibleTypes.OCI)
          ? ociOption.key
          : uriOption.key,
        label: isModelServingCompatible(connectionType, ModelServingCompatibleTypes.S3ObjectStorage)
          ? s3Option.label
          : isModelServingCompatible(connectionType, ModelServingCompatibleTypes.OCI)
          ? ociOption.label
          : uriOption.label,
      };
    }

    // Fallback if there is no connectionTypeObject, get the connection type from the connection
    if (modelLocationData?.connection && modelLocation !== ModelLocationType.EXISTING) {
      const connection = connections.find((c) => c.metadata.name === modelLocationData.connection);
      if (connection) {
        const compatibleType = getModelServingCompatibility(connection)[0];
        switch (compatibleType) {
          case ModelServingCompatibleTypes.S3ObjectStorage:
            return { key: s3Option.key, label: s3Option.label };
          case ModelServingCompatibleTypes.OCI:
            return { key: ociOption.key, label: ociOption.label };
          case ModelServingCompatibleTypes.URI:
            return { key: uriOption.key, label: uriOption.label };
        }
      }
    }
    return undefined;
  }, [
    modelLocationData?.connectionTypeObject,
    modelLocationData?.connection,
    modelLocation,
    connections,
  ]);

  // State for user selections (overrides computed when user changes)
  const [userSelectedOption, setUserSelectedOption] = React.useState<
    { key: string; label: string } | undefined
  >(undefined);

  // Use user selection if available, otherwise use computed
  const selectedOption = userSelectedOption ?? computeSelectedOption;

  const currentKey = React.useMemo(
    () =>
      selectedOption?.key ??
      (modelLocation === ModelLocationType.PVC ||
      modelLocation === ModelLocationType.EXISTING ||
      modelLocation === NIMModelLocationOption.key
        ? modelLocation
        : undefined),
    [selectedOption, modelLocation],
  );

  // Makes sure we don't show the existing connection option if we only have generated connections
  const nonGeneratedConnections = React.useMemo(() => {
    return connections.filter((c) => !isGeneratedSecretName(c.metadata.name));
  }, [connections]);

  const baseOptions = React.useMemo(() => {
    const options: { key: string; label: string }[] = [
      ...(nonGeneratedConnections.length > 0
        ? [{ key: ModelLocationType.EXISTING, label: 'Existing connection' }]
        : []),
      ...(pvcs.length > 0 ? [{ key: ModelLocationType.PVC, label: 'Cluster storage' }] : []),
    ];

    // Always include the base option of the selected connection type (URI, OCI, S3) for edit prefill scenarios
    const hasS3Selected = selectedOption?.key === s3Option.key;
    const hasOCISelected = selectedOption?.key === ociOption.key;
    const hasURISelected = selectedOption?.key === uriOption.key;

    if (s3ConnectionTypes.length > 0 || hasS3Selected) {
      options.push({ key: s3Option.key, label: s3Option.label });
    }
    if (ociConnectionTypes.length > 0 || hasOCISelected) {
      options.push({ key: ociOption.key, label: ociOption.label });
    }
    if (uriConnectionTypes.length > 0 || hasURISelected) {
      options.push({ key: uriOption.key, label: uriOption.label });
    }
    if (isNimWizardEnabled && !hiddenLocationKeys.has(NIMModelLocationOption.key)) {
      options.push(NIMModelLocationOption);
    }
    return options;
  }, [
    nonGeneratedConnections.length,
    pvcs.length,
    s3ConnectionTypes.length,
    ociConnectionTypes.length,
    uriConnectionTypes.length,
    selectedOption?.key,
    isNimWizardEnabled,
    hiddenLocationKeys,
  ]);

  const selectOptions = React.useMemo(() => {
    if (baseOptions.length <= 1) {
      // Placeholder to avoid auto selecting as different options load in (doesn't actually show in the dropdown)
      return [
        {
          key: '__placeholder__',
          label: 'Select model location',
          isPlaceholder: true,
          isDisabled: true,
          optionKey: '__placeholder__',
        },
        ...baseOptions,
      ];
    }
    return baseOptions;
  }, [baseOptions]);

  const handleModelLocationChange = (key: string) => {
    if (key === '__placeholder__') {
      return;
    }
    if (key === currentKey) {
      return;
    }
    setSelectedConnection(undefined);
    resetModelLocationData();
    setUserSelectedOption(undefined);
    const newOption = selectOptions.find((option) => option.key === key);
    if (newOption && isModelLocationType(key) && key !== ModelLocationType.NEW) {
      setModelLocationData({
        type: key,
        fieldValues: {},
        additionalFields: {},
      });
      setUserSelectedOption(newOption);
    } else {
      const optionToTypes: Partial<
        Record<string, { option: typeof s3Option; types: ConnectionTypeConfigMapObj[] }>
      > = {
        [s3Option.key]: { option: s3Option, types: s3ConnectionTypes },
        [ociOption.key]: { option: ociOption, types: ociConnectionTypes },
        [uriOption.key]: { option: uriOption, types: uriConnectionTypes },
      };

      const match = optionToTypes[key];
      if (match) {
        setUserSelectedOption({ key: match.option.key, label: match.option.label });
        setModelLocationData({
          type: ModelLocationType.NEW,
          connectionTypeObject: match.types.length > 1 ? undefined : match.types[0],
          fieldValues: {},
          additionalFields: {},
        });
      }
    }
  };

  const modelLocationSelect = (
    <SimpleSelect
      isDisabled={isLocationSelectDisabled}
      dataTestId="model-location-select"
      options={selectOptions}
      onChange={handleModelLocationChange}
      onBlur={validationProps?.onBlur}
      placeholder="Select model location"
      value={currentKey}
      toggleProps={{ style: { minWidth: '450px' } }}
    />
  );

  return (
    <>
      {modelLocationData?.prefillAlertText && (
        <Alert
          variant="info"
          isInline
          isPlain
          title={modelLocationData.prefillAlertText}
          data-testid="prefill-alert"
        />
      )}
      <FormGroup fieldId="model-location-select" label="Model location" isRequired>
        <FormHelperText>
          <HelperTextItem>Where is the model currently located?</HelperTextItem>
        </FormHelperText>
        <Stack hasGutter>
          <StackItem>
            {locationDisabledTooltip ? (
              <Tooltip content={locationDisabledTooltip}>
                <span>{modelLocationSelect}</span>
              </Tooltip>
            ) : (
              modelLocationSelect
            )}
          </StackItem>
          <ZodErrorHelperText zodIssue={validationIssues} />
          {connectionsError && (
            <StackItem>
              <Alert
                variant="warning"
                isInline
                title="Connections could not be loaded"
                data-testid="connections-load-error"
              >
                Existing connections are unavailable: {connectionsError.message}
              </Alert>
            </StackItem>
          )}
          {modelLocation && !hasOnlyExtensionFields(modelLocation) && (
            <StackItem>
              <ModelLocationInputFields
                wizardState={wizardState}
                modelLocation={modelLocation}
                connections={connections}
                connectionTypes={connectionTypes}
                selectedConnection={selectedConnection}
                setSelectedConnection={setSelectedConnection}
                setModelLocationData={setModelLocationData}
                resetModelLocationData={resetModelLocationData}
                modelLocationData={modelLocationData}
                pvcs={pvcs}
                customTypeOption={selectedOption}
              />
            </StackItem>
          )}
        </Stack>
      </FormGroup>
    </>
  );
};
