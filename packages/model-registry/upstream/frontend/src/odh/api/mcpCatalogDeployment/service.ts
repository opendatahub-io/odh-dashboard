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
import { McpDeployForbiddenError, rejectForbidden } from '~/odh/utils/mcpDeployErrors';
import {
  MCPServerCR,
  McpDeployment,
  McpDeploymentCreateRequest,
  McpDeploymentProgress,
  McpDeploymentUpdateRequest,
  McpDeployPrerequisitesStatus,
  McpPrerequisiteNames,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';

/** Deploy readiness for an image in a namespace, with the usable MCP gateways. */
export const getMcpDeployReadiness =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, image: string): Promise<McpServerDeployReadiness> =>
    // A 403 is kept apart from other failures: it means the user can't deploy to this
    // project, which retrying won't change.
    rejectForbidden(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deploy_readiness`,
        { ...queryParams, image },
        opts,
      ),
    )
      .then(
        (response) => handleRestFailures(Promise.resolve(response)),
        (error: unknown) =>
          error instanceof McpDeployForbiddenError
            ? Promise.reject(error)
            : handleRestFailures(Promise.reject(error)),
      )
      .then((response) => {
        if (isModArchResponse<McpServerDeployReadiness>(response)) {
          return response.data;
        }
        throw new Error('Invalid response format');
      });

/** Which of the named ServiceAccounts, ConfigMaps and Secrets exist in a namespace. */
export const getMcpDeployPrerequisites =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, names: McpPrerequisiteNames): Promise<McpDeployPrerequisitesStatus> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deploy_prerequisites`,
        {
          ...queryParams,
          ...(names.serviceAccounts.length > 0 && {
            serviceAccount: names.serviceAccounts.join(','),
          }),
          ...(names.configMaps.length > 0 && { configMap: names.configMaps.join(',') }),
          ...(names.secrets.length > 0 && { secret: names.secrets.join(',') }),
        },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpDeployPrerequisitesStatus>(response)) {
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

export const getMcpDeployment =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, deploymentName: string): Promise<McpDeployment> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments/${deploymentName}`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpDeployment>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

/** Startup details of a deployment beyond its conditions: gateway objects and pod events. */
export const getMcpDeploymentProgress =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, deploymentName: string): Promise<McpDeploymentProgress> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments/${deploymentName}/progress`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpDeploymentProgress>(response)) {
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
