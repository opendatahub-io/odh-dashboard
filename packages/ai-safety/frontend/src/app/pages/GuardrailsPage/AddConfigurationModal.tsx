import React from 'react';
import {
  Alert,
  Button,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
  SelectOption,
  SelectList,
  Spinner,
  TextInput,
} from '@patternfly/react-core';
import { useNotification } from '~/app/hooks/useNotification';
import { createConfigurationFromTemplate } from '~/app/api/guardrails';
import { useServingModels } from '~/app/hooks/useGuardrails';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailTemplate } from '~/app/types';

const DNS1123_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const isValidEndpoint = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
};

type AddConfigurationModalProps = {
  template: GuardrailTemplate | null;
  defaultNamespace: string;
  onClose: () => void;
  onCreated: (namespace: string) => void;
};

const AddConfigurationModal: React.FC<AddConfigurationModalProps> = ({
  template,
  defaultNamespace,
  onClose,
  onCreated,
}) => {
  const notification = useNotification();
  const [name, setName] = React.useState('');
  const [selectedModelKey, setSelectedModelKey] = React.useState<string>('__none__');
  const [isModelOpen, setIsModelOpen] = React.useState(false);
  const [modelName, setModelName] = React.useState('');
  const [modelEndpoint, setModelEndpoint] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  const namespace = defaultNamespace;
  const [servingModels, modelsLoaded] = useServingModels(namespace);

  const nameValid = DNS1123_PATTERN.test(name);

  const modelWiringStarted = modelName.trim() !== '' || modelEndpoint.trim() !== '';
  const modelValid =
    !modelWiringStarted || (modelName.trim() !== '' && isValidEndpoint(modelEndpoint.trim()));

  const isSubmitDisabled = !template || !nameValid || !modelValid || isSubmitting;

  React.useEffect(() => {
    if (template) {
      setName(getTemplateDisplayName(template.name));
      setError(null);
      setSelectedModelKey('__none__');
      setModelName('');
      setModelEndpoint('');
    }
  }, [template]);

  const modelOptions = React.useMemo(() => {
    const options: React.ReactNode[] = [
      <SelectOption key="__none__" value="__none__">
        None (checks only)
      </SelectOption>,
    ];
    if (modelsLoaded) {
      servingModels.forEach((model) => {
        const key = `${model.kind}/${model.resourceName}`;
        options.push(
          <SelectOption
            key={key}
            value={key}
            isDisabled={!model.ready || !model.endpoint}
            description={model.kind}
          >
            {model.name}
          </SelectOption>,
        );
      });
    }
    options.push(
      <SelectOption key="__custom__" value="__custom__">
        Custom model…
      </SelectOption>,
    );
    return options;
  }, [servingModels, modelsLoaded]);

  const onModelSelect = React.useCallback(
    (_event: React.MouseEvent | undefined, value: string | number | undefined) => {
      if (typeof value !== 'string') {
        return;
      }
      setSelectedModelKey(value);
      setIsModelOpen(false);
      if (value === '__none__') {
        setModelName('');
        setModelEndpoint('');
      } else if (value === '__custom__') {
        setModelName('');
        setModelEndpoint('');
      } else {
        const model = servingModels.find((m) => `${m.kind}/${m.resourceName}` === value);
        if (model) {
          setModelName(model.name);
          setModelEndpoint(model.endpoint ?? '');
        }
      }
    },
    [servingModels],
  );

  const onSubmit = React.useCallback(async () => {
    if (!template || !nameValid || !modelValid) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await createConfigurationFromTemplate('', {
        name,
        namespace,
        templateName: template.name,
        templateNamespace: template.namespace,
        ...(modelWiringStarted
          ? { model: { name: modelName.trim(), endpoint: modelEndpoint.trim() } }
          : {}),
      });
      notification.success(
        'Configuration created',
        `Configuration ${name} was created in namespace ${namespace}. Attach it to a guardrails server to activate it.`,
      );
      onCreated(namespace);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    template,
    name,
    nameValid,
    modelValid,
    modelWiringStarted,
    modelName,
    modelEndpoint,
    namespace,
    notification,
    onCreated,
  ]);

  if (!template) {
    return null;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="small"
      aria-label="Create configuration from template"
      data-testid="add-configuration-modal"
    >
      <ModalHeader
        title="Create configuration"
        description={`Create a configuration from the ${getTemplateDisplayName(template.name)} template. Attach it to a guardrails server when you are ready to use it.`}
      />
      <ModalBody>
        <Form>
          <FormGroup label="Configuration name" isRequired fieldId="guardrail-configuration-name">
            <TextInput
              isRequired
              id="guardrail-configuration-name"
              name="guardrail-configuration-name"
              value={name}
              validated={name === '' || nameValid ? 'default' : 'error'}
              onChange={(_event, value) => setName(value)}
              placeholder="For example, my-pii-guardrail"
              data-testid="guardrail-configuration-name-input"
            />
            {name !== '' && !nameValid && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    Must be lowercase alphanumeric with hyphens, start and end with alphanumeric,
                    and be at most 63 characters.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
          <FormGroup label="Model" fieldId="guardrail-configuration-model">
            <Select
              isOpen={isModelOpen}
              onOpenChange={(open) => setIsModelOpen(open)}
              onSelect={onModelSelect}
              maxMenuHeight="300px"
              popperProps={{ appendTo: 'inline' }}
              toggle={(toggleRef) => (
                <MenuToggle
                  ref={toggleRef}
                  onClick={() => setIsModelOpen(!isModelOpen)}
                  isExpanded={isModelOpen}
                  isFullWidth
                  data-testid="guardrail-configuration-model-select"
                >
                  {modelsLoaded ? (
                    selectedModelKey === '__none__' ? (
                      'None (checks only)'
                    ) : selectedModelKey === '__custom__' ? (
                      'Custom model…'
                    ) : (
                      modelName
                    )
                  ) : (
                    <Spinner size="sm" aria-label="Loading models" />
                  )}
                </MenuToggle>
              )}
              selected={selectedModelKey}
            >
              <SelectList>{modelOptions}</SelectList>
            </Select>
            <FormHelperText>
              <HelperText>
                <HelperTextItem>
                  Optional: the model allowed messages are forwarded to. Guardrails with classifier
                  rails need no model.
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          {selectedModelKey === '__custom__' && (
            <>
              <FormGroup
                label="Model name"
                isRequired={modelWiringStarted}
                fieldId="guardrail-configuration-model-name"
              >
                <TextInput
                  id="guardrail-configuration-model-name"
                  name="guardrail-configuration-model-name"
                  value={modelName}
                  onChange={(_event, value) => setModelName(value)}
                  placeholder="For example, Qwen/Qwen3-VL-30B-A3B-Instruct"
                  data-testid="guardrail-configuration-model-name-input"
                />
              </FormGroup>
              <FormGroup
                label="Model endpoint"
                isRequired={modelWiringStarted}
                fieldId="guardrail-configuration-model-endpoint"
              >
                <TextInput
                  id="guardrail-configuration-model-endpoint"
                  name="guardrail-configuration-model-endpoint"
                  value={modelEndpoint}
                  validated={
                    modelEndpoint === '' || isValidEndpoint(modelEndpoint.trim())
                      ? 'default'
                      : 'error'
                  }
                  onChange={(_event, value) => setModelEndpoint(value)}
                  placeholder="For example, https://my-model-predictor.my-project.svc.cluster.local:8080/v1"
                  data-testid="guardrail-configuration-model-endpoint-input"
                />
                {modelEndpoint !== '' && !isValidEndpoint(modelEndpoint.trim()) && (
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
        </Form>
        {error && (
          <Alert
            variant="danger"
            title="Failed to create configuration"
            isInline
            className="pf-v6-u-mt-md"
            data-testid="add-configuration-error"
          >
            {error.message}
          </Alert>
        )}
      </ModalBody>
      <ModalFooter>
        <Button
          variant="primary"
          onClick={onSubmit}
          isDisabled={isSubmitDisabled}
          isLoading={isSubmitting}
          data-testid="add-configuration-submit-button"
        >
          Create
        </Button>
        <Button variant="link" onClick={onClose} data-testid="add-configuration-cancel-button">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default AddConfigurationModal;
