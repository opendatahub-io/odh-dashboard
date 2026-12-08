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
import {
  useCanCreateGuardrailServers,
  useCanUpdateGuardrailServer,
} from '~/app/hooks/useGuardrailsAccess';
import { applyGuardrailServer } from '~/app/api/guardrails';
import {
  GuardrailConfiguration,
  GuardrailModelWiring,
  GuardrailServer,
  GuardrailServerDetail,
} from '~/app/types';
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
  // Loading/error state of the servers list: the create-mode
  // name-collision check is only meaningful once the list has loaded —
  // required so no caller can silently omit the guard.
  serversLoaded: boolean;
  serversError?: Error;
  // The already-loaded detail of the fixed target, when the modal opens
  // bound to one server from its detail page. A user may hold named get
  // and update permission without the namespace-wide list the list-based
  // lookup requires — the editor must not depend on the list for a
  // target it already has.
  fixedServer?: GuardrailServerDetail;
  onClose: () => void;
  onAttached: (serverName: string) => void;
};

const AttachConfigurationModal: React.FC<AttachConfigurationModalProps> = ({
  target,
  namespace,
  configurations,
  servers,
  serversLoaded,
  serversError,
  fixedServer,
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
  // Surface a submit failure where the user can see it: the alert sits at
  // the top of the body and scrolls into view when it appears.
  const errorRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);
  // Set when a new server has been created by a partial attach: further
  // submits attach to the existing server instead of trying to create it
  // again.

  // Fixed target server when invoked from a server row; the user chooses
  // the target when invoked from a configuration drawer.
  const fixedServerName = target?.serverName ?? '';
  // Opened from a configuration's "Attach to server" action: the tearsheet
  // is scoped to adding that one configuration — hosted configurations on
  // the target cannot be removed or changed here.
  const isAttachFlow = !!target?.configurationName && !fixedServerName;

  React.useEffect(() => {
    if (target) {
      setServerKey(NEW_SERVER_KEY);
      setNewServerName('');
      // Initialize from the attach-flow target independently of the
      // configurations list's availability: the target came from a row
      // the user acted on, so it exists — selecting it before the list
      // loads keeps the submit enabled and the request correct.
      const preselected = target.configurationName ? [target.configurationName] : [];
      setSelectedConfigNames(preselected);
      setDefaultConfigName(preselected[0] ?? '');
      setIntegrationMode('gateway');
      setModel(null);
      setError(null);
    }
    // Reset whenever the modal opens; servers/configurations are refreshed
    // between openings and must be re-read at open time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const baseIsNewServer = isAttachFlow ? serverKey === NEW_SERVER_KEY : !fixedServerName;
  const isNewServer = baseIsNewServer;
  const serverName = fixedServerName || (baseIsNewServer ? newServerName.trim() : serverKey);
  // In create mode, warn when the typed name matches an existing
  // server — the atomic apply is an upsert, so submitting would
  // silently replace that server's configuration list.
  // The collision check is only meaningful against a fully loaded list.
  // While loading (or after a load failure) the name cannot be verified,
  // and the apply is an upsert that would silently replace an existing
  // server's configuration list — so creation is blocked until the list
  // is available.
  const serversUnavailable = isNewServer && (serversLoaded === false || !!serversError);
  const nameCollides =
    isNewServer &&
    !serversUnavailable &&
    newServerName.trim() !== '' &&
    servers.some((s) => s.name === newServerName.trim());
  // Resolve the target only in existing-server mode: a new server whose
  // typed name collides with an existing one must not inherit that
  // server's state (hosted preselection, model wiring) — the collision
  // is surfaced separately and submission is blocked.
  const targetServer = !isNewServer
    ? fixedServer && fixedServer.name === serverName
      ? fixedServer
      : servers.find((s) => s.name === serverName)
    : undefined;
  // Submission is gated by the write permission matching the operation:
  // creating a server needs the create review; editing an existing one
  // needs the name-aware update review for the selected target. The
  // backend enforces the same verbs on the apply endpoint.
  const { isAllowed: canCreateServer, loaded: createServerAccessLoaded } =
    useCanCreateGuardrailServers(isNewServer ? namespace : '', !!target);
  const { isAllowed: canUpdateServer, loaded: updateServerAccessLoaded } =
    useCanUpdateGuardrailServer(
      isNewServer ? '' : namespace,
      isNewServer ? null : serverName || null,
      !!target,
    );
  // Pending reviews deny submission (fail closed): a prefilled editor
  // must not enable Save while the write permission is still unknown.
  // The denial message is shown only once the review settles as denied —
  // a pending review is not a denial.
  const serverWriteDenied = isNewServer
    ? !createServerAccessLoaded || !canCreateServer
    : !updateServerAccessLoaded || !canUpdateServer;
  const serverWriteDeniedSettled = isNewServer
    ? createServerAccessLoaded && !canCreateServer
    : updateServerAccessLoaded && !canUpdateServer;
  // The hosted configurations that can be pre-checked, by ConfigMap
  // name (the configurations list is keyed by ConfigMap name — older
  // deployment-era servers use config ids that differ from their
  // ConfigMap names). References to deleted ConfigMaps have no option to
  // check; the server detail page surfaces those as missing instead.
  const hostedConfigNames = React.useMemo(() => {
    const available = new Set(configurations.map((configuration) => configuration.name));
    return new Set(
      targetServer
        ? targetServer.configs
            .flatMap((config) => config.configMaps)
            .filter((name) => available.has(name))
        : [],
    );
  }, [targetServer, configurations]);

  const currentDefaultConfigMap = React.useMemo(() => {
    if (!targetServer) {
      return undefined;
    }
    const defaultEntry = targetServer.configs.find((config) => config.default);
    return defaultEntry?.configMaps.find((name) => hostedConfigNames.has(name));
  }, [targetServer, hostedConfigNames]);

  // When an existing server is selected, reflect its current state: the
  // configurations it already hosts are pre-checked, the default
  // designation starts at the server's current default, and unchecking a
  // hosted configuration removes it on save. The selection is rebuilt
  // from that server's hosted set plus the configuration the modal was
  // opened for — selections pre-checked for a previously chosen
  // destination must not carry across the switch, or saving would attach
  // configurations the user never picked for this server. The hosted set
  // depends on the configurations list, which can resolve after the
  // server list — depend on its size so the pre-check re-runs when it
  // populates.
  const targetServerName = targetServer?.name ?? null;
  React.useEffect(() => {
    if (target && targetServerName) {
      setDefaultConfigName(currentDefaultConfigMap ?? '');
      const origin = target.configurationName;
      setSelectedConfigNames(
        Array.from(new Set([...(origin ? [origin] : []), ...hostedConfigNames])),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, targetServerName, hostedConfigNames.size]);

  // The effective integration mode: chosen when creating a server, read
  // from the target server when attaching to an existing one. A server
  // created by a partial attach keeps the mode it was created with.
  const effectiveMode = isNewServer
    ? integrationMode
    : (targetServer?.integrationMode ?? 'gateway');

  const serverNameValid = DNS1123_PATTERN.test(newServerName.trim());
  // Direct servers forward messages to a model. A configuration without
  // its own model is fine as long as either its rails never call the main
  // LLM (checks-only: classifiers, detection, masking — the same analysis
  // the BFF applies) or the server resolves one: the server-wide model
  // chosen here (new servers) or MAIN_MODEL_BASE_URL already set on the
  // CR (existing servers).
  const serverModelValid = isNewServer
    ? model !== null && model.name.trim() !== '' && isValidModelEndpoint(model.endpoint.trim())
    : !!targetServer?.modelEnvWired;

  // A partially entered or invalid server-wide model must not be silently
  // dropped from the request: the user clearly intends one, so the
  // submission is blocked until it is completed or cleared.
  const modelEntryInvalid =
    isNewServer && integrationMode === 'direct' && model !== null && !serverModelValid;

  // Model requirements only apply to configurations being newly attached.
  // In the attach flow that is exactly the origin configuration — the
  // hosted ones already ride the server's model situation. The same
  // applies in the full editor: an already-hosted configuration keeps
  // riding the server's existing model wiring whether or not this edit
  // changes it, so it cannot be made valid here and must not block
  // submission.
  const newlyAttachedNames = (
    isAttachFlow
      ? target.configurationName
        ? [target.configurationName]
        : []
      : selectedConfigNames
  ).filter((name) => !hostedConfigNames.has(name));
  const modellessNames =
    effectiveMode === 'direct' && !serverModelValid
      ? newlyAttachedNames.filter((name) => {
          const configuration = configurations.find((c) => c.name === name);
          return (
            (configuration?.summary.modelCount ?? 0) === 0 &&
            !configurationIsChecksOnly(configuration?.summary)
          );
        })
      : [];

  // Deselecting every configuration would take the last one with it and
  // delete the server — deletion is an explicit action, not a side
  // effect of saving.
  const wouldDeleteServer =
    !isNewServer && hostedConfigNames.size > 0 && selectedConfigNames.length === 0;

  const isSubmitDisabled =
    selectedConfigNames.length === 0 ||
    modellessNames.length > 0 ||
    modelEntryInvalid ||
    wouldDeleteServer ||
    nameCollides ||
    serversUnavailable ||
    serverWriteDenied ||
    (isNewServer && (newServerName.trim() === '' || !serverNameValid)) ||
    (!isNewServer && !targetServer) ||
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
    try {
      // One atomic operation: the complete desired state of the
      // server — its hosted configurations (with the default), the
      // integration mode and model for new servers — in a single
      // request. No per-config updates, no operator race.
      await applyGuardrailServer('', namespace, serverName, {
        ...(isNewServer
          ? {
              integrationMode,
              ...(integrationMode === 'direct' && model && serverModelValid
                ? { model: { name: model.name.trim(), endpoint: model.endpoint.trim() } }
                : {}),
            }
          : {}),
        ...(isAttachFlow
          ? {
              // Add-only: the server merges this into its current hosted
              // set, so configurations added after this modal loaded are
              // never dropped by a stale snapshot.
              attachOnly: true,
              configurations: [{ configurationName: target.configurationName ?? '' }],
            }
          : {
              configurations: selectedConfigNames.map((name) => ({
                configurationName: name,
                ...(name === defaultConfigName ? { default: true } : {}),
              })),
            }),
      });
      notification.success(
        isAttachFlow
          ? 'Configuration attached'
          : isNewServer
            ? 'Server created'
            : 'Configurations updated',
        isAttachFlow
          ? `${target.configurationName} is now hosted on server ${serverName}.`
          : isNewServer
            ? `Server ${serverName} was created hosting ${selectedConfigNames.length} configuration${
                selectedConfigNames.length === 1 ? '' : 's'
              }.`
            : `Server ${serverName} now hosts ${selectedConfigNames.length} configuration${
                selectedConfigNames.length === 1 ? '' : 's'
              }.`,
      );
      onAttached(serverName);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setIsSubmitting(false);
    }
  }, [
    isSubmitDisabled,
    namespace,
    serverName,
    selectedConfigNames,
    defaultConfigName,
    isAttachFlow,
    target?.configurationName,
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
        title={
          isAttachFlow
            ? 'Attach configuration to server'
            : isNewServer
              ? 'Create server'
              : 'Edit configurations'
        }
        description={
          isAttachFlow
            ? `Attach ${target.configurationName} to an existing server or a new one. Configurations already hosted on the target are unchanged.`
            : isNewServer
              ? 'Create a guardrails server hosting one or more configurations.'
              : `Manage the configurations hosted on server ${serverName}: check to host, uncheck to remove, and set the default.`
        }
      />
      <TearsheetBody>
        {serverWriteDeniedSettled && (
          <Alert
            variant="warning"
            title="Access denied"
            isInline
            className="pf-v6-u-mb-md"
            data-testid="attach-configuration-permission-denied"
          >
            {isNewServer
              ? `You do not have permission to create guardrails servers in namespace ${namespace}.`
              : `You do not have permission to update the guardrails server ${serverName} in namespace ${namespace}.`}
          </Alert>
        )}
        {error && (
          <div ref={errorRef}>
            <Alert
              variant="danger"
              title={
                isAttachFlow
                  ? 'Failed to attach configuration'
                  : isNewServer
                    ? 'Failed to create server'
                    : 'Failed to update configurations'
              }
              isInline
              className="pf-v6-u-mb-md"
              data-testid="attach-configuration-error"
            >
              {error.message}
            </Alert>
          </div>
        )}
        <Form>
          {isAttachFlow && (
            <FormGroup label="Server" isRequired fieldId="attach-configuration-server">
              <Select
                isOpen={isServerOpen}
                onOpenChange={(open) => setIsServerOpen(open)}
                onSelect={(_event, value) => {
                  if (typeof value === 'string') {
                    setServerKey(value);
                    setIsServerOpen(false);
                    // The model picker (new servers only) is uncontrolled
                    // and remounts showing None on every switch — clear
                    // the state with it, so a stale selection is never
                    // silently submitted.
                    setModel(null);
                    if (value === NEW_SERVER_KEY) {
                      // Switching back to a new server: configurations
                      // pre-checked for a previously chosen server must
                      // not carry into the new server's list. Reset to
                      // the configuration the modal was opened for.
                      const origin =
                        target.configurationName &&
                        configurations.some((c) => c.name === target.configurationName)
                          ? [target.configurationName]
                          : [];
                      setSelectedConfigNames(origin);
                      setDefaultConfigName(origin[0] ?? '');
                    }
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
                      isDisabled={server.aiGatewayMode}
                      data-testid={`attach-configuration-server-option-${server.name}`}
                      description={
                        server.aiGatewayMode
                          ? 'AI Gateway managed — configurations cannot be added; delete and recreate the server to change them'
                          : `${server.configs.length} configuration${
                              server.configs.length === 1 ? '' : 's'
                            }`
                      }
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
              {nameCollides && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error">
                      A server named {newServerName.trim()} already exists in this project. Saving
                      would replace its hosted configurations.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
              {serversUnavailable && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem
                      variant="error"
                      data-testid="attach-configuration-servers-unavailable"
                    >
                      The servers list is unavailable, so the name cannot be checked. Try again once
                      it loads.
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
                onChange={() => {
                  setIntegrationMode('gateway');
                  // The model picker unmounts in gateway mode and remounts
                  // showing None; reset the state so the submitted model
                  // always matches what the (re)mounted picker displays.
                  setModel(null);
                }}
                label="AI Gateway"
                description="An AI Gateway calls this server to screen messages; configurations run checks only and need no model."
                data-testid="attach-configuration-integration-gateway"
              />
              <Radio
                id="attach-configuration-integration-direct"
                name="attach-configuration-integration"
                isChecked={integrationMode === 'direct'}
                onChange={() => {
                  setIntegrationMode('direct');
                  setModel(null);
                }}
                label="Direct"
                description="Clients call this server directly and messages are forwarded to a model; configurations need their own model or the server-wide model below."
                data-testid="attach-configuration-integration-direct"
              />
            </FormGroup>
          )}
          {isNewServer && integrationMode === 'direct' && (
            <>
              <GuardrailModelPicker
                namespace={namespace}
                noneLabel="None — configurations must carry their own model"
                helperText="Server-wide model: configurations without their own model resolve through it (MAIN_MODEL_BASE_URL on the server)."
                testIdPrefix="attach-configuration-model"
                onChange={setModel}
              />
              {modelEntryInvalid && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem
                      variant="error"
                      data-testid="attach-configuration-model-invalid"
                    >
                      The server-wide model is incomplete — finish entering it or clear it to save
                      without one.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
            </>
          )}
          {isAttachFlow ? (
            <FormGroup
              label="Configuration"
              isRequired
              fieldId="attach-configuration-configurations"
            >
              <TextInput
                readOnlyVariant="default"
                value={target.configurationName ?? ''}
                aria-label="Configuration to attach"
                data-testid="attach-configuration-fixed-config"
              />
              <FormHelperText>
                <HelperText>
                  <HelperTextItem>
                    {isNewServer
                      ? `The new server hosts ${target.configurationName} as its only configuration.`
                      : hostedConfigNames.size > 0
                        ? `Server ${serverName} keeps hosting ${Array.from(hostedConfigNames).join(', ')} — this attach adds ${target.configurationName} without changing them.`
                        : `Server ${serverName} hosts no configurations yet; ${target.configurationName} joins it as the only addition.`}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>
          ) : (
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
                  {configurations.map((configuration) => {
                    const hosted = hostedConfigNames.has(configuration.name);
                    return (
                      <SelectOption
                        key={configuration.name}
                        value={configuration.name}
                        hasCheckbox
                        isSelected={selectedConfigNames.includes(configuration.name)}
                        data-testid={`attach-configuration-option-${configuration.name}`}
                        description={`${configuration.summary.modelCount > 0 ? `Model: ${configuration.summary.models[0] ?? 'configured'}` : 'No model'}${
                          hosted
                            ? ` · hosted on ${serverName}`
                            : configuration.attachedServers &&
                                configuration.attachedServers.length > 0
                              ? ` · attached to ${configuration.attachedServers.join(', ')}`
                              : ''
                        }`}
                      >
                        {configuration.name}
                      </SelectOption>
                    );
                  })}
                </SelectList>
              </Select>
              {configurations.length === 0 ? (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem>
                      Create a configuration on the Configurations tab first — from a catalog
                      template or your own YAML.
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
              {wouldDeleteServer && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error">
                      Deselecting every configuration would delete server {serverName}. Use Delete
                      server on the Servers tab instead.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
              {modellessNames.length > 0 && (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error">
                      {modellessNames.join(', ')} {modellessNames.length === 1 ? 'has' : 'have'} no
                      model associated — direct integration forwards messages to a model. Wire a
                      model in the configuration, associate a server-wide model, or choose AI
                      Gateway integration.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              )}
            </FormGroup>
          )}
          {!isAttachFlow && selectedConfigNames.length > 1 && (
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
      </TearsheetBody>
      <TearsheetFooter>
        <Button
          variant="primary"
          onClick={onSubmit}
          isDisabled={isSubmitDisabled}
          isLoading={isSubmitting}
          data-testid="attach-configuration-submit-button"
        >
          {isNewServer ? 'Create' : 'Save changes'}
        </Button>
        <Button variant="link" onClick={onClose} data-testid="attach-configuration-cancel-button">
          Cancel
        </Button>
      </TearsheetFooter>
    </Tearsheet>
  );
};

export default AttachConfigurationModal;
