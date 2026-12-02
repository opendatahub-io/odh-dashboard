import React from 'react';
import { useParams } from 'react-router';
import { FlexItem } from '@patternfly/react-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import type { McpServer } from '~/app/mcpServerCatalogTypes';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import useMcpServerConverter from '~/odh/hooks/useMcpServerConverter';
import { mcpServerCRToYaml } from '~/odh/utils/mcpServerYaml';
import { getDeployPrerequisites } from '~/odh/utils/mcpDeployPrerequisites';
import { McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import McpDeployModal from '~/odh/components/McpDeployModal';
import McpDeployButton, { DeployButtonState } from '~/odh/components/McpDeployButton';

const McpServerDeployAction: React.FC<{
  server: {
    data: McpServer | null;
  };
}> = ({ server }) => {
  const { serverId = '' } = useParams<{ serverId: string }>();
  const { available, loaded } = useMcpServerDeployAvailable();
  const [conversion, crLoaded, crError] = useMcpServerConverter(serverId);
  const crData = conversion?.mcpServer;
  const [openModal, setOpenModal] = React.useState(false);
  const hasDeployableArtifact = !!server.data?.artifacts?.some((a) => a.uri);

  const prefillData: McpDeployModalData | undefined = React.useMemo(
    () =>
      crData
        ? {
            serverName: getDisplayNameFromK8sResource(crData),
            image: crData.spec.source.containerImage?.ref ?? '',
            yaml: mcpServerCRToYaml(crData),
            catalogVersion: server.data?.version,
          }
        : undefined,
    [crData, server.data?.version],
  );

  const prerequisites = React.useMemo(
    () =>
      getDeployPrerequisites(
        server.data?.runtimeMetadata?.prerequisites,
        conversion?.environmentVariables,
      ),
    [server.data?.runtimeMetadata?.prerequisites, conversion?.environmentVariables],
  );

  const buttonState = React.useMemo<DeployButtonState>(() => {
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
    return { enabled: true, loading: false };
  }, [available, loaded]);

  if (!hasDeployableArtifact) {
    return null;
  }

  return (
    <FlexItem>
      <McpDeployButton
        state={buttonState}
        onDeploy={() => setOpenModal(true)}
        id="mcp-deploy-button"
        ariaLabel="Deploy MCP server"
        testId="mcp-deploy-button"
      >
        Deploy MCP server
      </McpDeployButton>
      {openModal && (
        <McpDeployModal
          data={prefillData}
          prerequisites={prerequisites}
          isLoading={!crLoaded && !crError}
          loadError={crError}
          onClose={() => setOpenModal(false)}
        />
      )}
    </FlexItem>
  );
};

export default McpServerDeployAction;
