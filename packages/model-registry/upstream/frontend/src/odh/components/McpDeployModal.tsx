import React from 'react';
import { Link } from 'react-router';
import {
  Alert,
  Bullseye,
  Button,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Spinner,
  TextInput,
} from '@patternfly/react-core';
import { CodeEditor, Language } from '@patternfly/react-code-editor';
import { APIOptions } from 'mod-arch-core';
import {
  DashboardModalFooter,
  FieldGroupHelpLabelIcon,
  useDebounceCallback,
} from 'mod-arch-shared';
import { useThemeContext } from '@odh-dashboard/ui-core';
import { isValidK8sName, translateDisplayNameForK8s } from '@odh-dashboard/k8s-core';
import NamespaceSelectorFieldWrapper from '~/odh/components/NamespaceSelectorFieldWrapper';
import K8sNameDescriptionField from '~/concepts/k8s/K8sNameDescriptionField/K8sNameDescriptionField';
import { K8sNameDescriptionFieldData } from '~/concepts/k8s/K8sNameDescriptionField/types';
import { MAX_K8S_NAME_LENGTH } from '~/concepts/k8s/K8sNameDescriptionField/utils';
import { createMcpDeployment, updateMcpDeployment } from '~/odh/api/mcpCatalogDeployment/service';
import { mcpDeploymentsUrl } from '~/app/routes/mcpCatalog/mcpCatalog';
import { useUserInteraction } from '~/concepts/userInteraction';
import { McpDeployment, McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import McpGatewayField from '~/odh/components/McpGatewayField';
import McpDeployPrerequisites from '~/odh/components/McpDeployPrerequisites';
import useMcpDeployPrerequisitesStatus from '~/odh/hooks/useMcpDeployPrerequisitesStatus';
import McpDeployProgress from '~/odh/components/McpDeployProgress';
import useMcpDeploymentProgress from '~/odh/hooks/useMcpDeploymentProgress';
import {
  getMcpDeploySteps,
  isMcpDeploymentRejected,
  isMcpDeploymentRunning,
  McpDeployProgressPhase,
} from '~/odh/utils/mcpDeployProgress';
import {
  getGatewayFieldState,
  getUsableGateways,
  isGatewaySelectionLost,
  isListenerSelectionLost,
  McpGatewayFieldState,
  McpGatewaySelection,
  reconcileGatewaySelection,
  toGatewayRef,
} from '~/odh/utils/mcpGatewaySelection';
import { getDefaultConfigMaps, getPrerequisiteNames } from '~/odh/utils/mcpDeployPrerequisites';
import { getYamlEnvVars } from '~/odh/utils/mcpServerYaml';
import {
  GatewayStateViewedProperties,
  McpDeployTrackingEvent,
} from '~/odh/tracking/mcpDeployTracking';

const PROGRESS_TITLES: Record<McpDeployProgressPhase, string> = {
  [McpDeployProgressPhase.CREATING]: 'Deploying MCP server',
  [McpDeployProgressPhase.STARTING]: 'Deploying MCP server',
  [McpDeployProgressPhase.COMPLETE]: 'Deployment complete',
  [McpDeployProgressPhase.TIMED_OUT]: 'Deployment created',
  [McpDeployProgressPhase.REJECTED]: 'Deployment created',
};

const TRACKED_GATEWAY_STATES: ReadonlySet<McpGatewayFieldState> = new Set([
  McpGatewayFieldState.SINGLE,
  McpGatewayFieldState.MULTIPLE,
  McpGatewayFieldState.UNAVAILABLE,
  McpGatewayFieldState.ERROR,
  McpGatewayFieldState.FORBIDDEN,
]);

type McpDeployModalProps = {
  isOpen?: boolean;
  onClose: (saved?: boolean) => void;
  data?: McpDeployModalData;
  /** The catalog entry's prerequisites, listed above the fields when deploying a server. */
  prerequisites?: McpPrerequisites;
  isLoading?: boolean;
  loadError?: Error;
  /**
   * Called after the CR is created, before `onClose`, for caller-specific follow-up.
   * Should catch and report its own errors — a rejection here doesn't fail the deploy itself.
   */
  onDeployed?: (deployment: McpDeployment) => void | Promise<void>;
};

const McpDeployModal: React.FC<McpDeployModalProps> = ({
  isOpen = true,
  onClose,
  data,
  prerequisites,
  isLoading,
  loadError,
  onDeployed,
}) => {
  const isEdit = !!data?.name;
  // Sole discriminator between the "registry" prefill flow (image editable, project fixed)
  // and the "catalog" flow (image read-only, project selectable) -- see the doc comment on
  // McpDeployModalData.registryServer. Centralized here so the three usages below can't drift
  // from each other or from this convention.
  const isRegistryPrefill = !!data?.registryServer;
  const { theme } = useThemeContext();

  const [displayNameValue, setDisplayNameValue] = React.useState(
    data?.displayName ?? data?.name ?? '',
  );
  const [k8sNameManual, setK8sNameManual] = React.useState('');
  const [k8sTouched, setK8sTouched] = React.useState(false);

  const autoK8sName = React.useMemo(
    () => translateDisplayNameForK8s(displayNameValue),
    [displayNameValue],
  );
  const effectiveK8sName = isEdit ? (data.name ?? '') : k8sTouched ? k8sNameManual : autoK8sName;

  const nameDescData = React.useMemo<K8sNameDescriptionFieldData>(
    () => ({
      name: displayNameValue,
      description: '',
      k8sName: {
        value: effectiveK8sName,
        state: {
          immutable: isEdit,
          invalidCharacters:
            effectiveK8sName.length > 0 ? !isValidK8sName(effectiveK8sName) : false,
          invalidLength: effectiveK8sName.length > MAX_K8S_NAME_LENGTH,
          maxLength: MAX_K8S_NAME_LENGTH,
          touched: k8sTouched,
        },
      },
    }),
    [displayNameValue, effectiveK8sName, k8sTouched, isEdit],
  );

  const onNameDescChange = React.useCallback(
    (key: keyof K8sNameDescriptionFieldData, value: string) => {
      if (key === 'name') {
        setDisplayNameValue(value);
      } else if (key === 'k8sName') {
        setK8sNameManual(value);
        setK8sTouched(true);
      }
    },
    [],
  );

  const [selectedNamespace, setSelectedNamespace] = React.useState(data?.namespace ?? '');
  const queryParams = React.useMemo(() => ({ namespace: selectedNamespace }), [selectedNamespace]);
  const [yamlContent, setYamlContent] = React.useState(data?.yaml ?? '');
  // The YAML is read for its variables once typing stops, so the labels don't flicker mid-edit.
  const [checkedYaml, setCheckedYaml] = React.useState(data?.yaml ?? '');
  const setCheckedYamlDebounced = useDebounceCallback(setCheckedYaml, 300);
  const [ociImageValue, setOciImageValue] = React.useState(data?.image ?? '');
  // The registry flow lets the user type the image; check its prerequisites once typing stops.
  const [readinessImage, setReadinessImage] = React.useState(data?.image ?? '');
  const setReadinessImageDebounced = useDebounceCallback(setReadinessImage, 500);
  const [gatewaySelection, setGatewaySelection] = React.useState<McpGatewaySelection>();
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isCreating, setIsCreating] = React.useState(false);
  const [createdDeployment, setCreatedDeployment] = React.useState<McpDeployment>();
  const [submitError, setSubmitError] = React.useState<Error>();
  const abortControllerRef = React.useRef<AbortController>();

  // `data` can arrive after this modal has already mounted (e.g. the catalog flow opens the
  // modal immediately on click, before its CR-to-YAML converter resolves). useState's initial
  // value only applies once, so without these the image/YAML fields would stay stuck at their
  // initial (possibly empty) values forever. `!== undefined` (rather than truthiness) so a
  // field that resolves to an empty value still overwrites a stale non-empty one.
  React.useEffect(() => {
    if (data?.image !== undefined) {
      setOciImageValue(data.image);
      setReadinessImage(data.image);
    }
  }, [data?.image]);

  React.useEffect(() => {
    if (data?.yaml !== undefined) {
      setYamlContent(data.yaml);
      setCheckedYaml(data.yaml);
    }
  }, [data?.yaml]);

  React.useEffect(
    () => () => {
      abortControllerRef.current?.abort();
    },
    [],
  );

  const handleNamespaceSelect = React.useCallback((projectName: string) => {
    setSelectedNamespace(projectName);
  }, []);

  // Once the deployment exists the form is gone for good, so the gateway check can stop.
  const readinessNamespace =
    !isEdit && selectedNamespace && !createdDeployment ? selectedNamespace : undefined;
  const readinessImageValue = !isEdit ? readinessImage.trim() || undefined : undefined;
  const [readiness, readinessLoaded, readinessError] = useMcpImageDeployReadiness(
    readinessNamespace,
    readinessImageValue,
  );
  const gatewayState =
    readinessNamespace && readinessImageValue
      ? getGatewayFieldState(readiness, readinessLoaded, readinessError)
      : McpGatewayFieldState.LOADING;
  const effectiveGatewaySelection = React.useMemo(
    () => reconcileGatewaySelection(gatewaySelection, getUsableGateways(readiness)),
    [gatewaySelection, readiness],
  );
  const acceptGatewaySelection = React.useCallback(
    () => setGatewaySelection(effectiveGatewaySelection),
    [effectiveGatewaySelection],
  );
  const gatewayRef =
    gatewayState === McpGatewayFieldState.SINGLE || gatewayState === McpGatewayFieldState.MULTIPLE
      ? toGatewayRef(effectiveGatewaySelection)
      : undefined;
  // The prerequisites are the catalog entry's, whatever the server: only whether it needs an
  // MCP gateway depends on the image.
  const prerequisiteNames = React.useMemo(
    () => getPrerequisiteNames(prerequisites),
    [prerequisites],
  );
  const { status: prerequisitesStatus, isChecking: isCheckingPrerequisites } =
    useMcpDeployPrerequisitesStatus(
      !isEdit && selectedNamespace ? selectedNamespace : undefined,
      prerequisiteNames,
    );
  const defaultConfigMaps = React.useMemo(
    () => (isEdit ? [] : getDefaultConfigMaps(prerequisites)),
    [isEdit, prerequisites],
  );
  const isGatewayBlocking =
    !isEdit &&
    (readinessImage !== ociImageValue ||
      (gatewayState === McpGatewayFieldState.LOADING &&
        !!readinessNamespace &&
        !!readinessImageValue) ||
      gatewayState === McpGatewayFieldState.ERROR ||
      gatewayState === McpGatewayFieldState.FORBIDDEN ||
      gatewayState === McpGatewayFieldState.UNAVAILABLE ||
      ((gatewayState === McpGatewayFieldState.SINGLE ||
        gatewayState === McpGatewayFieldState.MULTIPLE) &&
        !gatewayRef));

  const { trackSimpleEvent } = useUserInteraction();
  const trackedGatewayStatesRef = React.useRef(new Set<string>());
  const gatewayCount = getUsableGateways(readiness).length;
  const unavailableReason =
    gatewayState === McpGatewayFieldState.UNAVAILABLE ? readiness?.reason : undefined;
  React.useEffect(() => {
    if (isEdit || !TRACKED_GATEWAY_STATES.has(gatewayState)) {
      return;
    }
    const key = `${gatewayState}:${unavailableReason ?? ''}`;
    if (trackedGatewayStatesRef.current.has(key)) {
      return;
    }
    trackedGatewayStatesRef.current.add(key);
    const properties: GatewayStateViewedProperties = {
      state: gatewayState,
      reason: unavailableReason,
      gatewayCount,
      source: isRegistryPrefill ? 'registry' : 'catalog',
    };
    trackSimpleEvent(McpDeployTrackingEvent.GATEWAY_STATE_VIEWED, properties);
  }, [isEdit, gatewayState, unavailableReason, gatewayCount, isRegistryPrefill, trackSimpleEvent]);

  const handleDeploy = React.useCallback(async () => {
    if (!ociImageValue || !selectedNamespace || !effectiveK8sName) {
      return;
    }
    // A placeholder typed just before the click, which the debounced check has not seen yet.
    if (getYamlEnvVars(yamlContent)?.placeholders.length) {
      setCheckedYaml(yamlContent);
      return;
    }

    setIsSubmitting(true);
    setSubmitError(undefined);

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const opts: APIOptions = { signal: controller.signal };
      if (isEdit && data.name) {
        await updateMcpDeployment('', { ...queryParams, namespace: selectedNamespace })(
          opts,
          data.name,
          {
            displayName: displayNameValue,
            image: ociImageValue,
            yaml: yamlContent,
          },
        );
        onClose(true);
      } else {
        setIsCreating(true);
        const created = await createMcpDeployment('', {
          ...queryParams,
          namespace: selectedNamespace,
        })(opts, {
          name: effectiveK8sName,
          displayName: displayNameValue,
          serverName: data?.serverName,
          registryServer: data?.registryServer,
          registryVersion: data?.registryVersion,
          image: ociImageValue,
          yaml: yamlContent,
          gatewayRef,
          configMaps: defaultConfigMaps.length > 0 ? defaultConfigMaps : undefined,
        });
        // The CR is already created at this point. `onDeployed`'s contract requires
        // implementations to handle their own errors, but don't let a caller that breaks that
        // contract report a deploy failure when the deployment actually succeeded.
        try {
          await onDeployed?.(created);
        } catch {
          // Intentionally swallowed — see comment above.
        }
        setCreatedDeployment(created);
      }
    } catch (e) {
      setSubmitError(
        e instanceof Error ? e : new Error(`Failed to ${isEdit ? 'update' : 'deploy'} MCP server`),
      );
    } finally {
      setIsSubmitting(false);
      setIsCreating(false);
    }
  }, [
    ociImageValue,
    selectedNamespace,
    effectiveK8sName,
    displayNameValue,
    yamlContent,
    gatewayRef,
    defaultConfigMaps,
    data,
    isEdit,
    queryParams,
    onClose,
    onDeployed,
  ]);

  // After the create, follow the server until it runs.
  const progressHasGateway = createdDeployment ? !!createdDeployment.gateway : !!gatewayRef;
  const {
    deployment: progressDeployment,
    details: progressDetails,
    timedOut: progressTimedOut,
    checkedAt: progressCheckedAt,
  } = useMcpDeploymentProgress(createdDeployment, progressHasGateway);
  const progressPhase = createdDeployment
    ? isMcpDeploymentRunning(progressDeployment, progressHasGateway)
      ? McpDeployProgressPhase.COMPLETE
      : isMcpDeploymentRejected(progressDeployment)
        ? McpDeployProgressPhase.REJECTED
        : progressTimedOut
          ? McpDeployProgressPhase.TIMED_OUT
          : McpDeployProgressPhase.STARTING
    : isCreating
      ? McpDeployProgressPhase.CREATING
      : undefined;
  const progressSteps = React.useMemo(
    () =>
      getMcpDeploySteps({
        deployment: progressDeployment,
        hasGateway: progressHasGateway,
        created: createdDeployment,
        details: progressDetails,
        now: progressCheckedAt,
      }),
    [progressDeployment, progressHasGateway, createdDeployment, progressDetails, progressCheckedAt],
  );

  const hasValidName =
    !!displayNameValue &&
    !!effectiveK8sName &&
    isValidK8sName(effectiveK8sName) &&
    effectiveK8sName.length <= MAX_K8S_NAME_LENGTH;

  const yamlEnvVars = React.useMemo(() => getYamlEnvVars(checkedYaml), [checkedYaml]);
  const placeholderEnvVars = yamlEnvVars?.placeholders ?? [];
  const submitVerb = isEdit ? 'save' : 'deploy';

  const isDeployDisabled =
    isLoading ||
    !!loadError ||
    !hasValidName ||
    !ociImageValue ||
    !selectedNamespace ||
    isGatewayBlocking ||
    placeholderEnvVars.length > 0 ||
    isSubmitting;

  const modalTitle = progressPhase
    ? PROGRESS_TITLES[progressPhase]
    : isEdit
      ? 'Edit MCP server deployment'
      : 'Deploy MCP server';

  return (
    <Modal
      isOpen={isOpen}
      variant="medium"
      onClose={() => onClose(!!createdDeployment || undefined)}
      data-testid="mcp-deploy-modal"
    >
      <ModalHeader title={modalTitle} data-testid="mcp-deploy-modal-title" />
      <ModalBody>
        {progressPhase ? (
          <McpDeployProgress
            phase={progressPhase}
            steps={progressSteps}
            description={
              isRegistryPrefill
                ? 'Your MCP server was deployed.'
                : 'Your MCP server was deployed with the default catalog version.'
            }
            version={isRegistryPrefill ? data.registryVersion : data?.catalogVersion}
          />
        ) : isLoading ? (
          <Bullseye>
            <Spinner />
          </Bullseye>
        ) : loadError ? (
          <Alert
            variant="danger"
            isInline
            title="Failed to load MCP server configuration"
            data-testid="mcp-deploy-load-error"
          >
            {loadError.message}
          </Alert>
        ) : (
          <Form>
            {!isEdit ? (
              <McpDeployPrerequisites
                prerequisites={prerequisites}
                status={prerequisitesStatus}
                isCheckingStatus={isCheckingPrerequisites}
                setEnvVars={yamlEnvVars?.set}
                namespace={selectedNamespace}
                image={ociImageValue}
              />
            ) : null}
            <FormGroup
              label="Project"
              isRequired
              fieldId="mcp-deploy-project"
              labelHelp={
                <FieldGroupHelpLabelIcon content="Select the project to deploy this MCP server to." />
              }
            >
              <NamespaceSelectorFieldWrapper
                selectedNamespace={selectedNamespace}
                onSelect={handleNamespaceSelect}
                isDisabled={isEdit || isRegistryPrefill}
                selectorOnly
                isFullWidth
              />
            </FormGroup>

            <K8sNameDescriptionField
              data={nameDescData}
              onDataChange={onNameDescChange}
              dataTestId="mcp-deploy"
              nameLabel="Deployment name"
              hideDescription
            />

            <FormGroup
              label="OCI image"
              isRequired
              fieldId="mcp-deploy-oci-image"
              labelHelp={
                <FieldGroupHelpLabelIcon
                  content={
                    isRegistryPrefill
                      ? "Prefilled from the selected MCP server when available. If it's missing, enter the container image to deploy."
                      : 'This is the container image associated with the MCP server that you selected from the catalog. This cannot be edited.'
                  }
                />
              }
            >
              <TextInput
                id="mcp-deploy-oci-image"
                value={ociImageValue}
                isDisabled={!isRegistryPrefill}
                onChange={(_event, value) => {
                  setOciImageValue(value);
                  setReadinessImageDebounced(value);
                }}
                placeholder="e.g. quay.io/mcp/weather:1.2.0"
                data-testid="mcp-deploy-oci-image-input"
              />
            </FormGroup>

            {!isEdit && (
              <McpGatewayField
                state={gatewayState}
                readiness={readiness}
                selection={effectiveGatewaySelection}
                isSelectionLost={isGatewaySelectionLost(
                  gatewaySelection,
                  getUsableGateways(readiness),
                )}
                isListenerLost={isListenerSelectionLost(
                  gatewaySelection,
                  getUsableGateways(readiness),
                )}
                onDismissLost={acceptGatewaySelection}
                onSelect={setGatewaySelection}
                namespace={selectedNamespace}
                image={readinessImage}
              />
            )}

            <FormGroup
              label="YAML configuration"
              fieldId="mcp-deploy-yaml"
              labelHelp={
                <FieldGroupHelpLabelIcon content="For more information about the prefilled YAML configuration, check the details page of the selected server." />
              }
            >
              <Content component="small" className="pf-v6-u-mb-sm">
                This YAML has been prefilled from the selected server&apos;s metadata in the
                catalog. Edit as needed.
              </Content>
              <CodeEditor
                code={yamlContent}
                onCodeChange={(value) => {
                  setYamlContent(value);
                  setCheckedYamlDebounced(value);
                }}
                language={Language.yaml}
                isDarkTheme={theme === 'dark'}
                height="300px"
                isLanguageLabelVisible
                data-testid="mcp-deploy-yaml-editor"
              />
              {placeholderEnvVars.length > 0 ? (
                <FormHelperText>
                  <Alert
                    variant="warning"
                    isInline
                    title={`Replace the placeholder values to ${submitVerb}`}
                    data-testid="mcp-deploy-yaml-placeholders"
                  >
                    {`These variables still have a placeholder in the YAML: ${placeholderEnvVars.join(', ')}.`}
                  </Alert>
                </FormHelperText>
              ) : null}
            </FormGroup>
          </Form>
        )}
      </ModalBody>
      <ModalFooter>
        {progressPhase === McpDeployProgressPhase.CREATING ? (
          <Button variant="primary" isDisabled data-testid="mcp-deploy-working-button">
            Working...
          </Button>
        ) : progressPhase ? (
          <>
            <Button
              variant="primary"
              component={(props) => <Link {...props} to={mcpDeploymentsUrl(selectedNamespace)} />}
              onClick={() => onClose(true)}
              data-testid="mcp-deploy-view-deployments-button"
            >
              View deployments
            </Button>
            <Button
              variant="link"
              onClick={() => onClose(true)}
              data-testid="mcp-deploy-close-button"
            >
              Close
            </Button>
          </>
        ) : (
          <DashboardModalFooter
            submitLabel={isEdit ? 'Save' : 'Deploy'}
            onSubmit={handleDeploy}
            onCancel={() => onClose()}
            isSubmitDisabled={isDeployDisabled}
            isSubmitLoading={isSubmitting}
            error={submitError}
            alertTitle="Deployment failed"
          />
        )}
      </ModalFooter>
    </Modal>
  );
};

export default McpDeployModal;
