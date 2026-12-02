import React from 'react';
import { APIOptions, FetchState } from 'mod-arch-core';
import { getMcpDeployReadiness } from '~/odh/api/mcpCatalogDeployment/service';
import usePolledMcpDeployReadiness from '~/odh/hooks/usePolledMcpDeployReadiness';
import { McpServerDeployReadiness } from '~/odh/types/mcpDeploymentTypes';

/**
 * Fetches the deploy prerequisites for deploying an image to a namespace, including the
 * usable MCP gateways when the image requires one. The BFF decides by image only, because
 * catalog and registry names can be reused for other images (RHAI-23039 replaces this with
 * catalog metadata).
 */
const useMcpImageDeployReadiness = (
  namespace: string | undefined,
  image: string | undefined,
): FetchState<McpServerDeployReadiness | null> => {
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
