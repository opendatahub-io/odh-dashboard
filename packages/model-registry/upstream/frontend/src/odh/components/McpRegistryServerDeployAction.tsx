import React from 'react';
import { FlexItem } from '@patternfly/react-core';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import type { McpDeployModalData, McpDeployment } from '~/odh/types/mcpDeploymentTypes';
import McpDeployModal from '~/odh/components/McpDeployModal';
import McpDeployButton, {
  DeployButtonState,
  getDeployUnavailableState,
} from '~/odh/components/McpDeployButton';
import UserInteractionProviderWrapper from '~/odh/components/UserInteractionProviderWrapper';
import {
  UserInteractionContext,
  useUserInteraction,
  type UserInteractionAPI,
} from '~/concepts/userInteraction';

type McpRegistryServerDeployActionProps = {
  deployData?: McpDeployModalData;
  disabledReason?: string;
  onDeployed?: (deployment: McpDeployment) => void | Promise<void>;
};

const isMcpRegistryServerDeployActionProps = (
  props: Record<string, unknown>,
): props is McpRegistryServerDeployActionProps =>
  !props.deployData || typeof props.deployData === 'object';

/**
 * Deploy action for MCP servers prefilled from an external MCP Registry.
 *
 * Registered as a `core.action` extension so host pages (e.g. the mlflow
 * MCP Registry detail page) can render it through `ExtensibleActions`
 * without importing deploy logic directly.
 *
 * Unlike `McpServerDeployAction` (which derives deploy data from a catalog
 * server via hooks and route params), this component accepts pre-computed
 * `McpDeployModalData` — the caller handles registry-to-modal data
 * conversion and provides an optional post-deploy callback.
 *
 * Servers that require an MCP gateway are checked in the deploy modal, where the user picks
 * the gateway; the BFF enforces it again on create.
 */
const McpRegistryServerDeployAction: React.FC<McpRegistryServerDeployActionProps> = ({
  deployData,
  disabledReason,
  onDeployed,
}) => {
  const { available, loaded } = useMcpServerDeployAvailable();
  const [openModal, setOpenModal] = React.useState(false);

  const buttonState = React.useMemo<DeployButtonState>(() => {
    if (disabledReason) {
      return { enabled: false, loading: false, tooltip: disabledReason };
    }
    return (
      getDeployUnavailableState(loaded, available) ?? { enabled: !!deployData, loading: false }
    );
  }, [disabledReason, loaded, available, deployData]);

  return (
    <FlexItem>
      <McpDeployButton
        state={buttonState}
        onDeploy={() => setOpenModal(true)}
        testId="mcp-registry-deploy-action-button"
      >
        Deploy
      </McpDeployButton>
      {openModal && deployData && (
        <McpDeployModal
          data={deployData}
          onClose={() => setOpenModal(false)}
          onDeployed={onDeployed}
        />
      )}
    </FlexItem>
  );
};

type TrackingApiReporterProps = {
  onApi: (api: UserInteractionAPI) => void;
};

const TrackingApiReporter: React.FC<TrackingApiReporterProps> = ({ onApi }) => {
  const api = useUserInteraction();
  React.useEffect(() => onApi(api), [api, onApi]);
  return null;
};

const McpRegistryServerDeployActionExtension: React.ComponentType<Record<string, unknown>> = (
  props,
) => {
  const outerApi = useUserInteraction();
  const apiRef = React.useRef(outerApi);
  const keepApi = React.useCallback((latest: UserInteractionAPI) => {
    apiRef.current = latest;
  }, []);
  // One object for the life of the action. It calls the API that is current at the time, so a
  // provider that builds a new API on every render re-renders nothing here.
  const api = React.useMemo<UserInteractionAPI>(
    () => ({
      trackFormEvent: (...args) => apiRef.current.trackFormEvent(...args),
      trackLinkEvent: (...args) => apiRef.current.trackLinkEvent(...args),
      trackSimpleEvent: (...args) => apiRef.current.trackSimpleEvent(...args),
      trackPageEvent: () => apiRef.current.trackPageEvent(),
    }),
    [],
  );
  if (!isMcpRegistryServerDeployActionProps(props)) {
    return null;
  }
  // The wrapper remounts its children when its provider resolves, so the modal stays outside it.
  return (
    <>
      <UserInteractionProviderWrapper>
        <TrackingApiReporter onApi={keepApi} />
      </UserInteractionProviderWrapper>
      <UserInteractionContext.Provider value={api}>
        <McpRegistryServerDeployAction {...props} />
      </UserInteractionContext.Provider>
    </>
  );
};

export default McpRegistryServerDeployActionExtension;
