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
  MCPServerCR,
  McpDeployment,
  McpDeploymentCreateRequest,
  McpDeploymentProgress,
  McpDeploymentUpdateRequest,
  McpDeployPrerequisitesStatus,
  McpPrerequisiteNames,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import type { McpServerConversionResult } from '~/odh/types/mcpCatalogDeploymentTypes';
import type { McpEnvVarMetadata } from '~/app/mcpServerCatalogTypes';

export const getMcpServerDeployReadiness =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, serverId: string): Promise<McpServerDeployReadiness> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_catalog/mcp_servers/${serverId}/deploy_readiness`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpServerDeployReadiness>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

/** Deploy readiness for an image, for deploy entry points without a catalog server ID. */
export const getMcpDeployReadiness =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, image: string): Promise<McpServerDeployReadiness> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deploy_readiness`,
        { ...queryParams, image },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<McpServerDeployReadiness>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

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

const isEnvVarList = (value: unknown): value is McpEnvVarMetadata[] =>
  Array.isArray(value) &&
  value.every(
    (item: unknown) =>
      typeof item === 'object' &&
      item !== null &&
      'name' in item &&
      typeof item.name === 'string' &&
      'description' in item &&
      typeof item.description === 'string',
  );

export const getMcpServerConverter =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, serverId: string): Promise<McpServerConversionResult> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_catalog/mcp_servers/${serverId}/mcpserver`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<MCPServerCR>(response)) {
        const environmentVariables = response.metadata?.environmentVariables;
        return {
          mcpServer: response.data,
          environmentVariables: isEnvVarList(environmentVariables)
            ? environmentVariables
            : undefined,
        };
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

export class McpDeploymentReadError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const getErrorCode = (body: unknown): string | undefined =>
  typeof body === 'object' &&
  body !== null &&
  'error' in body &&
  typeof body.error === 'object' &&
  body.error !== null &&
  'code' in body.error &&
  typeof body.error.code === 'string'
    ? body.error.code
    : undefined;

// handleRestFailures drops the status code, which tells a deleted server from a failed read.
const readMcpDeployment = async <T>(
  hostPath: string,
  path: string,
  queryParams: Record<string, unknown>,
  opts: APIOptions,
): Promise<T> => {
  let code: string | undefined;
  const response = await handleRestFailures(
    restGET(hostPath, path, queryParams, opts).then((body: unknown) => {
      code = getErrorCode(body);
      return body;
    }),
  ).catch((e: unknown) => {
    if (code && e instanceof Error) {
      throw new McpDeploymentReadError(e.message, code);
    }
    throw e;
  });
  if (isModArchResponse<T>(response)) {
    return response.data;
  }
  throw new Error('Invalid response format');
};

export const getMcpDeployment =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, deploymentName: string): Promise<McpDeployment> =>
    readMcpDeployment(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments/${deploymentName}`,
      queryParams,
      opts,
    );

export const getMcpDeploymentProgress =
  (hostPath: string, queryParams: Record<string, unknown> = {}) =>
  (opts: APIOptions, deploymentName: string): Promise<McpDeploymentProgress> =>
    readMcpDeployment(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/mcp_deployments/${deploymentName}/progress`,
      queryParams,
      opts,
    );
