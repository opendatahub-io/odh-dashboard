import React from 'react';
import {
  Alert,
  Bullseye,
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
import { useThemeContext } from '@odh-dashboard/internal/app/ThemeContext';
import { isValidK8sName, translateDisplayNameForK8s } from '@odh-dashboard/k8s-core';
import NamespaceSelectorFieldWrapper from '~/odh/components/NamespaceSelectorFieldWrapper';
import McpDeployModalProgress from '~/odh/components/mcpDeployProgress/McpDeployModalProgress';
import { MCP_DEPLOY_COMPLETE_DESCRIPTIONS } from '~/odh/components/mcpDeployProgress/const';
import K8sNameDescriptionField from '~/concepts/k8s/K8sNameDescriptionField/K8sNameDescriptionField';
import { K8sNameDescriptionFieldData } from '~/concepts/k8s/K8sNameDescriptionField/types';
import { MAX_K8S_NAME_LENGTH } from '~/concepts/k8s/K8sNameDescriptionField/utils';
import { createMcpDeployment, updateMcpDeployment } from '~/odh/api/mcpCatalogDeployment/service';
import { mcpDeploymentsUrl } from '~/app/routes/mcpCatalog/mcpCatalog';
import { McpDeployment, McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import useMcpDeployGateway from '~/odh/components/mcpDeployGateway/useMcpDeployGateway';
import McpGatewayField from '~/odh/components/mcpDeployGateway/McpGatewayField';
import {
  canDeployWithGateway,
  getGatewayAnnouncement,
  getGatewayRef,
} from '~/odh/components/mcpDeployGateway/utils';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import McpDeployPrerequisites from '~/odh/components/mcpDeployPrerequisites/McpDeployPrerequisites';
import useMcpDeployPrerequisitesStatus from '~/odh/components/mcpDeployPrerequisites/useMcpDeployPrerequisitesStatus';
import {
  getConfigMapsToCreate,
  getDefaultConfigMaps,
  getPrerequisiteNames,
} from '~/odh/components/mcpDeployPrerequisites/utils';
import { getYamlEnvVars } from '~/odh/utils/mcpServerYaml';

type McpDeployModalProps = {
  isOpen?: boolean;
  onClose: (saved?: boolean) => void;
  data?: McpDeployModalData;
  prerequisites?: McpPrerequisites;
  isLoading?: boolean;
  loadError?: Error;
  /**
   * Called after the CR is created, before the progress view shows it, for caller-specific follow-up.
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
  const [readinessImage, setReadinessImage] = React.useState(data?.image ?? '');
  const setReadinessImageDebounced = useDebounceCallback(setReadinessImage, 500);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<Error>();
  const [createdDeployment, setCreatedDeployment] = React.useState<McpDeployment>();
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

  const readinessNamespace = !isEdit && selectedNamespace ? selectedNamespace : undefined;
  const readinessImageValue = !isEdit ? readinessImage.trim() || undefined : undefined;
  const gateway = useMcpDeployGateway(
    readinessNamespace,
    readinessImageValue,
    isRegistryPrefill ? 'registry' : 'catalog',
  );
  const refreshGateway = gateway.refresh;
  // An image still being typed has not been checked yet.
  const isGatewayBlocking =
    !isEdit && (readinessImage !== ociImageValue || !canDeployWithGateway(gateway.state));

  // Prerequisites come from the catalog entry, not the image.
  const prerequisiteNames = getPrerequisiteNames(prerequisites);
  const defaultConfigMaps = React.useMemo(
    () => (isEdit ? [] : getDefaultConfigMaps(prerequisites)),
    [isEdit, prerequisites],
  );
  const [prerequisitesData, prerequisitesLoaded, prerequisitesError, refreshPrerequisites] =
    useMcpDeployPrerequisitesStatus(readinessNamespace, prerequisiteNames);
  const prerequisitesStatus = prerequisitesData ?? undefined;
  const canCheckPrerequisites =
    !!readinessNamespace && Object.values(prerequisiteNames).some((names) => names.length > 0);
  const isCheckingPrerequisites =
    canCheckPrerequisites && !prerequisitesLoaded && !prerequisitesError;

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
        const configMapsToCreate = getConfigMapsToCreate(defaultConfigMaps, prerequisitesStatus);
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
          gatewayRef: getGatewayRef(gateway.state),
          configMaps: configMapsToCreate.length > 0 ? configMapsToCreate : undefined,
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
      // The gateway may be why the create failed, so it is checked again at once.
      if (!isEdit && !controller.signal.aborted) {
        refreshGateway();
      }
      // A failed deploy may have created a ConfigMap.
      refreshPrerequisites();
    } finally {
      setIsSubmitting(false);
    }
  }, [
    ociImageValue,
    selectedNamespace,
    effectiveK8sName,
    displayNameValue,
    yamlContent,
    gateway.state,
    refreshGateway,
    defaultConfigMaps,
    prerequisitesStatus,
    data,
    isEdit,
    queryParams,
    onClose,
    onDeployed,
    refreshPrerequisites,
  ]);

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

  const modalTitle = isEdit ? 'Edit MCP server deployment' : 'Deploy MCP server';
  const isCreating = isSubmitting && !isEdit;

  if (createdDeployment || (isSubmitting && !isEdit)) {
    return (
      <Modal
        isOpen={isOpen}
        variant="medium"
        // A create in flight can't be cancelled; closing would only hide its result.
        onClose={createdDeployment ? () => onClose(true) : undefined}
        data-testid="mcp-deploy-modal"
      >
        <McpDeployModalProgress
          created={createdDeployment}
          description={
            isRegistryPrefill
              ? MCP_DEPLOY_COMPLETE_DESCRIPTIONS.REGISTRY_VERSION
              : MCP_DEPLOY_COMPLETE_DESCRIPTIONS.CATALOG_VERSION
          }
          version={isRegistryPrefill ? data.registryVersion : data?.catalogVersion}
          deploymentsUrl={mcpDeploymentsUrl(selectedNamespace)}
          onClose={() => onClose(true)}
        />
      </Modal>
    );
  }

  return (
    <Modal
      isOpen={isOpen}
      variant="medium"
      // The BFF finishes a create it has started, so closing now would only hide the result.
      onClose={isCreating ? undefined : () => onClose()}
      data-testid="mcp-deploy-modal"
    >
      <ModalHeader title={modalTitle} data-testid="mcp-deploy-modal-title" />
      <ModalBody>
        {!isEdit ? (
          // Mounted early: a live region announces only changes made after it mounts.
          <div
            aria-live="polite"
            aria-atomic="true"
            className="pf-v6-u-screen-reader pf-v6-u-text-wrap"
            data-testid="mcp-deploy-gateway-announcement"
          >
            {getGatewayAnnouncement(gateway.state, isRegistryPrefill)}
          </div>
        ) : null}
        {isLoading ? (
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
                isProjectSelected={!!readinessNamespace}
                yamlEnvVars={yamlEnvVars}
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

            {!isEdit ? (
              <McpGatewayField
                state={gateway.state}
                isProjectFixed={isRegistryPrefill}
                onSelect={gateway.select}
              />
            ) : null}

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
        <DashboardModalFooter
          submitLabel={isEdit ? 'Save' : 'Deploy'}
          onSubmit={handleDeploy}
          onCancel={() => onClose()}
          isCancelDisabled={isCreating}
          isSubmitDisabled={isDeployDisabled}
          isSubmitLoading={isSubmitting}
          error={submitError}
          alertTitle="Deployment failed"
        />
      </ModalFooter>
    </Modal>
  );
};

export default McpDeployModal;
