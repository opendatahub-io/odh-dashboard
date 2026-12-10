import React from 'react';
import { APIOptions, FetchState } from 'mod-arch-core';
import { getMcpDeployReadiness } from '~/odh/api/mcpCatalogDeployment/service';
import usePolledMcpDeployReadiness from '~/odh/hooks/usePolledMcpDeployReadiness';
import { McpDeployReadinessAnswer } from '~/odh/types/mcpDeploymentTypes';

/** Fetches whether an image can be deployed to a namespace, with the usable MCP gateways. */
const useMcpImageDeployReadiness = (
  namespace: string | undefined,
  image: string | undefined,
): FetchState<McpDeployReadinessAnswer | null> => {
  const fetchReadiness = React.useMemo(
    () =>
      namespace && image
        ? (opts: APIOptions) => getMcpDeployReadiness('', { namespace })(opts, image)
        : undefined,
    [namespace, image],
  );

  return usePolledMcpDeployReadiness(fetchReadiness);
};

export default useMcpImageDeployReadiness;
