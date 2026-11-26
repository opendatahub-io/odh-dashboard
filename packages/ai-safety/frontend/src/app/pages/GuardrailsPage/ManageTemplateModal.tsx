import React from 'react';
import {
  Alert,
  Button,
  Bullseye,
  Content,
  ContentVariants,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Spinner,
  TextInput,
} from '@patternfly/react-core';
import { useNotification } from '~/app/hooks/useNotification';
import { createGuardrailConfiguration, updateGuardrailConfiguration } from '~/app/api/guardrails';
import { useGuardrailConfiguration } from '~/app/hooks/useGuardrails';
import GuardrailsCodeEditor from '~/app/components/GuardrailsCodeEditor';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailConfiguration, GuardrailTemplateDetail } from '~/app/types';

const TEMPLATE_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

// Starter skeleton shown for new templates: a working prompt-injection
// guardrail using a server-provided classifier rail. The model is chosen
// when the template is deployed.
const STARTER_CONFIG_YAML = `# Guardrail template: checks user input for prompt injection
# using a local classifier (no model call needed). The model that allowed
# messages are forwarded to is chosen when deploying the template.
passthrough: true
rails:
  input:
    flows:
      - hf classifier check input $classifier="prompt-injection"
  config:
    hf_classifier:
      prompt-injection:
        engine: local
        model: /app/models/prompt-injection
        task: text-classification
        threshold: 0.5
        blocked_labels:
          - injection
`;

export type ManageTemplateTarget =
  | { mode: 'create' }
  | { mode: 'create-from-template'; template: GuardrailTemplateDetail }
  | { mode: 'edit'; template: GuardrailConfiguration };

type ManageTemplateModalProps = {
  target: ManageTemplateTarget | null;
  defaultNamespace: string;
  onClose: () => void;
  onSaved: (configuration: GuardrailConfiguration) => void;
};

const hasConfigContent = (value: string): boolean => value.trim() !== '';

// Joins file names in code style with an "and" before the last item.
const joinCodeList = (keys: string[]): React.ReactNode =>
  keys.map((key, index) => (
    <React.Fragment key={key}>
      {index > 0 && (index === keys.length - 1 ? ' and ' : ', ')}
      <code>{key}</code>
    </React.Fragment>
  ));

// Why each additional file matters, for the alert above the form. The
// file names render in code style.
const ADDITIONAL_FILE_PURPOSES: Record<string, React.ReactNode> = {
  'rails.co': (
    <>
      <code>rails.co</code> defines the flows that the rails in your <code>config.yaml</code> use.
    </>
  ),
  'actions.py': (
    <>
      <code>actions.py</code> contains the code those flows run — for example, calling a classifier
      to screen messages.
    </>
  ),
};

const ManageTemplateModal: React.FC<ManageTemplateModalProps> = ({
  target,
  defaultNamespace,
  onClose,
  onSaved,
}) => {
  const notification = useNotification();
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [configYAML, setConfigYAML] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  const isEdit = target?.mode === 'edit';
  const editTemplate = isEdit ? target.template : null;
  const isFromTemplate = target?.mode === 'create-from-template';
  const sourceTemplate = isFromTemplate ? target.template : null;

  // Fetch the current contents for edit mode.
  const [detail, detailLoaded, detailError] = useGuardrailConfiguration(
    defaultNamespace,
    editTemplate?.name ?? null,
  );

  // Files beyond config.yaml: copied from the template (from-template
  // mode) or already in the configuration (edit mode) and carried along
  // unchanged — surfaced so users know more than the YAML rides along.
  const additionalFileKeys = (
    isFromTemplate ? (sourceTemplate?.files ?? []) : isEdit ? (detail?.files ?? []) : []
  )
    .filter((file) => file.key !== 'config.yaml')
    .map((file) => file.key);

  // Prefill from the template detail once it arrives (edit mode only).
  const prefillApplied = React.useRef(false);
  React.useEffect(() => {
    if (isEdit && detail && detailLoaded && !prefillApplied.current) {
      prefillApplied.current = true;
      const configFile = detail.files.find((file) => file.key === 'config.yaml');
      setConfigYAML(configFile?.content ?? '');
      setDescription(detail.description ?? '');
    }
  }, [isEdit, detail, detailLoaded]);

  // Reset the form when the target changes. New templates start from the
  // starter skeleton; edits start empty and prefill from the detail;
  // template-configures prefill from the template's contents.
  React.useEffect(() => {
    if (target) {
      prefillApplied.current = false;
      if (isEdit) {
        setName(editTemplate?.name ?? '');
        setDescription('');
        setConfigYAML('');
      } else if (isFromTemplate && sourceTemplate) {
        setName(getTemplateDisplayName(sourceTemplate.name));
        setDescription(sourceTemplate.description ?? '');
        setConfigYAML(
          sourceTemplate.files.find((file) => file.key === 'config.yaml')?.content ?? '',
        );
      } else {
        setName('');
        setDescription('');
        setConfigYAML(STARTER_CONFIG_YAML);
      }
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const nameValid = isEdit || TEMPLATE_NAME_PATTERN.test(name);
  const configValid = hasConfigContent(configYAML);
  const isSubmitDisabled =
    !target || !nameValid || !configValid || isSubmitting || (isEdit && !detailLoaded);

  const onSubmit = React.useCallback(async () => {
    if (!target || !nameValid || !configValid) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      if (isEdit && editTemplate) {
        const updated = await updateGuardrailConfiguration(
          '',
          editTemplate.namespace,
          editTemplate.name,
          {
            configYAML,
            ...(description.trim() ? { description: description.trim() } : {}),
          },
        );
        notification.success(
          'Configuration updated',
          `Guardrail configuration ${editTemplate.name} was updated.`,
        );
        onSaved(updated);
      } else {
        const created = await createGuardrailConfiguration('', {
          name,
          namespace: defaultNamespace,
          // From a template, the whole file set is cloned server-side and
          // the edited config.yaml replaces the template's — rails.co and
          // actions.py ride along unedited.
          ...(isFromTemplate && sourceTemplate
            ? {
                templateName: sourceTemplate.name,
                templateNamespace: sourceTemplate.namespace,
              }
            : {}),
          configYAML,
          ...(description.trim() ? { description: description.trim() } : {}),
        });
        notification.success(
          'Configuration created',
          `Guardrail configuration ${name} was created in namespace ${defaultNamespace}.`,
        );
        onSaved(created);
      }
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    target,
    isEdit,
    editTemplate,
    isFromTemplate,
    sourceTemplate,
    name,
    nameValid,
    configValid,
    configYAML,
    description,
    defaultNamespace,
    notification,
    onSaved,
  ]);

  if (!target) {
    return null;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="medium"
      aria-label={isEdit ? 'Edit guardrail configuration' : 'Create guardrail configuration'}
      data-testid="manage-template-modal"
    >
      <ModalHeader
        title={isEdit ? `Edit ${editTemplate?.name}` : 'Create configuration'}
        description={
          isEdit
            ? 'Edit the guardrail configuration. The config.yaml is updated in place.'
            : isFromTemplate
              ? `Create a guardrail configuration in your namespace, prefilled from the ${getTemplateDisplayName(sourceTemplate?.name ?? '')} template. Adjust the name, description, or YAML before saving.`
              : 'Create a guardrail configuration from a config.yaml in your namespace. Upload a file or write the YAML directly.'
        }
      />
      <ModalBody>
        {isEdit && detailError && (
          <Alert variant="danger" title="Failed to load template contents" isInline>
            {detailError.message}
          </Alert>
        )}
        {isEdit && !detailLoaded && !detailError && (
          <Bullseye data-testid="manage-template-loading">
            <Spinner />
          </Bullseye>
        )}
        {(!isEdit || detailLoaded) && additionalFileKeys.length > 0 && (
          <Alert
            variant="info"
            isInline
            className="pf-v6-u-mb-md"
            title={
              isFromTemplate
                ? 'Additional files copied from the template'
                : 'Additional files in this configuration'
            }
            data-testid="manage-template-additional-files"
          >
            <Content component={ContentVariants.p}>
              {joinCodeList(additionalFileKeys)}{' '}
              {isFromTemplate
                ? additionalFileKeys.length === 1
                  ? 'is a file dependency that is copied from the template to your namespace, unmodified.'
                  : 'are file dependencies that are copied from the template to your namespace, unmodified.'
                : additionalFileKeys.length === 1
                  ? 'is preserved unmodified; only the config.yaml is edited.'
                  : 'are preserved unmodified; only the config.yaml is edited.'}{' '}
              {additionalFileKeys
                .map((key) => ADDITIONAL_FILE_PURPOSES[key])
                .filter(Boolean)
                .reduce<React.ReactNode[]>((previous, node) => [...previous, ' ', node], [])}{' '}
              The configuration needs these files in its namespace to run.
            </Content>
          </Alert>
        )}
        {(!isEdit || detailLoaded) && (
          <Form>
            <FormGroup label="Name" isRequired={!isEdit} fieldId="guardrail-template-name">
              <TextInput
                isRequired={!isEdit}
                id="guardrail-template-name"
                name="guardrail-template-name"
                value={name}
                isDisabled={isEdit}
                validated={nameValid ? 'default' : 'error'}
                onChange={(_event, value) => setName(value)}
                placeholder="For example, my-injection-guardrail"
                data-testid="guardrail-template-name-input"
              />
              {!nameValid && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error">
                      Name must be lowercase alphanumeric with hyphens, start and end with an
                      alphanumeric character, and be at most 63 characters.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
            </FormGroup>
            <FormGroup label="Description" fieldId="guardrail-template-description">
              <TextInput
                id="guardrail-template-description"
                name="guardrail-template-description"
                value={description}
                onChange={(_event, value) => setDescription(value)}
                placeholder="For example, Blocks prompt injection attempts"
                data-testid="guardrail-template-description-input"
              />
            </FormGroup>
            <FormGroup label="config.yaml" isRequired fieldId="guardrail-template-config">
              <GuardrailsCodeEditor
                code={configYAML}
                onCodeChange={(value) => setConfigYAML(value)}
                data-testid="guardrail-template-config-editor"
              />
              {!configValid && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error">
                      A non-empty config.yaml is required.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
            </FormGroup>
          </Form>
        )}
        {error && (
          <Alert
            variant="danger"
            title={isEdit ? 'Failed to update configuration' : 'Failed to create configuration'}
            isInline
            className="pf-v6-u-mt-md"
            data-testid="manage-template-error"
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
          data-testid="guardrail-template-submit-button"
        >
          {isEdit ? 'Save' : 'Create'}
        </Button>
        <Button variant="link" onClick={onClose} data-testid="guardrail-template-cancel-button">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default ManageTemplateModal;
