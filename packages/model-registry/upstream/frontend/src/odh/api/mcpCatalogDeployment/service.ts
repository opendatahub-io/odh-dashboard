import {
  APIOptions,
  assembleModArchBody,
  handleRestFailures,
  isModArchResponse,
  restCREATE,
  restGET,
  restPATCH,
} from 'mod-arch-core';
import { URL_PREFIX, BFF_API_VERSION } from '~/app/utilities/const';
import {
  handleRestFailuresKeepingForbidden,
  isMcpDeployForbidden,
} from '~/odh/utils/mcpDeployErrors';
import {
  MCPServerCR,
  McpDeployReadinessAnswer,
  McpDeployment,
  McpDeploymentCreateRequest,
  McpDeploymentUpdateRequest,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';

/** Deploy readiness for an image in a namespace. A 403 from the BFF is an answer too. */
export const getMcpDeployReadiness =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, image: string): Promise<McpDeployReadinessAnswer> =>
    handleRestFailuresKeepingForbidden(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deploy_readiness`,
        { ...queryParams, image },
        opts,
      ),
    ).then((response) => {
      if (isMcpDeployForbidden(response)) {
        return response;
      }
      if (isModArchResponse<McpServerDeployReadiness>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getMcpServerConverter =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, serverId: string): Promise<MCPServerCR> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_catalog/mcp_servers/${serverId}/mcpserver`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<MCPServerCR>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const createMcpDeployment =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, data: McpDeploymentCreateRequest): Promise<McpDeployment> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments`,
        assembleModArchBody(data),
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpDeployment>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const updateMcpDeployment =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (
    opts: APIOptions,
    deploymentName: string,
    data: McpDeploymentUpdateRequest,
  ): Promise<McpDeployment> =>
    handleRestFailures(
      restPATCH(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments/${deploymentName}`,
        assembleModArchBody(data),
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpDeployment>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });
