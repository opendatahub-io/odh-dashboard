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
  GuardrailConfigAttachRequest,
  GuardrailConfigurationFromTemplateRequest,
  GuardrailConfiguration,
  GuardrailConfigurationDetail,
  GuardrailConfigurationUpsertRequest,
  GuardrailServer,
  GuardrailServerApplyRequest,
  GuardrailServerDetail,
  GuardrailTemplate,
  GuardrailTemplateDetail,
  GuardrailTestRequest,
  GuardrailTestResult,
  ServingModel,
} from '~/app/types';

export const getGuardrailTemplates = (
  hostPath: string,
): ((opts: APIOptions) => Promise<GuardrailTemplate[]>) => {
  const fn = (opts: APIOptions): Promise<GuardrailTemplate[]> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/templates`, {}, opts),
    ).then((response) => {
      if (isModArchResponse<GuardrailTemplate[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });
  return fn;
};

export const getGuardrailTemplate =
  (hostPath: string, name: string, namespace?: string) =>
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

/**
 * callRest does not check response.ok, and handleRestFailures only throws
 * on a parsed object with an error key — so a response left as raw text
 * (parseJSON: false) resolves error envelopes as success. This helper
 * re-parses the text body and throws when it carries an error envelope.
 * An empty body (204 No Content) is a success.
 */
const throwOnTextErrorEnvelope = (body: unknown): unknown => {
  if (typeof body !== 'string' || body === '') {
    return body;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof parsed.error === 'object' &&
      parsed.error !== null &&
      'message' in parsed.error
    ) {
      const { message } = parsed.error;
      throw new Error(typeof message === 'string' ? message : 'Request failed');
    }
  } catch (e) {
    if (e instanceof SyntaxError) {
      // Not JSON — a plain-text response the BFF does not produce for
      // these endpoints; treat it as opaque success text.
      return body;
    }
    throw e;
  }
  return body;
};

export const applyGuardrailServer = (
  hostPath: string,
  namespace: string,
  serverName: string,
  request: GuardrailServerApplyRequest,
): Promise<GuardrailServerDetail> =>
  handleRestFailures(
    restUPDATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}`,
      {
        ...(request.integrationMode ? { integrationMode: request.integrationMode } : {}),
        configurations: request.configurations,
        ...(request.model ? { model: request.model } : {}),
      },
      { namespace },
    ),
  ).then((response) => {
    if (isModArchResponse<GuardrailServerDetail>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const setGuardrailServerDefaultConfig = (
  hostPath: string,
  namespace: string,
  serverName: string,
  configId: string,
): Promise<void> =>
  handleRestFailures(
    restUPDATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/default`,
      { configId },
      { namespace },
      { parseJSON: false },
    ),
  )
    .then(throwOnTextErrorEnvelope)
    .then(() => undefined);

export const removeGuardrailServerConfig = (
  hostPath: string,
  namespace: string,
  serverName: string,
  configId: string,
): Promise<{ serverDeleted: boolean }> =>
  handleRestFailures(
    restDELETE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/configs/${configId}`,
      {},
      { namespace },
      // 200 carries the updated server, 204 means the last configuration was
      // removed and the server with it.
      { parseJSON: false },
    ),
  )
    .then(throwOnTextErrorEnvelope)
    .then((body) => ({
      // The BFF replies 204 (no content) exactly when the server went with
      // the last configuration; a 200 carries the updated server as JSON.
      serverDeleted: body === '',
    }));

export const getGuardrailConfigurations =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<GuardrailConfiguration[]> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailConfiguration[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getGuardrailConfiguration =
  (hostPath: string, namespace: string, name: string) =>
  (opts: APIOptions): Promise<GuardrailConfigurationDetail> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations/${name}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<GuardrailConfigurationDetail>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const createGuardrailConfiguration = (
  hostPath: string,
  request: GuardrailConfigurationUpsertRequest,
): Promise<GuardrailConfiguration> =>
  handleRestFailures(
    restCREATE(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations`, {
      name: request.name,
      namespace: request.namespace,
      ...(request.description ? { description: request.description } : {}),
      ...(request.configYAML ? { configYAML: request.configYAML } : {}),
      ...(request.templateName ? { templateName: request.templateName } : {}),
      ...(request.templateNamespace ? { templateNamespace: request.templateNamespace } : {}),
    }),
  ).then((response) => {
    if (isModArchResponse<GuardrailConfiguration>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const updateGuardrailConfiguration = (
  hostPath: string,
  namespace: string,
  name: string,
  request: Omit<GuardrailConfigurationUpsertRequest, 'name' | 'namespace'>,
): Promise<GuardrailConfiguration> =>
  handleRestFailures(
    restUPDATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations/${name}`,
      {
        name,
        namespace,
        ...(request.description ? { description: request.description } : {}),
        configYAML: request.configYAML,
      },
      { namespace },
    ),
  ).then((response) => {
    if (isModArchResponse<GuardrailConfiguration>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const deleteGuardrailConfiguration = (
  hostPath: string,
  namespace: string,
  name: string,
): Promise<void> =>
  handleRestFailures(
    restDELETE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations/${name}`,
      {},
      { namespace },
      { parseJSON: false },
    ),
  )
    .then(throwOnTextErrorEnvelope)
    .then(() => undefined);

export const createConfigurationFromTemplate = (
  hostPath: string,
  request: GuardrailConfigurationFromTemplateRequest,
): Promise<GuardrailConfiguration> =>
  handleRestFailures(
    restCREATE(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/configurations`, {
      name: request.name,
      namespace: request.namespace,
      templateName: request.templateName,
      ...(request.templateNamespace ? { templateNamespace: request.templateNamespace } : {}),
      ...(request.model ? { model: request.model } : {}),
    }),
  ).then((response) => {
    if (isModArchResponse<GuardrailConfiguration>(response)) {
      return response.data;
    }
    throw new Error('Invalid response format');
  });

export const attachConfigurationToServer = (
  hostPath: string,
  namespace: string,
  serverName: string,
  request: GuardrailConfigAttachRequest,
): Promise<GuardrailServer> =>
  handleRestFailures(
    restCREATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/guardrails/servers/${serverName}/configs`,
      {
        configId: request.configId,
        configurationName: request.configurationName,
        ...(request.integrationMode ? { integrationMode: request.integrationMode } : {}),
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
  )
    .then(throwOnTextErrorEnvelope)
    .then(() => undefined);
