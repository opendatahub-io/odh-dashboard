import React from 'react';
import { FlexItem } from '@patternfly/react-core';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import type { McpDeployModalData, McpDeployment } from '~/odh/types/mcpDeploymentTypes';
import McpDeployModal from '~/odh/components/McpDeployModal';
import McpDeployButton, { DeployButtonState } from '~/odh/components/McpDeployButton';
import UserInteractionProviderWrapper from '~/odh/components/UserInteractionProviderWrapper';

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
    if (!loaded) {
      return { enabled: false, loading: true, tooltip: 'Checking deploy availability...' };
    }
    if (!available) {
      return {
        enabled: false,
        loading: false,
        tooltip: 'The MCP lifecycle operator is not available on this cluster.',
      };
    }
    if (!deployData) {
      return { enabled: false, loading: false };
    }
    return { enabled: true, loading: false };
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

const McpRegistryServerDeployActionExtension: React.ComponentType<Record<string, unknown>> = (
  props,
) => {
  if (!isMcpRegistryServerDeployActionProps(props)) {
    return null;
  }
  // The host page that renders this action has no tracking provider of its own.
  return (
    <UserInteractionProviderWrapper>
      <McpRegistryServerDeployAction {...props} />
    </UserInteractionProviderWrapper>
  );
};

export default McpRegistryServerDeployActionExtension;
