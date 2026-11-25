import React from 'react';
import {
  Alert,
  Button,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  TextInput,
} from '@patternfly/react-core';
import { useNotification } from '~/app/hooks/useNotification';
import { createConfigurationFromTemplate } from '~/app/api/guardrails';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailModelWiring, GuardrailTemplate } from '~/app/types';
import GuardrailModelPicker, { isValidModelEndpoint } from './GuardrailModelPicker';

const DNS1123_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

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
  const [model, setModel] = React.useState<GuardrailModelWiring | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  const namespace = defaultNamespace;

  const nameValid = DNS1123_PATTERN.test(name);

  const modelWiringStarted = model !== null;
  const modelValid =
    !modelWiringStarted ||
    (model.name.trim() !== '' && isValidModelEndpoint(model.endpoint.trim()));

  const isSubmitDisabled = !template || !nameValid || !modelValid || isSubmitting;

  React.useEffect(() => {
    if (template) {
      setName(getTemplateDisplayName(template.name));
      setError(null);
      setModel(null);
    }
  }, [template]);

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
        ...(model && model.name.trim() !== '' && isValidModelEndpoint(model.endpoint.trim())
          ? { model: { name: model.name.trim(), endpoint: model.endpoint.trim() } }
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
  }, [template, name, nameValid, modelValid, model, namespace, notification, onCreated]);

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
          <GuardrailModelPicker
            key={template.name}
            namespace={namespace}
            noneLabel="None (checks only)"
            helperText="Optional: the model allowed messages are forwarded to. Guardrails with classifier rails need no model."
            testIdPrefix="guardrail-configuration-model"
            onChange={setModel}
          />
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
