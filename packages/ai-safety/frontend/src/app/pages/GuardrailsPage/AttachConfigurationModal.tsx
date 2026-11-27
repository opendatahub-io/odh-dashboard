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
  Radio,
  Select,
  SelectOption,
  SelectList,
  TextInput,
} from '@patternfly/react-core';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetFooter,
  TearsheetHeader,
} from '@patternfly/react-component-groups';
import { useNotification } from '~/app/hooks/useNotification';
import { attachConfigurationToServer } from '~/app/api/guardrails';
import { GuardrailConfiguration, GuardrailModelWiring, GuardrailServer } from '~/app/types';
import {
  configurationIsChecksOnly,
  DNS1123_PATTERN,
  isValidModelEndpoint,
} from '~/app/utilities/guardrailsUtils';
import GuardrailModelPicker from './GuardrailModelPicker';

const NEW_SERVER_KEY = '__new__';

// Where the attach flow was invoked from. The modal adapts to the entry
// point: a server row fixes the server, a configuration drawer asks the
// user to pick or create the target server, and the servers tab toolbar
// creates a brand new server.
export type AttachConfigurationTarget = {
  serverName?: string;
  configurationName?: string;
};

type AttachConfigurationModalProps = {
  target: AttachConfigurationTarget | null;
  namespace: string;
  configurations: GuardrailConfiguration[];
  servers: GuardrailServer[];
  onClose: () => void;
  onAttached: (serverName: string) => void;
};

const AttachConfigurationModal: React.FC<AttachConfigurationModalProps> = ({
  target,
  namespace,
  configurations,
  servers,
  onClose,
  onAttached,
}) => {
  const notification = useNotification();
  const [serverKey, setServerKey] = React.useState<string>(NEW_SERVER_KEY);
  const [isServerOpen, setIsServerOpen] = React.useState(false);
  const [newServerName, setNewServerName] = React.useState('');
  const [selectedConfigNames, setSelectedConfigNames] = React.useState<string[]>([]);
  // The default configuration handles requests that do not name one via
  // guardrails.config_id. Only meaningful on a server called directly —
  // gateway checks always name their configuration.
  const [defaultConfigName, setDefaultConfigName] = React.useState('');
  const [isConfigOpen, setIsConfigOpen] = React.useState(false);
  const [isDefaultOpen, setIsDefaultOpen] = React.useState(false);
  // How the new server will be consumed. Gateway servers run checks only;
  // direct servers forward messages to a model, so their configurations
  // must be associated with one — their own, or the server-wide model
  // recorded as MAIN_MODEL_BASE_URL on the CR.
  const [integrationMode, setIntegrationMode] = React.useState<'gateway' | 'direct'>('gateway');
  const [model, setModel] = React.useState<GuardrailModelWiring | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  // Set when a new server has been created by a partial attach: further
  // submits attach to the existing server instead of trying to create it
  // again.
  const [createdServerName, setCreatedServerName] = React.useState<string | null>(null);

  // Fixed target server when invoked from a server row; the user chooses
  // the target when invoked from a configuration drawer.
  const fixedServerName = target?.serverName ?? '';
  const isChooseMode = !!target?.configurationName && !fixedServerName;

  React.useEffect(() => {
    if (target) {
      setServerKey(NEW_SERVER_KEY);
      setNewServerName('');
      const preselected =
        target.configurationName && configurations.some((c) => c.name === target.configurationName)
          ? [target.configurationName]
          : [];
      setSelectedConfigNames(preselected);
      setDefaultConfigName(preselected[0] ?? '');
      setIntegrationMode('gateway');
      setModel(null);
      setCreatedServerName(null);
      setError(null);
    }
    // Reset whenever the modal opens; servers/configurations are refreshed
    // between openings and must be re-read at open time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const baseIsNewServer = isChooseMode ? serverKey === NEW_SERVER_KEY : !fixedServerName;
  const isNewServer = baseIsNewServer && !createdServerName;
  const serverName =
    fixedServerName || createdServerName || (baseIsNewServer ? newServerName.trim() : serverKey);
  const targetServer = servers.find((s) => s.name === serverName);

  // The effective integration mode: chosen when creating a server, read
  // from the target server when attaching to an existing one. A server
  // created by a partial attach keeps the mode it was created with.
  const effectiveMode =
    isNewServer || createdServerName
      ? integrationMode
      : (targetServer?.integrationMode ?? 'gateway');

  const serverNameValid = DNS1123_PATTERN.test(newServerName.trim());
  // A configuration is hosted under its own name as the config ID, so a
  // collision means the server already hosts something with that name.
  const collidingNames = targetServer
    ? selectedConfigNames.filter((name) =>
        targetServer.configs.some((config) => config.configId === name),
      )
    : [];
  // Direct servers forward messages to a model. A configuration without
  // its own model is fine as long as either its rails never call the main
  // LLM (checks-only: classifiers, detection, masking — the same analysis
  // the BFF applies) or the server resolves one: the server-wide model
  // chosen here (new servers) or MAIN_MODEL_BASE_URL already set on the
  // CR (existing servers).
  const serverModelValid = isNewServer
    ? model !== null && model.name.trim() !== '' && isValidModelEndpoint(model.endpoint.trim())
    : createdServerName
      ? // A server created by a partial attach was created by this modal
        // with the model state above — gateway servers need none, and a
        // direct server was only created with a valid model wired.
        integrationMode !== 'direct' || !!(model && model.name.trim() !== '')
      : !!targetServer?.modelEnvWired;
  const modellessNames =
    effectiveMode === 'direct' && !serverModelValid
      ? selectedConfigNames.filter((name) => {
          const configuration = configurations.find((c) => c.name === name);
          return (
            (configuration?.summary.modelCount ?? 0) === 0 &&
            !configurationIsChecksOnly(configuration?.summary)
          );
        })
      : [];

  const isSubmitDisabled =
    selectedConfigNames.length === 0 ||
    collidingNames.length > 0 ||
    modellessNames.length > 0 ||
    (isNewServer && (newServerName.trim() === '' || !serverNameValid)) ||
    (!isNewServer && !targetServer && !createdServerName) ||
    isSubmitting;

  const onConfigSelect = React.useCallback(
    (_event: React.MouseEvent | undefined, value: string | number | undefined) => {
      if (typeof value !== 'string') {
        return;
      }
      const next = selectedConfigNames.includes(value)
        ? selectedConfigNames.filter((name) => name !== value)
        : [...selectedConfigNames, value];
      setSelectedConfigNames(next);
      // Keep the default valid: fall back to the first selection when
      // the designated default is deselected.
      setDefaultConfigName((current) => (next.includes(current) ? current : (next[0] ?? '')));
    },
    [selectedConfigNames],
  );

  const onSubmit = React.useCallback(async () => {
    if (isSubmitDisabled) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    // Attach each configuration under its own name as the config ID.
    // The designated default is attached first: that call creates the
    // server when it does not exist, making it the server default and
    // recording the integration mode.
    const ordered = [
      defaultConfigName,
      ...selectedConfigNames.filter((name) => name !== defaultConfigName),
    ].filter(Boolean);
    const attached: string[] = [];
    let failure: { configurationName: string; err: Error } | null = null;
    for (const [index, configurationName] of ordered.entries()) {
      try {
        await attachConfigurationToServer('', namespace, serverName, {
          configId: configurationName,
          configurationName,
          // The integration mode and server-wide model are only consumed
          // by the creating call.
          ...(index === 0 && isNewServer
            ? {
                integrationMode,
                ...(integrationMode === 'direct' && model && serverModelValid
                  ? { model: { name: model.name.trim(), endpoint: model.endpoint.trim() } }
                  : {}),
              }
            : {}),
        });
        attached.push(configurationName);
      } catch (e) {
        failure = { configurationName, err: e instanceof Error ? e : new Error(String(e)) };
        break;
      }
    }
    setIsSubmitting(false);

    if (attached.length > 0) {
      // A partial attach still counts: the successfully attached ones are
      // removed from the selection so a retry only attempts the rest, and
      // a newly created server is remembered so the retry attaches to it
      // instead of trying to create it again.
      setSelectedConfigNames((previous) => previous.filter((name) => !attached.includes(name)));
      setDefaultConfigName((current) => (attached.includes(current) ? '' : current));
      if (isNewServer) {
        setCreatedServerName(serverName);
      }
    }

    if (failure) {
      setError(
        new Error(
          `Failed to attach ${failure.configurationName}: ${failure.err.message}${
            attached.length > 0 ? ` (attached before the failure: ${attached.join(', ')})` : ''
          }`,
        ),
      );
      return;
    }

    notification.success(
      isNewServer ? 'Server created' : 'Configurations attached',
      isNewServer
        ? `Server ${serverName} was created hosting ${ordered.length} configuration${
            ordered.length === 1 ? '' : 's'
          }.`
        : `${ordered.length} configuration${ordered.length === 1 ? '' : 's'} attached to server ${serverName}.`,
    );
    onAttached(serverName);
  }, [
    isSubmitDisabled,
    namespace,
    serverName,
    selectedConfigNames,
    defaultConfigName,
    isNewServer,
    integrationMode,
    model,
    serverModelValid,
    notification,
    onAttached,
  ]);

  if (!target) {
    return null;
  }

  return (
    <Tearsheet
      isOpen
      onClose={onClose}
      aria-label="Attach configurations to server"
      data-testid="attach-configuration-modal"
    >
      <TearsheetHeader
        title={isNewServer ? 'Create server' : 'Add configurations'}
        description={
          isNewServer
            ? 'Create a guardrails server hosting one or more configurations.'
            : `Attach configurations to server ${serverName}.`
        }
      />
      <TearsheetBody>
        <Form>
          {isChooseMode && (
            <FormGroup label="Server" isRequired fieldId="attach-configuration-server">
              <Select
                isOpen={isServerOpen}
                onOpenChange={(open) => setIsServerOpen(open)}
                onSelect={(_event, value) => {
                  if (typeof value === 'string') {
                    setServerKey(value);
                    setIsServerOpen(false);
                  }
                }}
                maxMenuHeight="300px"
                popperProps={{ appendTo: 'inline' }}
                toggle={(toggleRef) => (
                  <MenuToggle
                    ref={toggleRef}
                    onClick={() => setIsServerOpen(!isServerOpen)}
                    isExpanded={isServerOpen}
                    isFullWidth
                    data-testid="attach-configuration-server-select"
                  >
                    {isNewServer ? 'New server…' : serverKey}
                  </MenuToggle>
                )}
                selected={serverKey}
              >
                <SelectList>
                  {servers.map((server) => (
                    <SelectOption
                      key={server.name}
                      value={server.name}
                      description={`${server.configs.length} configuration${
                        server.configs.length === 1 ? '' : 's'
                      }`}
                    >
                      {server.name}
                    </SelectOption>
                  ))}
                  <SelectOption value={NEW_SERVER_KEY}>New server…</SelectOption>
                </SelectList>
              </Select>
            </FormGroup>
          )}
          {isNewServer && (
            <FormGroup label="Server name" isRequired fieldId="attach-configuration-server-name">
              <TextInput
                isRequired
                id="attach-configuration-server-name"
                name="attach-configuration-server-name"
                value={newServerName}
                validated={newServerName === '' || serverNameValid ? 'default' : 'error'}
                onChange={(_event, value) => setNewServerName(value)}
                placeholder="For example, my-guardrails-server"
                data-testid="attach-configuration-server-name-input"
              />
              {newServerName !== '' && !serverNameValid && (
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
          )}
          {isNewServer && (
            <FormGroup label="Integration" fieldId="attach-configuration-integration">
              <Radio
                id="attach-configuration-integration-gateway"
                name="attach-configuration-integration"
                isChecked={integrationMode === 'gateway'}
                onChange={() => setIntegrationMode('gateway')}
                label="AI Gateway"
                description="An AI Gateway calls this server to screen messages; configurations run checks only and need no model."
                data-testid="attach-configuration-integration-gateway"
              />
              <Radio
                id="attach-configuration-integration-direct"
                name="attach-configuration-integration"
                isChecked={integrationMode === 'direct'}
                onChange={() => setIntegrationMode('direct')}
                label="Direct"
                description="Clients call this server directly and messages are forwarded to a model; configurations need their own model or the server-wide model below."
                data-testid="attach-configuration-integration-direct"
              />
            </FormGroup>
          )}
          {isNewServer && integrationMode === 'direct' && (
            <GuardrailModelPicker
              namespace={namespace}
              noneLabel="None — configurations must carry their own model"
              helperText="Server-wide model: configurations without their own model resolve through it (MAIN_MODEL_BASE_URL on the server)."
              testIdPrefix="attach-configuration-model"
              onChange={setModel}
            />
          )}
          <FormGroup
            label="Configurations"
            isRequired
            fieldId="attach-configuration-configurations"
          >
            <Select
              isOpen={isConfigOpen}
              onOpenChange={(open) => setIsConfigOpen(open)}
              onSelect={onConfigSelect}
              maxMenuHeight="300px"
              popperProps={{ appendTo: 'inline' }}
              toggle={(toggleRef) => (
                <MenuToggle
                  ref={toggleRef}
                  onClick={() => setIsConfigOpen(!isConfigOpen)}
                  isExpanded={isConfigOpen}
                  isFullWidth
                  data-testid="attach-configuration-config-select"
                >
                  {selectedConfigNames.length === 0
                    ? 'Select configurations…'
                    : `${selectedConfigNames.length} selected`}
                </MenuToggle>
              )}
              selected={selectedConfigNames}
            >
              <SelectList>
                {configurations.length === 0 && (
                  <SelectOption isDisabled>No configurations in this namespace</SelectOption>
                )}
                {configurations.map((configuration) => (
                  <SelectOption
                    key={configuration.name}
                    value={configuration.name}
                    hasCheckbox
                    isSelected={selectedConfigNames.includes(configuration.name)}
                    data-testid={`attach-configuration-option-${configuration.name}`}
                    description={`${configuration.summary.modelCount > 0 ? `Model: ${configuration.summary.models[0] ?? 'configured'}` : 'No model'}${
                      configuration.attachedServers && configuration.attachedServers.length > 0
                        ? ` · attached to ${configuration.attachedServers.join(', ')}`
                        : ''
                    }`}
                  >
                    {configuration.name}
                  </SelectOption>
                ))}
              </SelectList>
            </Select>
            {configurations.length === 0 ? (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem>
                    Create a configuration on the Configurations tab first — from a catalog template
                    or your own YAML.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            ) : (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem>
                    Each configuration is hosted under its name and selected at request time via
                    guardrails.config_id.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
            {collidingNames.length > 0 && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    Server {serverName} already hosts {collidingNames.join(', ')}.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
            {modellessNames.length > 0 && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem variant="error">
                    {modellessNames.join(', ')} {modellessNames.length === 1 ? 'has' : 'have'} no
                    model associated — direct integration forwards messages to a model. Wire a model
                    in the configuration, associate a server-wide model, or choose AI Gateway
                    integration.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
          {isNewServer && selectedConfigNames.length > 1 && (
            <FormGroup
              label="Default configuration"
              isRequired
              fieldId="attach-configuration-default"
            >
              <Select
                isOpen={isDefaultOpen}
                onOpenChange={(open) => setIsDefaultOpen(open)}
                onSelect={(_event, value) => {
                  if (typeof value === 'string') {
                    setDefaultConfigName(value);
                    setIsDefaultOpen(false);
                  }
                }}
                popperProps={{ appendTo: 'inline' }}
                toggle={(toggleRef) => (
                  <MenuToggle
                    ref={toggleRef}
                    onClick={() => setIsDefaultOpen(!isDefaultOpen)}
                    isExpanded={isDefaultOpen}
                    isFullWidth
                    data-testid="attach-configuration-default-select"
                  >
                    {defaultConfigName}
                  </MenuToggle>
                )}
                selected={defaultConfigName}
              >
                <SelectList>
                  {selectedConfigNames.map((name) => (
                    <SelectOption
                      key={name}
                      value={name}
                      data-testid={`attach-configuration-default-option-${name}`}
                    >
                      {name}
                    </SelectOption>
                  ))}
                </SelectList>
              </Select>
              <FormHelperText>
                <HelperText>
                  <HelperTextItem>
                    Handles requests that do not name a configuration (guardrails.config_id).
                    Gateway consumers always name their configuration, so this mainly affects direct
                    integration.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>
          )}
        </Form>
        {error && (
          <Alert
            variant="danger"
            title={isNewServer ? 'Failed to create server' : 'Failed to attach configurations'}
            isInline
            className="pf-v6-u-mt-md"
            data-testid="attach-configuration-error"
          >
            {error.message}
          </Alert>
        )}
      </TearsheetBody>
      <TearsheetFooter>
        <Button
          variant="primary"
          onClick={onSubmit}
          isDisabled={isSubmitDisabled}
          isLoading={isSubmitting}
          data-testid="attach-configuration-submit-button"
        >
          {isNewServer ? 'Create' : 'Attach'}
        </Button>
        <Button variant="link" onClick={onClose} data-testid="attach-configuration-cancel-button">
          Cancel
        </Button>
      </TearsheetFooter>
    </Tearsheet>
  );
};

export default AttachConfigurationModal;
