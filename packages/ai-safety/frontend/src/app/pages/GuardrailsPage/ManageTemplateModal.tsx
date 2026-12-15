import React from 'react';
import {
  Alert,
  Bullseye,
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
import { DashboardModalFooter } from '@odh-dashboard/ui-core';
import { useNotification } from '~/app/hooks/useNotification';
import {
  useCanCreateGuardrailConfigurations,
  useCanUpdateGuardrailConfiguration,
} from '~/app/hooks/useGuardrailsAccess';
import { createGuardrailConfiguration, updateGuardrailConfiguration } from '~/app/api/guardrails';
import { useGuardrailConfiguration } from '~/app/hooks/useGuardrails';
import GuardrailsCodeEditor from '~/app/components/GuardrailsCodeEditor';
import { DNS1123_PATTERN, getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailConfiguration, GuardrailTemplateDetail } from '~/app/types';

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
  // The project selected on the parent screen; configurations are always
  // created in it.
  defaultNamespace: string;
  onClose: () => void;
  onSaved: (configuration: GuardrailConfiguration) => void;
};

const hasConfigContent = (value: string): boolean => value.trim() !== '';

const ManageTemplateModal: React.FC<ManageTemplateModalProps> = ({
  target,
  defaultNamespace,
  onClose,
  onSaved,
}) => {
  const notification = useNotification();
  // The configuration is created in the project selected on the parent
  // screen — the modal offers no project field.
  const namespace = defaultNamespace;
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [configYAML, setConfigYAML] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  // Surface a submit failure where the user can see it: the error alert
  // sits at the top of the body, and the modal scrolls it into view —
  // the code editor below can be tall enough to push a bottom-placed
  // alert off-screen.
  const errorRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  const isEdit = target?.mode === 'edit';
  const editTemplate = isEdit ? target.template : null;
  const isFromTemplate = target?.mode === 'create-from-template';
  const sourceTemplate = isFromTemplate ? target.template : null;

  // The write review runs when the modal opens (the action was exposed):
  // create modes check the create permission, edit mode the name-aware
  // update permission for this configuration, and the user is told here
  // when the operation is not permitted — including grants scoped to
  // exactly this configuration's name.
  const { isAllowed: canUpdate, loaded: updateAccessLoaded } = useCanUpdateGuardrailConfiguration(
    isEdit ? namespace : '',
    isEdit ? (editTemplate?.name ?? null) : null,
    !!target && isEdit,
  );
  const { isAllowed: canCreate, loaded: createAccessLoaded } = useCanCreateGuardrailConfigurations(
    isEdit ? '' : namespace,
    !!target && !isEdit,
  );
  // Pending reviews deny submission (fail closed): a prefilled editor must
  // not enable Save while the write permission is still unknown. The
  // denial message is shown only once the review settles as denied — a
  // pending review is not a denial.
  const writeAccessPending = !!target && (isEdit ? !updateAccessLoaded : !createAccessLoaded);
  const writeAccessDeniedSettled =
    !!target && (isEdit ? updateAccessLoaded && !canUpdate : createAccessLoaded && !canCreate);

  // Fetch the current contents for edit mode.
  const [detail, detailLoaded, detailError] = useGuardrailConfiguration(
    defaultNamespace,
    editTemplate?.name ?? null,
  );

  // Prefill from the template detail once it arrives (edit mode only).
  const prefillApplied = React.useRef(false);
  const originalConfigYAML = React.useRef('');
  React.useEffect(() => {
    if (isEdit && detail && detailLoaded && !prefillApplied.current) {
      prefillApplied.current = true;
      const configFile = detail.files.find((file) => file.key === 'config.yaml');
      const yaml = configFile?.content ?? '';
      setConfigYAML(yaml);
      originalConfigYAML.current = yaml;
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
        const templateYAML =
          sourceTemplate.files.find((file) => file.key === 'config.yaml')?.content ?? '';
        setConfigYAML(templateYAML);
        originalConfigYAML.current = templateYAML;
      } else {
        setName('');
        setDescription('');
        setConfigYAML(STARTER_CONFIG_YAML);
        originalConfigYAML.current = STARTER_CONFIG_YAML;
      }
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const nameValid = isEdit || DNS1123_PATTERN.test(name);
  const configValid = hasConfigContent(configYAML);
  const isSubmitDisabled =
    !target ||
    !nameValid ||
    !configValid ||
    isSubmitting ||
    (isEdit && !detailLoaded) ||
    writeAccessPending ||
    writeAccessDeniedSettled;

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
            // Only send the YAML when it changed — a description-only
            // edit skips YAML validation server-side.
            ...(configYAML !== originalConfigYAML.current ? { configYAML } : {}),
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
          namespace,
          // From a template, the whole file set is cloned server-side and
          // the edited config.yaml replaces the template's — rails.co and
          // actions.py ride along unedited.
          ...(isFromTemplate && sourceTemplate
            ? {
                templateName: sourceTemplate.name,
                templateNamespace: sourceTemplate.namespace,
              }
            : {}),
          // From-template: only send the YAML when it changed — an
          // unchanged YAML skips server-side validation. Hand-authored:
          // the YAML IS the content, always send it.
          ...(isFromTemplate && configYAML === originalConfigYAML.current ? {} : { configYAML }),
          ...(description.trim() ? { description: description.trim() } : {}),
        });
        notification.success(
          'Configuration created',
          `Guardrail configuration ${name} was created in namespace ${namespace}.`,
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
    namespace,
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
      aria-label={isEdit ? 'Edit guardrail configuration' : 'Save guardrail configuration'}
      data-testid="manage-template-modal"
    >
      <ModalHeader
        title={isEdit ? `Edit ${editTemplate?.name}` : 'Save guardrail configuration'}
        description={
          isEdit
            ? 'Edit the guardrail configuration. The config.yaml is updated in place.'
            : isFromTemplate
              ? `Create a guardrail configuration in your namespace, prefilled from the ${getTemplateDisplayName(sourceTemplate?.name ?? '')} template. Adjust the name, description, or YAML before saving.`
              : 'Create a guardrail configuration from a config.yaml in your namespace. Upload a file or write the YAML directly.'
        }
      />
      <ModalBody>
        {writeAccessDeniedSettled && (
          <Alert
            variant="warning"
            title="Access denied"
            isInline
            className="pf-v6-u-mb-md"
            data-testid="manage-template-permission-denied"
          >
            {isEdit
              ? `You do not have permission to update the configuration ${editTemplate?.name} in namespace ${namespace}.`
              : `You do not have permission to create configurations in namespace ${namespace}.`}
          </Alert>
        )}
        {error && (
          <div ref={errorRef}>
            <Alert
              variant="danger"
              title={isEdit ? 'Failed to update configuration' : 'Failed to create configuration'}
              isInline
              className="pf-v6-u-mb-md"
              data-testid="manage-template-error"
            >
              {error.message}
            </Alert>
          </div>
        )}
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
        {isEdit && (detail?.attachedServers ?? editTemplate?.attachedServers ?? []).length > 0 && (
          <Alert
            variant="warning"
            isInline
            className="pf-v6-u-mb-md"
            title="Configuration is in use"
            data-testid="manage-template-in-use"
          >
            This configuration is referenced by{' '}
            {(detail?.attachedServers ?? editTemplate?.attachedServers ?? []).join(', ')}. Your
            changes are saved to the configuration; the running server keeps using its cached copy
            until it restarts.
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
            <FormGroup
              label="Your configuration (YAML)"
              isRequired
              fieldId="guardrail-template-config"
            >
              {isFromTemplate && (
                <p
                  className="pf-v6-u-color-200 pf-v6-u-mb-sm"
                  data-testid="guardrail-template-config-prefill"
                >
                  Prefilled from template. Edit your copy as needed; the template baseline stays
                  unchanged. Supporting files are retained.
                </p>
              )}
              <GuardrailsCodeEditor
                code={configYAML}
                onCodeChange={(value) => setConfigYAML(value)}
                data-testid="guardrail-template-config-editor"
              />
              <p
                className="pf-v6-u-color-200 pf-v6-u-mt-sm"
                data-testid="guardrail-template-config-note"
              >
                Do not include credentials; use cluster-secret references for required dependencies.
                Syntax and basic structure are checked, not endpoint access or NeMo schema
                compatibility. Confirm that any added rails are supported by the bundled NeMo
                version.
              </p>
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
      </ModalBody>
      <ModalFooter>
        <DashboardModalFooter
          submitLabel={isEdit ? 'Save' : 'Save guardrail'}
          onSubmit={onSubmit}
          onCancel={onClose}
          isSubmitDisabled={isSubmitDisabled}
          isSubmitLoading={isSubmitting}
          submitButtonTestId="guardrail-template-submit-button"
          cancelButtonTestId="guardrail-template-cancel-button"
        />
      </ModalFooter>
    </Modal>
  );
};

export default ManageTemplateModal;
