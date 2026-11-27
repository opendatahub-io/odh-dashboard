import React from 'react';
import {
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  Select,
  SelectOption,
  SelectList,
  Spinner,
  TextInput,
} from '@patternfly/react-core';
import { useServingModels } from '~/app/hooks/useGuardrails';
import { GuardrailModelWiring } from '~/app/types';

const NONE_KEY = '__none__';
const CUSTOM_KEY = '__custom__';

export const isValidModelEndpoint = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
};

type GuardrailModelPickerProps = {
  namespace: string;
  /** Label for the none option, e.g. "None (checks only)". */
  noneLabel: string;
  /** Helper text under the select. */
  helperText: string;
  /** Prefix for data-testid attributes: renders {prefix}-select, -name-input, -endpoint-input. */
  testIdPrefix: string;
  /**
   * Fires with null when none is selected, or the (possibly partial)
   * wiring as the user types — parents validate completeness before
   * submitting.
   */
  onChange: (value: GuardrailModelWiring | null) => void;
};

/**
 * Model wiring picker: none, a served model from the namespace, or a
 * custom name and endpoint. Uncontrolled — remount (via key) to reset.
 */
const GuardrailModelPicker: React.FC<GuardrailModelPickerProps> = ({
  namespace,
  noneLabel,
  helperText,
  testIdPrefix,
  onChange,
}) => {
  const [selectedKey, setSelectedKey] = React.useState<string>(NONE_KEY);
  const [isOpen, setIsOpen] = React.useState(false);
  const [modelName, setModelName] = React.useState('');
  const [modelEndpoint, setModelEndpoint] = React.useState('');
  const [servingModels, modelsLoaded, modelsError] = useServingModels(namespace);

  const modelOptions = React.useMemo(() => {
    const options: React.ReactNode[] = [
      <SelectOption key={NONE_KEY} value={NONE_KEY}>
        {noneLabel}
      </SelectOption>,
    ];
    if (modelsLoaded || modelsError) {
      servingModels.forEach((model) => {
        const key = `${model.kind}/${model.resourceName}`;
        options.push(
          <SelectOption
            key={key}
            value={key}
            isDisabled={!model.ready || !model.endpoint}
            description={model.kind}
            data-testid={`${testIdPrefix}-option-${model.name}`}
          >
            {model.name}
          </SelectOption>,
        );
      });
    }
    options.push(
      <SelectOption key={CUSTOM_KEY} value={CUSTOM_KEY}>
        Custom model…
      </SelectOption>,
    );
    return options;
  }, [servingModels, modelsLoaded, modelsError, noneLabel, testIdPrefix]);

  const onModelSelect = React.useCallback(
    (_event: React.MouseEvent | undefined, value: string | number | undefined) => {
      if (typeof value !== 'string') {
        return;
      }
      setSelectedKey(value);
      setIsOpen(false);
      if (value === NONE_KEY) {
        setModelName('');
        setModelEndpoint('');
        onChange(null);
      } else if (value === CUSTOM_KEY) {
        setModelName('');
        setModelEndpoint('');
        // Half-filled custom wiring: the parent validates completeness.
        onChange({ name: '', endpoint: '' });
      } else {
        const model = servingModels.find((m) => `${m.kind}/${m.resourceName}` === value);
        if (model) {
          setModelName(model.name);
          setModelEndpoint(model.endpoint ?? '');
          onChange({ name: model.name, endpoint: model.endpoint ?? '' });
        }
      }
    },
    [servingModels, onChange],
  );

  return (
    <>
      <FormGroup label="Model" fieldId={`${testIdPrefix}-select`}>
        <Select
          isOpen={isOpen}
          onOpenChange={(open) => setIsOpen(open)}
          onSelect={onModelSelect}
          maxMenuHeight="300px"
          popperProps={{ appendTo: 'inline' }}
          toggle={(toggleRef) => (
            <MenuToggle
              ref={toggleRef}
              onClick={() => setIsOpen(!isOpen)}
              isExpanded={isOpen}
              isFullWidth
              data-testid={`${testIdPrefix}-select`}
            >
              {modelsLoaded || modelsError ? (
                selectedKey === NONE_KEY ? (
                  noneLabel
                ) : selectedKey === CUSTOM_KEY ? (
                  'Custom model…'
                ) : (
                  modelName
                )
              ) : (
                <Spinner size="sm" aria-label="Loading models" />
              )}
            </MenuToggle>
          )}
          selected={selectedKey}
        >
          <SelectList>{modelOptions}</SelectList>
        </Select>
        <FormHelperText>
          <HelperText>
            <HelperTextItem>{helperText}</HelperTextItem>
          </HelperText>
        </FormHelperText>
      </FormGroup>
      {selectedKey === CUSTOM_KEY && (
        <>
          <FormGroup label="Model name" isRequired fieldId={`${testIdPrefix}-name`}>
            <TextInput
              id={`${testIdPrefix}-name`}
              name={`${testIdPrefix}-name`}
              value={modelName}
              onChange={(_event, value) => {
                setModelName(value);
                onChange({ name: value, endpoint: modelEndpoint });
              }}
              placeholder="For example, Qwen/Qwen3-VL-30B-A3B-Instruct"
              data-testid={`${testIdPrefix}-name-input`}
            />
          </FormGroup>
          <FormGroup label="Model endpoint" isRequired fieldId={`${testIdPrefix}-endpoint`}>
            <TextInput
              id={`${testIdPrefix}-endpoint`}
              name={`${testIdPrefix}-endpoint`}
              value={modelEndpoint}
              validated={
                modelEndpoint === '' || isValidModelEndpoint(modelEndpoint.trim())
                  ? 'default'
                  : 'error'
              }
              onChange={(_event, value) => {
                setModelEndpoint(value);
                onChange({ name: modelName, endpoint: value });
              }}
              placeholder="For example, https://my-model-predictor.my-project.svc.cluster.local:8080/v1"
              data-testid={`${testIdPrefix}-endpoint-input`}
            />
            {modelEndpoint !== '' && !isValidModelEndpoint(modelEndpoint.trim()) && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    Endpoint must be an http or https URL, including the /v1 suffix.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
        </>
      )}
    </>
  );
};

export default GuardrailModelPicker;
