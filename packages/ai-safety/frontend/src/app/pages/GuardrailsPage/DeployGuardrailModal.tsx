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
import { addGuardrailServerConfig } from '~/app/api/guardrails';
import { useServingModels } from '~/app/hooks/useGuardrails';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailServer, GuardrailTemplate } from '~/app/types';

const DNS1123_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const NEW_SERVER_KEY = '__new__';

const isValidEndpoint = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
};

type DeployGuardrailModalProps = {
  template: GuardrailTemplate | null;
  defaultNamespace: string;
  servers: GuardrailServer[];
  onClose: () => void;
  onDeployed: (namespace: string) => void;
};

const DeployGuardrailModal: React.FC<DeployGuardrailModalProps> = ({
  template,
  defaultNamespace,
  servers,
  onClose,
  onDeployed,
}) => {
  const notification = useNotification();
  const [configId, setConfigId] = React.useState('');
  const [serverKey, setServerKey] = React.useState<string>('');
  const [newServerName, setNewServerName] = React.useState('');
  const [isServerOpen, setIsServerOpen] = React.useState(false);
  const [selectedModelKey, setSelectedModelKey] = React.useState<string>('__none__');
  const [isModelOpen, setIsModelOpen] = React.useState(false);
  const [modelName, setModelName] = React.useState('');
  const [modelEndpoint, setModelEndpoint] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);

  const namespace = defaultNamespace;
  const [servingModels, modelsLoaded] = useServingModels(namespace);

  const nameValid = DNS1123_PATTERN.test(configId);
  const serverName = serverKey === NEW_SERVER_KEY ? newServerName : serverKey;
  const serverNameValid = serverKey !== NEW_SERVER_KEY || DNS1123_PATTERN.test(newServerName);

  const modelWiringStarted = modelName.trim() !== '' || modelEndpoint.trim() !== '';
  const modelValid =
    !modelWiringStarted || (modelName.trim() !== '' && isValidEndpoint(modelEndpoint.trim()));

  const isSubmitDisabled =
    !template || !nameValid || !serverKey || !serverNameValid || !modelValid || isSubmitting;

  React.useEffect(() => {
    if (template) {
      setConfigId('');
      setError(null);
      setServerKey('');
      setNewServerName('');
      setSelectedModelKey('__none__');
      setModelName('');
      setModelEndpoint('');
    }
  }, [template]);

  const serverOptions = React.useMemo(() => {
    const options: React.ReactNode[] = servers.map((server) => (
      <SelectOption key={server.name} value={server.name}>
        {server.name} ({server.configs.length}{' '}
        {server.configs.length === 1 ? 'guardrail' : 'guardrails'})
      </SelectOption>
    ));
    options.push(
      <SelectOption key={NEW_SERVER_KEY} value={NEW_SERVER_KEY}>
        New server…
      </SelectOption>,
    );
    return options;
  }, [servers]);

  const onServerSelect = React.useCallback(
    (_event: React.MouseEvent | undefined, value: string | number | undefined) => {
      if (typeof value === 'string') {
        setServerKey(value);
        if (value !== NEW_SERVER_KEY) {
          // Pre-suggest the next configuration id.
          setConfigId(getTemplateDisplayName(template?.name ?? 'my-guardrail'));
        } else {
          setConfigId(getTemplateDisplayName(template?.name ?? 'my-guardrail'));
          setNewServerName(`${namespace}-guardrails`);
        }
      }
      setIsServerOpen(false);
    },
    [template, namespace],
  );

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
    if (!template || !nameValid || !serverKey || !serverNameValid || !modelValid) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await addGuardrailServerConfig('', namespace, serverName, {
        configId,
        templateName: template.name,
        templateNamespace: template.namespace,
        ...(modelWiringStarted
          ? { model: { name: modelName.trim(), endpoint: modelEndpoint.trim() } }
          : {}),
      });
      notification.success(
        'Guardrail added',
        `Guardrail ${configId} was added to server ${serverName} in namespace ${namespace}. It may take a moment for the server to pick it up.`,
      );
      onDeployed(namespace);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    template,
    configId,
    nameValid,
    serverKey,
    serverName,
    serverNameValid,
    modelValid,
    modelWiringStarted,
    modelName,
    modelEndpoint,
    namespace,
    notification,
    onDeployed,
  ]);

  if (!template) {
    return null;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      variant="small"
      aria-label="Deploy guardrail"
      data-testid="deploy-guardrail-modal"
    >
      <ModalHeader
        title="Deploy guardrail"
        description={`Add the ${getTemplateDisplayName(template.name)} template to a guardrails server.`}
      />
      <ModalBody>
        <Form>
          <FormGroup label="Server" isRequired fieldId="guardrail-deployment-server">
            <Select
              isOpen={isServerOpen}
              onOpenChange={(open) => setIsServerOpen(open)}
              onSelect={onServerSelect}
              popperProps={{ appendTo: 'inline' }}
              toggle={(toggleRef) => (
                <MenuToggle
                  ref={toggleRef}
                  onClick={() => setIsServerOpen(!isServerOpen)}
                  isExpanded={isServerOpen}
                  isFullWidth
                  data-testid="guardrail-deployment-server-select"
                >
                  {serverKey === NEW_SERVER_KEY ? 'New server…' : serverKey || 'Select a server'}
                </MenuToggle>
              )}
              selected={serverKey}
            >
              <SelectList>{serverOptions}</SelectList>
            </Select>
            <FormHelperText>
              <HelperText>
                <HelperTextItem>
                  A server hosts multiple guardrails; each one is selected by its configuration id.
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          {serverKey === NEW_SERVER_KEY && (
            <FormGroup label="Server name" isRequired fieldId="guardrail-deployment-server-name">
              <TextInput
                isRequired
                id="guardrail-deployment-server-name"
                name="guardrail-deployment-server-name"
                value={newServerName}
                validated={newServerName === '' || serverNameValid ? 'default' : 'error'}
                onChange={(_event, value) => setNewServerName(value)}
                placeholder="For example, my-project-guardrails"
                data-testid="guardrail-deployment-server-name-input"
              />
            </FormGroup>
          )}
          <FormGroup label="Configuration id" isRequired fieldId="guardrail-deployment-name">
            <TextInput
              isRequired
              id="guardrail-deployment-name"
              name="guardrail-deployment-name"
              value={configId}
              validated={configId === '' || nameValid ? 'default' : 'error'}
              onChange={(_event, value) => setConfigId(value)}
              placeholder="For example, my-pii-guardrail"
              data-testid="guardrail-deployment-name-input"
            />
            {configId !== '' && !nameValid && (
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
          <FormGroup label="Model" fieldId="guardrail-deployment-model">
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
                  data-testid="guardrail-deployment-model-select"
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
                fieldId="guardrail-deployment-model-name"
              >
                <TextInput
                  id="guardrail-deployment-model-name"
                  name="guardrail-deployment-model-name"
                  value={modelName}
                  onChange={(_event, value) => setModelName(value)}
                  placeholder="For example, Qwen/Qwen3-VL-30B-A3B-Instruct"
                  data-testid="guardrail-deployment-model-name-input"
                />
              </FormGroup>
              <FormGroup
                label="Model endpoint"
                isRequired={modelWiringStarted}
                fieldId="guardrail-deployment-model-endpoint"
              >
                <TextInput
                  id="guardrail-deployment-model-endpoint"
                  name="guardrail-deployment-model-endpoint"
                  value={modelEndpoint}
                  validated={
                    modelEndpoint === '' || isValidEndpoint(modelEndpoint.trim())
                      ? 'default'
                      : 'error'
                  }
                  onChange={(_event, value) => setModelEndpoint(value)}
                  placeholder="For example, https://my-model-predictor.my-project.svc.cluster.local:8080/v1"
                  data-testid="guardrail-deployment-model-endpoint-input"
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
            title="Failed to add guardrail"
            isInline
            className="pf-v6-u-mt-md"
            data-testid="deploy-guardrail-error"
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
          data-testid="guardrail-deployment-submit-button"
        >
          Deploy
        </Button>
        <Button variant="link" onClick={onClose} data-testid="guardrail-deployment-cancel-button">
          Cancel
        </Button>
      </ModalFooter>
    </Modal>
  );
};

export default DeployGuardrailModal;
