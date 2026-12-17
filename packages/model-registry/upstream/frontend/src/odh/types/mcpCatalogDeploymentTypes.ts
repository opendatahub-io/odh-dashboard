import type { McpEnvVarMetadata } from '~/app/mcpServerCatalogTypes';
import type { MCPServerCR } from '~/odh/types/mcpDeploymentTypes';

export type McpServerConversionResult = {
  mcpServer: MCPServerCR;
  /** Left out when the BFF's answer has no valid list. */
  environmentVariables?: McpEnvVarMetadata[];
};
