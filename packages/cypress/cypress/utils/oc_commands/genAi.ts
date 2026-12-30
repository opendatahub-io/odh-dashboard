import { checkInferenceServiceState } from './modelServing';
import { createCleanHardwareProfile } from './hardwareProfiles';
import {
  applyOpenShiftYaml,
  patchOpenShiftResource,
  pollUntilSuccess,
  waitForResource,
  type PortForwardHandle,
} from './baseCommands';
import { setupMcpServerDeployResources, cleanupMcpServerDeployResources } from './mcpServerDeploy';
import { replacePlaceholdersInYaml } from '../yaml_files';
import type { GenAiTestData } from '../../types';

/**
 * Deploy a Gen AI model via oc commands, bypassing the UI wizard.
 * Applies the ServingRuntime and InferenceService YAMLs directly,
 * with the `opendatahub.io/genai-asset` label so the model appears
 * on the AI asset endpoints page.
 *
 * @param projectName - Namespace to deploy into.
 * @param testData - Fixture data with model URI, names, and hardware profile paths.
 * @param servingRuntimeYamlPath - Path to the ServingRuntime YAML template.
 * @param servingRuntimeName - Name of the ServingRuntime resource.
 */
export const deployGenAiModel = (
  projectName: string,
  testData: GenAiTestData,
  servingRuntimeYamlPath: string,
  servingRuntimeName: string,
): void => {
  const {
    inferenceServiceName,
    connectionURI,
    hardwareProfileResourceYamlPath,
    hardwareProfileName,
  } = testData;

  cy.step('Create hardware profile for model deployment');
  createCleanHardwareProfile(hardwareProfileResourceYamlPath);

  cy.step('Apply ServingRuntime to project namespace');
  cy.fixture(servingRuntimeYamlPath, 'utf8').then((srYaml: string) => {
    const tmpFile = `/tmp/genai-sr-${Date.now()}.yaml`;
    cy.writeFile(tmpFile, srYaml);
    cy.exec(`oc apply -n ${projectName} -f ${tmpFile}`).then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(`ServingRuntime apply failed: ${result.stderr}`);
      }
    });
  });

  cy.step('Apply InferenceService with genai-asset label');
  cy.fixture('resources/genAi/gen-ai-inference-service.yaml', 'utf8').then(
    (isvcTemplate: string) => {
      const isvcYaml = isvcTemplate
        .replace('__ISVC_NAME__', inferenceServiceName)
        .replace('__HW_PROFILE__', hardwareProfileName)
        .replace('__RUNTIME_NAME__', servingRuntimeName)
        .replace('__MODEL_URI__', connectionURI);
      const isvcTmpFile = `/tmp/genai-isvc-${Date.now()}.yaml`;
      cy.writeFile(isvcTmpFile, isvcYaml);
      cy.exec(`oc apply -n ${projectName} -f ${isvcTmpFile}`).then((result) => {
        if (result.exitCode !== 0) {
          throw new Error(`InferenceService apply failed: ${result.stderr}`);
        }
      });
    },
  );

  cy.step('Wait for InferenceService to be Ready');
  checkInferenceServiceState(inferenceServiceName, projectName, {
    checkReady: true,
    isLargeModel: true,
  });
};

/**
 * Deploy the E2E Whisper Tiny transcription model and its CPU vLLM runtime.
 * Wait for KServe to create the predictor Service named in its status URL.
 */
export const deployWhisperTinyModel = (projectName: string): void => {
  cy.step('Apply Whisper Tiny vLLM ServingRuntime to project namespace');
  cy.fixture('resources/modelServing/singleModel/whisper_tiny_runtime.yaml', 'utf8').then(
    (runtimeYaml: string) => {
      const runtimeTmpFile = `/tmp/whisper-tiny-runtime-${Date.now()}.yaml`;
      cy.writeFile(runtimeTmpFile, runtimeYaml);
      cy.exec(`oc apply -n ${projectName} -f ${runtimeTmpFile}`).then((result) => {
        if (result.exitCode !== 0) {
          throw new Error(`Whisper ServingRuntime apply failed: ${result.stderr}`);
        }
      });
    },
  );

  cy.step('Apply Whisper Tiny InferenceService to project namespace');
  cy.fixture('resources/genAi/whisper-tiny-inference-service.yaml', 'utf8').then(
    (inferenceServiceYaml: string) => {
      const inferenceServiceTmpFile = `/tmp/whisper-tiny-isvc-${Date.now()}.yaml`;
      cy.writeFile(inferenceServiceTmpFile, inferenceServiceYaml);
      cy.exec(`oc apply -n ${projectName} -f ${inferenceServiceTmpFile}`).then((result) => {
        if (result.exitCode !== 0) {
          throw new Error(`Whisper InferenceService apply failed: ${result.stderr}`);
        }
      });
    },
  );

  cy.step('Wait for Whisper Tiny InferenceService to be ready');
  checkInferenceServiceState('whisper-tiny', projectName, { checkReady: true });

  cy.step('Wait for KServe to create the Whisper predictor Service');
  waitForResource('service', 'whisper-tiny-predictor', projectName);
};

/** Verify the local ASR port-forward reaches the expected predictor before uploading audio. */
export const verifyWhisperTinyPortForward = (handle: PortForwardHandle): void => {
  expect(handle.pid, 'Whisper port-forward PID').to.match(/^\d+$/);
  cy.exec(`kill -0 ${handle.pid}`, { failOnNonZeroExit: false }).then((result) => {
    expect(result.exitCode, `Whisper port-forward exited; see ${handle.logFile}`).to.equal(0);
  });
  cy.request('http://127.0.0.1:8790/v1/models').then((response) => {
    const models = response.body as { data?: { id?: string }[] };
    const modelIds = (models.data ?? []).map((model) => model.id ?? '');
    expect(modelIds, `Models on local ASR port: ${modelIds.join(', ')}`).to.include('whisper-tiny');
  });
};

/**
 * Collect the KServe resources that determine whether the predictor hostname
 * can resolve. Used only to enrich a failed ASR request with cluster evidence.
 */
export const getWhisperTinyPredictorDiagnostics = (
  projectName: string,
): Cypress.Chainable<string> =>
  cy
    .exec(`oc get service whisper-tiny-predictor -n ${projectName} -o json`, {
      failOnNonZeroExit: false,
    })
    .then((serviceResult) =>
      cy
        .exec(
          `oc get endpointslice -n ${projectName} -l kubernetes.io/service-name=whisper-tiny-predictor -o json`,
          { failOnNonZeroExit: false },
        )
        .then(
          (endpointSliceResult) =>
            `predictor Service: ${serviceResult.stdout || serviceResult.stderr}\n` +
            `predictor EndpointSlices: ${endpointSliceResult.stdout || endpointSliceResult.stderr}`,
        ),
    );

export const getExternalProviders = (): Cypress.Chainable<boolean> => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE');
  return cy
    .exec(
      `oc get OdhDashboardConfig odh-dashboard-config -n ${namespace} -o json | jq -r '.spec.genAiStudioConfig.aiAssetCustomEndpoints.externalProviders // false'`,
    )
    .then((result) => result.stdout.trim() === 'true');
};

/**
 * Enable externalProviders in OdhDashboardConfig so that non-cluster-local
 * endpoint URLs are accepted by the custom endpoints form.
 */
export const enableExternalProviders = (): void => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE');
  const patchContent = JSON.stringify({
    spec: { genAiStudioConfig: { aiAssetCustomEndpoints: { externalProviders: true } } },
  });
  patchOpenShiftResource('OdhDashboardConfig', 'odh-dashboard-config', patchContent, namespace);

  cy.step('Wait for externalProviders to be confirmed in config');
  pollUntilSuccess(
    `oc get OdhDashboardConfig odh-dashboard-config -n ${namespace} -o json | jq -e '.spec.genAiStudioConfig.aiAssetCustomEndpoints.externalProviders == true'`,
    'externalProviders to be true',
    { maxAttempts: 30, pollIntervalMs: 2000 },
  );

  // Allow the backend ResourceWatcher cycle to propagate the change to the UI.
  // eslint-disable-next-line cypress/no-unnecessary-waiting
  cy.wait(20000);
};

/**
 * Force the dashboard backend to refresh its cached OdhDashboardConfig from the cluster.
 * The backend caches config with a 2-minute refresh interval (ResourceWatcher).
 * Sending Cache-Control: no-cache triggers an immediate re-fetch from the cluster.
 * Must be called after authentication (cy.visitWithLogin) so cookies are available.
 */
export const forceDashboardConfigRefresh = (): void => {
  cy.request({
    url: '/api/config',
    headers: { 'Cache-Control': 'no-cache' },
  })
    .its('status')
    .should('eq', 200);
};

const waitForExternalProvidersViaAPI = (
  expectedValue: boolean,
  maxAttempts = 10,
  pollIntervalMs = 2000,
): void => {
  const check = (attempt: number): void => {
    cy.request({
      url: '/api/config',
      headers: { 'Cache-Control': 'no-cache' },
    }).then((response) => {
      expect(response.status).to.eq(200);

      const externalProviders =
        response.body?.spec?.genAiStudioConfig?.aiAssetCustomEndpoints?.externalProviders;
      if (externalProviders === expectedValue) {
        return;
      }

      if (attempt >= maxAttempts) {
        throw new Error(
          `Dashboard config externalProviders was not ${String(
            expectedValue,
          )} after ${maxAttempts} attempts; last value: ${String(externalProviders)}`,
        );
      }

      // Poll the backend cache after forcing a no-cache config refresh.
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      cy.wait(pollIntervalMs).then(() => check(attempt + 1));
    });
  };

  check(1);
};

/**
 * Set externalProviders through the dashboard API and wait for the backend-served
 * config to reflect it. This targets the same OdhDashboardConfig instance the
 * backend reads and refreshes the ResourceWatcher immediately.
 */
export const setExternalProvidersViaAPI = (enabled: boolean): void => {
  cy.request({
    method: 'PATCH',
    url: '/api/config',
    body: {
      spec: { genAiStudioConfig: { aiAssetCustomEndpoints: { externalProviders: enabled } } },
    },
  })
    .its('status')
    .should('eq', 200);

  waitForExternalProvidersViaAPI(enabled);
};

/**
 * Force-refresh the dashboard config and wait until the backend serves
 * genAiStudioConfig.aiAssetCustomEndpoints.externalProviders=true.
 *
 * Use this before loading Gen AI pages that validate custom endpoint URLs, because
 * refreshing the backend cache after the page is already loaded does not update the
 * frontend DashboardConfigContext for that page instance.
 */
export const waitForExternalProvidersEnabledViaAPI = (): void => {
  waitForExternalProvidersViaAPI(true);
};

/**
 * Restore externalProviders in OdhDashboardConfig.
 * Polls until the change is confirmed so later specs don't race on the stale flag.
 */
export const disableExternalProviders = (externalProviders = false): void => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE');
  const patchContent = JSON.stringify({
    spec: { genAiStudioConfig: { aiAssetCustomEndpoints: { externalProviders } } },
  });
  patchOpenShiftResource('OdhDashboardConfig', 'odh-dashboard-config', patchContent, namespace);

  pollUntilSuccess(
    `oc get OdhDashboardConfig odh-dashboard-config -n ${namespace} -o json | jq -e '.spec.genAiStudioConfig.aiAssetCustomEndpoints.externalProviders == ${externalProviders}'`,
    `externalProviders to be ${externalProviders}`,
    { maxAttempts: 15, pollIntervalMs: 2000 },
  );
};

/**
 * Verify that no ConfigMap or Secret referencing the given model ID
 * remains in the namespace after endpoint deletion.
 * Uses polling to account for asynchronous controller cleanup, and
 * grep -F for literal string matching (avoids regex metacharacters in model IDs).
 */
export const verifyEndpointResourcesCleanedUp = (
  modelId: string,
  namespace: string,
  maxAttempts = 10,
  pollIntervalMs = 3000,
): void => {
  const checkCleanup = (attempt: number): void => {
    cy.exec(
      `oc get configmap -n ${namespace} -o jsonpath='{.items[*].metadata.name}' | grep -cF "${modelId}"`,
      { failOnNonZeroExit: false },
    ).then((cmResult) => {
      cy.exec(
        `oc get secret -n ${namespace} -o jsonpath='{.items[*].metadata.name}' | grep -cF "${modelId}"`,
        { failOnNonZeroExit: false },
      ).then((secretResult) => {
        const cmCount = parseInt(cmResult.stdout.trim(), 10) || 0;
        const secretCount = parseInt(secretResult.stdout.trim(), 10) || 0;

        if (cmCount === 0 && secretCount === 0) {
          cy.log(`Resources for "${modelId}" cleaned up (attempt ${attempt}/${maxAttempts})`);
          return;
        }
        if (attempt >= maxAttempts) {
          throw new Error(
            `Resources for "${modelId}" still exist after ${maxAttempts} attempts: ` +
              `${cmCount} ConfigMap(s), ${secretCount} Secret(s)`,
          );
        }
        // eslint-disable-next-line cypress/no-unnecessary-waiting
        cy.wait(pollIntervalMs).then(() => checkCleanup(attempt + 1));
      });
    });
  };

  checkCleanup(1);
};

/**
 * Poll the Gen AI BFF's LSD models endpoint until the specified model appears.
 *
 * Non-embedding inference models are resolved through the genai-bff-proxy passthrough
 * provider and are not present in the raw in-cluster `/v1/models` response without
 * request provider data. Querying the BFF mirrors the UI model selector path.
 */
export const waitForModelInLSD = (
  serviceName: string,
  modelId: string,
  namespace: string,
  maxAttempts = 20,
  pollIntervalMs = 5000,
): void => {
  const serviceUrl = `http://${serviceName}.${namespace}.svc.cluster.local:8321/v1/models`;

  const check = (attempt: number): void => {
    cy.exec(
      `token=$(oc whoami -t) && provider_data=$(jq -cn --arg token "$token" '{passthrough_api_key: $token}') && oc exec deploy/lsd-genai-playground -n ${namespace} -- curl -s -H "Authorization: Bearer $token" -H "X-OGX-Provider-Data: $provider_data" ${serviceUrl} | jq -e '.data[] | select(.custom_metadata.provider_resource_id == "${modelId}")'`,
      { failOnNonZeroExit: false, timeout: 30000 },
    ).then((result) => {
      if (result.exitCode === 0 && result.stdout.trim().length > 0) {
        cy.log(`Model "${modelId}" registered in LSD (attempt ${attempt}/${maxAttempts})`);
        return;
      }
      if (attempt >= maxAttempts) {
        throw new Error(
          `Model "${modelId}" not found in LSD after ${(maxAttempts * pollIntervalMs) / 1000}s`,
        );
      }
      cy.log(`Model "${modelId}" not yet available (attempt ${attempt}/${maxAttempts})`);
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      cy.wait(pollIntervalMs).then(() => check(attempt + 1));
    });
  };

  check(1);
};

export interface NemoGuardrailsService {
  namespace: string;
  name: string;
  port: number;
}

const NEMO_GUARDRAILS_MAX_ATTEMPTS = 360;
const NEMO_GUARDRAILS_POLL_INTERVAL_MS = 5000;
const isDNSLabel = (value: string): boolean => /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value);

export type CustomEndpointRagFixture = {
  url: string;
  caConfigMapName: string;
  caConfigMapKey: string;
};

/**
 * Deploy the custom endpoint fixture and return the URL and CA used by the test.
 * A local BFF reaches it through an OpenShift Route. The local BFF's
 * GATEWAY_DOMAIN setting also makes the BFF publish the router CA for OGX and NeMo.
 */
export const deployCustomEndpointRagFixture = (
  namespace: string,
  modelId: string,
  apiKey: string,
  useRoute: boolean,
): Cypress.Chainable<CustomEndpointRagFixture> => {
  if (!isDNSLabel(namespace)) {
    throw new Error('Custom endpoint namespace must be a DNS label');
  }

  const name = 'genai-custom-endpoint';
  const caConfigMapName = 'genai-custom-endpoint-service-ca';
  const caConfigMapKey = 'service-ca.crt';
  return cy
    .fixture('resources/genAi/custom-endpoint-rag.yaml', 'utf8')
    .then((manifest: string) =>
      applyOpenShiftYaml(
        replacePlaceholdersInYaml(manifest, { MODEL_ID: modelId, ENDPOINT_API_KEY: apiKey }),
        namespace,
      ),
    )
    .then(() =>
      cy.exec(`oc rollout status deployment/${name} -n ${namespace} --timeout=120s`, {
        timeout: 135000,
      }),
    )
    .then(() =>
      pollUntilSuccess(
        `oc get configmap ${caConfigMapName} -n ${namespace} -o json | jq -e '(.data["${caConfigMapKey}"] // "") | contains("-----BEGIN CERTIFICATE-----")'`,
        'OpenShift service CA to be published',
      ),
    )
    .then((): Cypress.Chainable<CustomEndpointRagFixture> => {
      if (!useRoute) {
        return cy.wrap(
          { url: `https://${name}.${namespace}.svc:8443/v1`, caConfigMapName, caConfigMapKey },
          { log: false },
        );
      }

      const route = {
        apiVersion: 'route.openshift.io/v1',
        kind: 'Route',
        metadata: { name },
        spec: {
          to: { kind: 'Service', name },
          port: { targetPort: 'https' },
          tls: { termination: 'reencrypt' },
        },
      };
      return applyOpenShiftYaml(JSON.stringify(route), namespace)
        .then(() =>
          pollUntilSuccess(
            `oc get route/${name} -n ${namespace} -o json | jq -er 'first(.status.ingress[]? | select(any(.conditions[]?; .type == "Admitted" and .status == "True")) | .host | select(type == "string" and length > 0))'`,
            'custom endpoint Route to be admitted',
          ),
        )
        .then(({ stdout }) => ({
          url: `https://${stdout.trim()}/v1`,
          caConfigMapName: 'ogx-router-ca-bundle',
          caConfigMapKey: 'ca-bundle.crt',
        }));
    });
};

/**
 * Wait for the project's NemoGuardrails CR and its published Service endpoint to become ready.
 * The Service may run in a shared infrastructure namespace rather than the project namespace.
 *
 * @param namespace - Namespace containing the NemoGuardrails custom resource.
 */
export const waitForNemoGuardrailsReady = (
  namespace: string,
): Cypress.Chainable<NemoGuardrailsService> =>
  cy.then(() => {
    const startedAt = Date.now();
    return pollUntilSuccess(
      `oc get nemoguardrails nemoguardrails -n ${namespace} -o json | jq -er 'select(.status.phase == "Ready" and (.status.endpoint | type == "string" and length > 0)) | .status.endpoint'`,
      `NemoGuardrails endpoint to be Ready for namespace ${namespace}`,
      {
        maxAttempts: NEMO_GUARDRAILS_MAX_ATTEMPTS,
        pollIntervalMs: NEMO_GUARDRAILS_POLL_INTERVAL_MS,
      },
    ).then(({ stdout }) => {
      const endpoint = new URL(stdout.trim());
      const [name, serviceNamespace, serviceSegment] = endpoint.hostname.split('.');
      if (
        !isDNSLabel(name) ||
        !isDNSLabel(serviceNamespace) ||
        serviceSegment !== 'svc' ||
        !['http:', 'https:'].includes(endpoint.protocol)
      ) {
        throw new Error(
          `NemoGuardrails status.endpoint is not an in-cluster Service URL: ${endpoint.toString()}`,
        );
      }

      const port = endpoint.port
        ? Number(endpoint.port)
        : endpoint.protocol === 'https:'
        ? 443
        : 80;
      const remainingMs =
        NEMO_GUARDRAILS_MAX_ATTEMPTS * NEMO_GUARDRAILS_POLL_INTERVAL_MS - (Date.now() - startedAt);
      const remainingAttempts = Math.max(
        1,
        Math.ceil(remainingMs / NEMO_GUARDRAILS_POLL_INTERVAL_MS),
      );
      return pollUntilSuccess(
        `oc get endpoints ${name} -n ${serviceNamespace} -o json | jq -e '[.subsets[]?.addresses[]?] | length > 0'`,
        `NemoGuardrails Service ${serviceNamespace}/${name} to have ready endpoints`,
        { maxAttempts: remainingAttempts, pollIntervalMs: NEMO_GUARDRAILS_POLL_INTERVAL_MS },
      ).then(() => ({ namespace: serviceNamespace, name, port }));
    });
  });

/** Add the custom endpoint's CA alongside the default roots in the test's NeMo workload. */
export const waitForNemoGuardrailsWithCA = (
  namespace: string,
  caConfigMapName: string,
  caConfigMapKey: string,
): Cypress.Chainable<NemoGuardrailsService> => {
  if (!isDNSLabel(namespace) || !isDNSLabel(caConfigMapName)) {
    throw new Error('NeMo CA namespace and ConfigMap name must be DNS labels');
  }

  return waitForResource('nemoguardrails', 'nemoguardrails', namespace)
    .then(() =>
      patchOpenShiftResource(
        'nemoguardrails',
        'nemoguardrails',
        JSON.stringify({
          spec: {
            caBundleConfig: { configMapName: caConfigMapName, configMapKeys: [caConfigMapKey] },
          },
        }),
        namespace,
      ),
    )
    .then(() => waitForNemoGuardrailsReady(namespace))
    .then((service) => {
      // TrustyAI prefixes copied ConfigMaps when NeMo runs in a shared namespace.
      const mountedConfigMap =
        service.namespace === namespace ? caConfigMapName : `${service.name}-${caConfigMapName}`;
      return pollUntilSuccess(
        `oc get deployment ${service.name} -n ${service.namespace} -o json | jq -e --arg ca '${mountedConfigMap}' '.spec.template.spec.volumes | any(.configMap.name == $ca)'`,
        `NeMo deployment to mount ${caConfigMapName}`,
      )
        .then(() =>
          cy.exec(
            `oc rollout status deployment/${service.name} -n ${service.namespace} --timeout=120s`,
            { timeout: 135000 },
          ),
        )
        .then(() => service);
    });
};

/**
 * Create a prompt via the Gen AI BFF MLflow prompts API.
 *
 * @param namespace - The workspace/namespace for the prompt.
 * @param name - Prompt name (alphanumerics, hyphens, underscores, dots).
 * @param template - Prompt template string.
 * @param commitMessage - Commit message for the prompt version.
 */
export const createGenAiPromptViaAPI = (
  namespace: string,
  name: string,
  template: string,
  commitMessage: string,
): Cypress.Chainable<Cypress.Response<unknown>> =>
  cy
    .request({
      method: 'DELETE',
      url: `/gen-ai/api/v1/mlflow/prompts/${encodeURIComponent(
        name,
      )}?namespace=${encodeURIComponent(namespace)}`,
      failOnStatusCode: false,
    })
    .then(() =>
      cy.request({
        method: 'POST',
        url: `/gen-ai/api/v1/mlflow/prompts?namespace=${encodeURIComponent(namespace)}`,
        body: {
          name,
          template,
          commit_message: commitMessage, // eslint-disable-line camelcase
          create_only: true, // eslint-disable-line camelcase
        },
      }),
    );

/**
 * Delete a prompt via the Gen AI BFF MLflow prompts API.
 * Missing prompts and transport failures do not stop the rest of teardown.
 *
 * @param namespace - The workspace/namespace for the prompt.
 * @param name - Prompt name to delete.
 */
export const deleteGenAiPromptViaAPI = (namespace: string, name: string): void => {
  const requestTimeoutMs = 10000;
  const url = `/gen-ai/api/v1/mlflow/prompts/${encodeURIComponent(
    name,
  )}?namespace=${encodeURIComponent(namespace)}`;
  cy.window({ log: false })
    .then({ timeout: requestTimeoutMs + 5000 }, async (win) => {
      try {
        const response = await win.fetch(url, {
          method: 'DELETE',
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        return response.status;
      } catch {
        return null;
      }
    })
    .then((status) => {
      if (status === null || (status >= 400 && status !== 404)) {
        cy.log(`Could not delete MLflow prompt ${name} (status: ${status ?? 'unreachable'})`);
      }
    });
};

export const waitForDsciCondition = (
  conditionType: string,
  expectedStatus = 'True',
  maxAttempts = 30,
  pollIntervalMs = 5000,
): Cypress.Chainable<Cypress.Exec> =>
  pollUntilSuccess(
    `oc get dscinitializations.dscinitialization.opendatahub.io -o json | jq -e '.items[]?.status.conditions[]? | select(.type=="${conditionType}" and .status=="${expectedStatus}")'`,
    `DSCI condition ${conditionType}=${expectedStatus}`,
    { maxAttempts, pollIntervalMs },
  );

export const verifyPlaygroundTracingEnabledViaAPI = (
  namespace: string,
  maxAttempts = 10,
  pollIntervalMs = 3000,
): void => {
  const check = (attempt: number): void => {
    cy.request({
      url: `/gen-ai/api/v1/lsd/status?namespace=${encodeURIComponent(namespace)}`,
      failOnStatusCode: false,
    }).then((response) => {
      const tracingEnabled = response.body?.data?.tracingEnabled ?? response.body?.tracingEnabled;
      if (response.status === 200 && tracingEnabled === true) {
        return;
      }

      if (attempt >= maxAttempts) {
        throw new Error(
          `Playground tracing was not enabled after ${maxAttempts} attempts. ` +
            `Last status: ${response.status}. Last value: ${String(tracingEnabled)}`,
        );
      }

      // Poll until the BFF status endpoint reflects the installed OGXServer state.
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      cy.wait(pollIntervalMs).then(() => check(attempt + 1));
    });
  };

  check(1);
};

type ConfigInstance = { namespace: string; name: string };
export type GlobalMLflowNamespacesBaseline = ConfigInstance & {
  globalMLflowNamespaces?: string[];
};

/**
 * Get all OdhDashboardConfig instances in the cluster.
 * Falls back to default config if none found.
 */
export const getOdhDashboardConfigs = (): Cypress.Chainable<ConfigInstance[]> =>
  cy
    .exec(
      `oc get OdhDashboardConfig -A -o jsonpath='{range .items[*]}{.metadata.namespace}{" "}{.metadata.name}{"\\n"}{end}'`,
      { failOnNonZeroExit: false },
    )
    .then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(
          `Failed to list OdhDashboardConfig resources: ${result.stderr || result.stdout}`,
        );
      }
      const lines = result.stdout.replace(/'/g, '').trim().split('\n').filter(Boolean);
      if (lines.length > 0) {
        return lines.map((line) => {
          const [namespace, name] = line.split(/\s+/);
          return { namespace, name };
        });
      }
      return [
        {
          namespace: Cypress.env('APPLICATIONS_NAMESPACE') as string,
          name: 'odh-dashboard-config',
        },
      ];
    });

/**
 * Set globalMLflowNamespaces in all OdhDashboardConfig instances.
 * Replaces existing values with the provided namespaces.
 * Polls until the change is confirmed.
 *
 * @param namespaces - Array of namespace strings to set as global MLflow namespaces.
 * @param baselineStore - Mutable store for setup-time values shared with cleanup and retries.
 */
export const setGlobalMLflowNamespaces = (
  namespaces: string[],
  baselineStore: GlobalMLflowNamespacesBaseline[],
): Cypress.Chainable<GlobalMLflowNamespacesBaseline[]> =>
  getOdhDashboardConfigs().then((configs) => {
    const capturedBaselines: GlobalMLflowNamespacesBaseline[] = [];

    if (baselineStore.length === 0) {
      cy.wrap(configs).each((config) => {
        const { namespace: ns, name } = config as unknown as ConfigInstance;
        cy.exec(`oc get OdhDashboardConfig ${name} -n ${ns} -o json`, {
          failOnNonZeroExit: false,
        }).then((result) => {
          if (result.exitCode !== 0) {
            throw new Error(
              `Failed to get OdhDashboardConfig ${name} in ${ns}: ${
                result.stderr || result.stdout
              }`,
            );
          }
          const resource = JSON.parse(result.stdout) as {
            spec?: { globalMLflowNamespaces?: string[] };
          };
          const baseline: GlobalMLflowNamespacesBaseline = { namespace: ns, name };
          if (Object.prototype.hasOwnProperty.call(resource.spec ?? {}, 'globalMLflowNamespaces')) {
            baseline.globalMLflowNamespaces = resource.spec?.globalMLflowNamespaces;
          }
          capturedBaselines.push(baseline);
        });
      });

      cy.then(() => {
        baselineStore.push(...capturedBaselines);
      });
    }

    return cy
      .then(() => {
        for (const { namespace: ns, name } of baselineStore.length > 0 ? baselineStore : configs) {
          const patchContent = JSON.stringify({ spec: { globalMLflowNamespaces: namespaces } });
          patchOpenShiftResource('OdhDashboardConfig', name, patchContent, ns);
        }

        cy.step('Wait for globalMLflowNamespaces to be confirmed in all config instances');
        for (const { namespace: ns, name } of baselineStore.length > 0 ? baselineStore : configs) {
          const expected = JSON.stringify(namespaces);
          pollUntilSuccess(
            `oc get OdhDashboardConfig ${name} -n ${ns} -o json | jq -e '.spec.globalMLflowNamespaces == ${expected}'`,
            `globalMLflowNamespaces to be set in ${ns}`,
            { maxAttempts: 30, pollIntervalMs: 2000 },
          );
        }
      })
      .then(() => baselineStore);
  });

/**
 * Restore globalMLflowNamespaces in OdhDashboardConfig instances to their setup-time values.
 */
export const removeGlobalMLflowNamespaces = (baselines: GlobalMLflowNamespacesBaseline[]): void => {
  for (const baseline of baselines) {
    const { namespace: ns, name } = baseline;
    const patchContent = JSON.stringify({
      spec: {
        globalMLflowNamespaces: Object.prototype.hasOwnProperty.call(
          baseline,
          'globalMLflowNamespaces',
        )
          ? baseline.globalMLflowNamespaces
          : null,
      },
    });
    patchOpenShiftResource('OdhDashboardConfig', name, patchContent, ns);

    pollUntilSuccess(
      Object.prototype.hasOwnProperty.call(baseline, 'globalMLflowNamespaces')
        ? `oc get OdhDashboardConfig ${name} -n ${ns} -o json | jq -e '.spec.globalMLflowNamespaces == ${JSON.stringify(
            baseline.globalMLflowNamespaces,
          )}'`
        : `oc get OdhDashboardConfig ${name} -n ${ns} -o json | jq -e '(.spec | has("globalMLflowNamespaces") | not)'`,
      `globalMLflowNamespaces to be restored in ${ns}`,
      { maxAttempts: 15, pollIntervalMs: 2000 },
    );
  }
};

/**
 * Wait for the MLflow BFF to discover a global prompt in a specific namespace.
 * Polls the BFF prompts endpoint until the prompt appears with scope type 'global'.
 *
 * @param projectNamespace - The namespace to query prompts from.
 * @param expectedPromptName - The prompt name to wait for.
 * @param maxAttempts - Maximum number of polling attempts (default: 15).
 * @param pollIntervalMs - Interval between attempts in milliseconds (default: 3000).
 */
export const waitForGlobalPromptsInBFF = (
  projectNamespace: string,
  expectedPromptName: string,
  maxAttempts = 15,
  pollIntervalMs = 3000,
): void => {
  const check = (attemptNumber: number): void => {
    cy.request({
      url: `/gen-ai/api/v1/mlflow/prompts?namespace=${encodeURIComponent(projectNamespace)}`,
      failOnStatusCode: false,
    }).then((response) => {
      const body = response.body || {};
      const prompts: { name?: string; scope?: { type?: string } }[] =
        body.data?.prompts || body.prompts || [];
      const found = prompts.some(
        (p) => p.name === expectedPromptName && p.scope?.type === 'global',
      );

      if (found) {
        cy.log(`Global prompt "${expectedPromptName}" discovered by BFF`);
        return;
      }

      if (attemptNumber >= maxAttempts) {
        throw new Error(
          `MLflow BFF did not return global prompt "${expectedPromptName}" after ${maxAttempts} attempts ` +
            `(status=${response.status}, prompts=${prompts.length})`,
        );
      }

      cy.log(`Waiting for BFF global prompt (attempt ${attemptNumber}/${maxAttempts})`);
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      cy.wait(pollIntervalMs).then(() => check(attemptNumber + 1));
    });
  };

  cy.step('Wait for MLflow BFF to discover global namespace and prompt');
  check(1);
};

/**
 * Create an external model endpoint via the gen-ai BFF API.
 * Bypasses the UI form — creates the ConfigMap and Secret directly.
 *
 * @param namespace  - Project namespace to create the endpoint in.
 * @param modelId    - Model ID (e.g. 'gemini-2.5-flash').
 * @param displayName - Human-readable display name.
 * @param endpointUrl - Base URL of the external model provider.
 * @param apiKey      - API key / token for the provider.
 * @param modelType   - Model type: 'llm' | 'embedding' | 'transcription'. Defaults to 'llm'.
 * @param capabilities - Model capabilities exposed to the playground.
 */
export const createExternalModelViaAPI = (
  namespace: string,
  modelId: string,
  displayName: string,
  endpointUrl: string,
  apiKey: string,
  modelType = 'llm',
  capabilities?: string[],
): Cypress.Chainable<Cypress.Response<unknown>> =>
  cy.request({
    method: 'POST',
    url: `/gen-ai/api/v1/models/external?namespace=${encodeURIComponent(namespace)}`,
    log: false,
    failOnStatusCode: false,
    body: {
      /* eslint-disable camelcase */
      model_id: modelId,
      model_display_name: displayName,
      base_url: endpointUrl,
      secret_value: apiKey,
      model_type: modelType,
      capabilities,
      /* eslint-enable camelcase */
    },
  });

/**
 * Ensure an MCP server entry exists in the gen-ai MCP servers ConfigMap.
 * Creates the ConfigMap if it doesn't exist, or patches an existing one.
 * Uses file-based patching to avoid shell injection from user-controlled values.
 */
export const ensureMCPServerConfigMapEntry = (
  configMapName: string,
  serverKey: string,
  serverData: { url: string; transport?: string; description?: string; logo?: string },
): void => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE');
  const valueJson = JSON.stringify(serverData);
  const patchJson = JSON.stringify({ data: { [serverKey]: valueJson } });
  const patchFile = `/tmp/mcp-cm-patch-${Date.now()}.json`;

  cy.writeFile(patchFile, patchJson);

  cy.exec(`oc get configmap ${configMapName} -n ${namespace} -o name`, {
    failOnNonZeroExit: false,
  }).then((result) => {
    if (result.exitCode === 0) {
      cy.exec(
        `oc patch configmap ${configMapName} -n ${namespace} --type=merge --patch-file ${patchFile}`,
      );
    } else {
      const cmJson = JSON.stringify({
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: configMapName, namespace },
        data: { [serverKey]: valueJson },
      });
      const cmFile = `/tmp/mcp-cm-create-${Date.now()}.json`;
      cy.writeFile(cmFile, cmJson);
      cy.exec(`oc apply -f ${cmFile}`);
    }
  });
};

/**
 * Remove an MCP server entry from the gen-ai MCP servers ConfigMap.
 * Resolves to whether the entry is gone, including when the ConfigMap no longer exists.
 */
export const removeMCPServerConfigMapEntry = (
  configMapName: string,
  serverKey: string,
): Cypress.Chainable<boolean> => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE');
  const patchJson = JSON.stringify({ data: { [serverKey]: null } });
  const patchFile = `/tmp/mcp-cm-remove-${Date.now()}.json`;

  cy.writeFile(patchFile, patchJson);
  return cy
    .exec(
      `oc patch configmap ${configMapName} -n ${namespace} --type=merge --patch-file ${patchFile}`,
      { failOnNonZeroExit: false },
    )
    .then(
      ({ exitCode, stderr }) => exitCode === 0 || stderr.includes('Error from server (NotFound)'),
    );
};

/**
 * Deploy a kubernetes-mcp-server for Gen AI playground testing.
 * Reuses mcpServerDeploy utilities for prerequisites (SA, CRB, ConfigMap)
 * and adds the Deployment, Service, and Route on top.
 * Idempotent — skips resources that already exist.
 *
 * Returns an endpoint that the Gen AI BFF can resolve in its execution environment:
 * the external Route when the BFF is running locally, otherwise the in-cluster Service URL.
 * Keeping the Service URL for non-local runs avoids TLS failures on clusters where the
 * ingress CA is not in the BFF's trusted CA bundle.
 */
export const deployMCPServer = (
  mcpNamespace: string,
  image: string,
  clusterRoleBindingName: string,
): Cypress.Chainable<string> => {
  const name = 'kubernetes-mcp-server';

  cy.exec(`oc get project ${mcpNamespace} -o name`, { failOnNonZeroExit: false }).then((r) => {
    if (r.exitCode !== 0) {
      cy.exec(`oc new-project ${mcpNamespace}`);
    }
  });

  setupMcpServerDeployResources(mcpNamespace, {
    serviceAccountName: name,
    clusterRoleBindingName,
    configMapName: name,
  });

  // Delete the deployment first to avoid "spec.selector is immutable" errors if
  // a stale deployment with different labels exists from a previous test run.
  cy.exec(`oc delete deployment/${name} -n ${mcpNamespace} --ignore-not-found`, {
    failOnNonZeroExit: false,
  });

  cy.fixture('resources/genAi/mcp_server_deploy.yaml').then((yamlContent: string) => {
    const rendered = replacePlaceholdersInYaml(yamlContent, {
      NAMESPACE: mcpNamespace,
      IMAGE: image,
    });
    applyOpenShiftYaml(rendered);
  });

  cy.exec(`oc rollout status deployment/${name} -n ${mcpNamespace} --timeout=120s`, {
    timeout: 130000,
  });

  const serviceUrl = `http://${name}.${mcpNamespace}.svc.cluster.local:8080/mcp`;
  const isLocalRun = Cypress.config('baseUrl')?.includes('localhost');
  if (!isLocalRun) {
    cy.log(`MCP server URL (cluster Service): ${serviceUrl}`);
    return cy.wrap(serviceUrl);
  }

  return cy
    .exec(`oc get route/${name} -n ${mcpNamespace} -o jsonpath='{.spec.host}'`)
    .then((result) => {
      const routeHost = result.stdout.trim();
      if (!routeHost) {
        throw new Error(`MCP server Route ${mcpNamespace}/${name} has no host`);
      }

      const routeUrl = `https://${routeHost}/mcp`;
      return cy
        .log(`MCP server URL (external Route for local BFF): ${routeUrl}`)
        .then(() => routeUrl);
    });
};

/**
 * Tear down the MCP server deployed by deployMCPServer.
 * Removes workloads by label and cluster-scoped CRB via the shared utility.
 */
export const teardownMCPServer = (mcpNamespace: string, clusterRoleBindingName: string): void => {
  const name = 'kubernetes-mcp-server';
  cy.exec(
    `oc delete deployment,svc,route -l app.kubernetes.io/name=${name} -n ${mcpNamespace} --ignore-not-found`,
    { failOnNonZeroExit: false },
  );
  cleanupMcpServerDeployResources(clusterRoleBindingName);
};

const MLFLOW_UI_BFF_SVC = 'odh-dashboard-mlflow-ui'; // Service name (used in URL)
const MLFLOW_UI_BFF_DEPLOY = 'mlflow-ui'; // Deployment name (used for oc exec)
const MLFLOW_UI_BFF_PORT = '8343';

/**
 * Execute a curl command against the MLflow UI BFF service on the cluster.
 * Uses `oc run` with a temporary curl pod to reach the in-cluster service.
 */
const execMlflowBffCurl = (
  method: string,
  path: string,
  workspace: string,
  body?: object,
): Cypress.Chainable<{ status: number; body: string }> => {
  const namespace = Cypress.env('APPLICATIONS_NAMESPACE') || 'redhat-ods-applications';
  const svcUrl = `https://${MLFLOW_UI_BFF_SVC}.${namespace}.svc:${MLFLOW_UI_BFF_PORT}${path}`;
  const bodyArgs = body ? `-d '${JSON.stringify(body).replace(/'/g, "'\\''")}'` : '';
  // Pipe auth headers via stdin so the OAuth token never appears in process arguments
  // (avoids CWE-522; requires curl >= 7.55.0 for -H @- support).
  const curlArgs = [
    `curl -sk -X ${method} '${svcUrl}'`,
    `-H 'Content-Type: application/json'`,
    `-H @-`,
    `-w '\\n%{http_code}'`,
    bodyArgs,
  ]
    .filter(Boolean)
    .join(' ');
  const cmd =
    `printf 'Authorization: Bearer %s\\r\\nX-Forwarded-Access-Token: %s\\r\\n' ` +
    `"$(oc whoami -t)" "$(oc whoami -t)" | ` +
    `oc exec -i -n ${namespace} deploy/${MLFLOW_UI_BFF_DEPLOY} -- ${curlArgs}`;

  return cy.exec(cmd, { timeout: 30000, failOnNonZeroExit: false }).then((result) => {
    const lines = result.stdout.trim().split('\n');
    const rawStatus = lines[lines.length - 1];
    const status = parseInt(rawStatus, 10);
    if (Number.isNaN(status)) {
      throw new Error(
        `MLflow BFF curl produced no HTTP status code — oc exec may have failed.\n` +
          `stdout: ${result.stdout || '(empty)'}\nstderr: ${result.stderr || '(empty)'}`,
      );
    }
    const responseBody = lines.slice(0, -1).join('\n');
    return { status, body: responseBody };
  });
};

/**
 * Register an MCP server in the MLflow MCP Registry via the cluster's MLflow UI BFF.
 * Creates the server, a version, activates it, and adds an access endpoint.
 *
 * @param workspace - Namespace/workspace to register the server in.
 * @param serverName - Registry server name (e.g. "io.kubernetes/mcp-server").
 * @param serverUrl - The access endpoint URL for the MCP server.
 * @param description - Server description.
 */
/* eslint-disable camelcase */
export const registerMCPServerInRegistry = (
  workspace: string,
  serverName: string,
  serverUrl: string,
  description: string,
): Cypress.Chainable<void> => {
  const encodedName = serverName.split('/').map(encodeURIComponent).join('%2F');

  cy.log(`Registering MCP server "${serverName}" in MLflow registry for workspace "${workspace}"`);

  // Pre-cleanup: remove any stale server from a previous run (best effort, ignores errors).
  // This prevents 400 "already exists" failures when a prior test run's cleanup was incomplete.
  return removeMCPServerFromRegistryBestEffort(workspace, serverName).then(
    () =>
      // Step 1: Create the server entry
      execMlflowBffCurl('POST', `/api/v1/mcp-registry/servers?workspace=${workspace}`, workspace, {
        name: serverName,
        description,
      })
        .then((resp) => {
          if (resp.status !== 201 && resp.status !== 409) {
            throw new Error(`Failed to create MCP registry server: ${resp.status} ${resp.body}`);
          }

          // Step 2: Create a version
          return execMlflowBffCurl(
            'POST',
            `/api/v1/mcp-registry/servers/${encodedName}/versions?workspace=${workspace}`,
            workspace,
            {
              server_json: {
                name: serverName,
                version: '1.0.0',
                display_name: serverName.split('/').pop(),
                description,
              },
            },
          );
        })
        .then((resp) => {
          if (resp.status !== 201 && resp.status !== 409) {
            throw new Error(`Failed to create MCP registry version: ${resp.status} ${resp.body}`);
          }

          // Step 3: Activate the version
          return execMlflowBffCurl(
            'PATCH',
            `/api/v1/mcp-registry/servers/${encodedName}/versions/1.0.0?workspace=${workspace}`,
            workspace,
            { status: 'active' },
          );
        })
        .then((resp) => {
          if (resp.status !== 200 && resp.status !== 409) {
            throw new Error(
              `Failed to activate MCP registry version: HTTP ${resp.status} ${resp.body}`,
            );
          }

          // Step 4: Create an access endpoint
          return execMlflowBffCurl(
            'POST',
            `/api/v1/mcp-registry/servers/${encodedName}/endpoints?workspace=${workspace}`,
            workspace,
            {
              endpoint_url: serverUrl,
              transport_type: 'streamable-http',
              server_version: '1.0.0',
            },
          );
        })
        .then((resp) => {
          if (resp.status !== 201 && resp.status !== 409) {
            throw new Error(
              `Failed to create MCP registry endpoint: HTTP ${resp.status} ${resp.body}`,
            );
          }
          cy.log(`MCP server "${serverName}" registered in MLflow registry`);
        }) as unknown as Cypress.Chainable<void>,
  );
};

/**
 * Best-effort removal of an MCP registry server. Silently ignores all errors so it
 * can safely be called as a pre-cleanup step even when the server may not exist.
 */
const removeMCPServerFromRegistryBestEffort = (
  workspace: string,
  serverName: string,
): Cypress.Chainable<void> => {
  const encodedName = serverName.split('/').map(encodeURIComponent).join('%2F');
  cy.log(`Best-effort cleanup of registry server "${serverName}" in workspace "${workspace}"`);
  // Attempt each step; ignore errors at every stage (404, etc.)
  return execMlflowBffCurl(
    'PATCH',
    `/api/v1/mcp-registry/servers/${encodedName}/versions/1.0.0?workspace=${workspace}`,
    workspace,
    { status: 'deprecated' },
  )
    .then(() =>
      execMlflowBffCurl(
        'DELETE',
        `/api/v1/mcp-registry/servers/${encodedName}/versions/1.0.0?workspace=${workspace}`,
        workspace,
      ),
    )
    .then(() =>
      execMlflowBffCurl(
        'DELETE',
        `/api/v1/mcp-registry/servers/${encodedName}?workspace=${workspace}`,
        workspace,
      ),
    )
    .then(() => {
      cy.log(`Best-effort cleanup done for "${serverName}"`);
    }) as unknown as Cypress.Chainable<void>;
};

/**
 * Remove an MCP server from the MLflow MCP Registry via the cluster's MLflow UI BFF.
 * The registry requires the active version to be deprecated and deleted before the
 * server itself can be deleted.
 */
export const removeMCPServerFromRegistry = (
  workspace: string,
  serverName: string,
): Cypress.Chainable<void> => {
  const encodedName = serverName.split('/').map(encodeURIComponent).join('%2F');

  // Step 1: Deprecate the active version (active → deprecated transition is required)
  return execMlflowBffCurl(
    'PATCH',
    `/api/v1/mcp-registry/servers/${encodedName}/versions/1.0.0?workspace=${workspace}`,
    workspace,
    { status: 'deprecated' },
  )
    .then(() => {
      // Step 2: Delete the version
      return execMlflowBffCurl(
        'DELETE',
        `/api/v1/mcp-registry/servers/${encodedName}/versions/1.0.0?workspace=${workspace}`,
        workspace,
      );
    })
    .then(() => {
      // Step 3: Delete the server
      return execMlflowBffCurl(
        'DELETE',
        `/api/v1/mcp-registry/servers/${encodedName}?workspace=${workspace}`,
        workspace,
      );
    })
    .then((resp) => {
      if (resp.status !== 204 && resp.status !== 404) {
        throw new Error(`Failed to delete MCP registry server: HTTP ${resp.status} ${resp.body}`);
      }
      cy.log(`MCP registry server "${serverName}" removed`);
    }) as unknown as Cypress.Chainable<void>;
};
/* eslint-enable camelcase */

export { cleanupServingRuntimeTemplate } from './servingRuntimeTemplate';
