import React from 'react';
import { useParams } from 'react-router';
import { FlexItem } from '@patternfly/react-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import type { McpServer } from '~/app/mcpServerCatalogTypes';
import useMcpServerDeployAvailable from '~/odh/hooks/useMcpServerDeployAvailable';
import useMcpServerConverter from '~/odh/hooks/useMcpServerConverter';
import { mcpServerCRToYaml } from '~/odh/utils/mcpServerYaml';
import { McpDeployModalData } from '~/odh/types/mcpDeploymentTypes';
import McpDeployModal from '~/odh/components/McpDeployModal';
import McpDeployButton, {
  DeployButtonState,
  getDeployUnavailableState,
} from '~/odh/components/McpDeployButton';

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

  // The BFF's variable list, which the prefilled YAML was built from, replaces the catalog's.
  const prerequisites = React.useMemo(
    () => ({
      ...server.data?.runtimeMetadata?.prerequisites,
      environmentVariables: conversion?.environmentVariables,
    }),
    [server.data?.runtimeMetadata?.prerequisites, conversion?.environmentVariables],
  );

  const buttonState = React.useMemo<DeployButtonState>(
    () => getDeployUnavailableState(loaded, available) ?? { enabled: true, loading: false },
    [available, loaded],
  );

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
