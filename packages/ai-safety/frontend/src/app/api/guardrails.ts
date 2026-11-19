import {
  APIOptions,
  handleRestFailures,
  isModArchResponse,
  restCREATE,
  restDELETE,
  restGET,
  restUPDATE,
} from 'mod-arch-core';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import {
  GuardrailConfigAddRequest,
  GuardrailServer,
  GuardrailServerDetail,
  GuardrailTemplate,
  GuardrailTemplateDetail,
  GuardrailTemplateUpsertRequest,
  GuardrailTestRequest,
  GuardrailTestResult,
  ServingModel,
} from '~/app/types';

export const getGuardrailTemplates =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<GuardrailTemplate[]> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates`,
        namespace ? { namespace } : {},
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailTemplate[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getGuardrailTemplate =
  (hostPath: string, name: string, namespace: string) =>
  (opts: APIOptions): Promise<GuardrailTemplateDetail> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates/${name}`,
        namespace ? { namespace } : {},
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailTemplateDetail>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getGuardrailServers =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<GuardrailServer[]> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailServer[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getGuardrailServer =
  (hostPath: string, namespace: string, name: string) =>
  (opts: APIOptions): Promise<GuardrailServerDetail> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${name}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailServerDetail>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const addGuardrailServerConfig = (
  hostPath: string,
  namespace: string,
  serverName: string,
  request: GuardrailConfigAddRequest,
): Promise<GuardrailServer> =>
  handleRestFailures(
    restCREATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/configs`,
      {
        configId: request.configId,
        templateName: request.templateName,
        ...(request.templateNamespace ? { templateNamespace: request.templateNamespace } : {}),
        ...(request.model ? { model: request.model } : {}),
      },
      { namespace },
    ),
  ).then((response) => {
    if (isModArchResponse<GuardrailServer>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const removeGuardrailServerConfig = (
  hostPath: string,
  namespace: string,
  serverName: string,
  configId: string,
): Promise<void> =>
  handleRestFailures(
    restDELETE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/configs/${configId}`,
      {},
      { namespace },
      // 200 carries the updated server, 204 means the last configuration was
      // removed and the server with it; either way the caller refreshes.
      { parseJSON: false },
    ),
  ).then(() => undefined);

export const getServingModels =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<ServingModel[]> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/models`, { namespace }, opts),
    ).then((response) => {
      if (isModArchResponse<ServingModel[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const testGuardrailServerConfig = (
  hostPath: string,
  namespace: string,
  serverName: string,
  configId: string,
  request: GuardrailTestRequest,
): Promise<GuardrailTestResult> =>
  handleRestFailures(
    restCREATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/configs/${configId}/test`,
      request,
      { namespace },
    ),
  ).then((response) => {
    if (isModArchResponse<GuardrailTestResult>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const deleteGuardrailServer = (
  hostPath: string,
  namespace: string,
  name: string,
): Promise<void> =>
  handleRestFailures(
    restDELETE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${name}`,
      {},
      { namespace },
      // The BFF responds with 204 No Content (an empty body); skip JSON parsing.
      { parseJSON: false },
    ),
  ).then(() => undefined);

export const createGuardrailTemplate = (
  hostPath: string,
  request: GuardrailTemplateUpsertRequest,
): Promise<GuardrailTemplate> =>
  handleRestFailures(
    restCREATE(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates`, {
      name: request.name,
      namespace: request.namespace,
      ...(request.description ? { description: request.description } : {}),
      configYAML: request.configYAML,
    }),
  ).then((response) => {
    if (isModArchResponse<GuardrailTemplate>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const deleteGuardrailTemplate = (
  hostPath: string,
  namespace: string,
  name: string,
): Promise<void> =>
  handleRestFailures(
    restDELETE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates/${name}`,
      {},
      { namespace },
      // The BFF responds with 204 No Content (an empty body); skip JSON parsing.
      { parseJSON: false },
    ),
  ).then(() => undefined);

export const updateGuardrailTemplate = (
  hostPath: string,
  namespace: string,
  name: string,
  request: Omit<GuardrailTemplateUpsertRequest, 'name' | 'namespace'>,
): Promise<GuardrailTemplate> =>
  handleRestFailures(
    restUPDATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates/${name}`,
      {
        name,
        namespace,
        ...(request.description ? { description: request.description } : {}),
        configYAML: request.configYAML,
      },
      { namespace },
    ),
  ).then((response) => {
    if (isModArchResponse<GuardrailTemplate>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });
