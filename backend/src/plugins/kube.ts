import * as fs from 'fs';
import fp from 'fastify-plugin';
import { FastifyInstance } from 'fastify';
import * as jsYaml from 'js-yaml';
import * as k8s from '@kubernetes/client-node';
import { errorHandler, isHttpError, isKubeFastifyInstance } from '../utils';
import { DEV_MODE } from '../utils/constants';
import { cleanupKserveRoleBindings, initializeWatchedResources } from '../utils/resourceUtils';
import { applyIpv6AwareIdentityCheck } from '../utils/networkUtils';

const CONSOLE_CONFIG_YAML_FIELD = 'console-config.yaml';
const CONSOLE_CONFIG_RETRY_DELAY_MS = 30_000;
const CONSOLE_CONFIG_MAX_RETRY_DELAY_MS = 300_000;
const OPENSHIFT_CONFIG_API_GROUP = 'config.openshift.io';

const kc = new k8s.KubeConfig();
kc.loadFromDefault();
// Ensure the typed API clients created below validate IPv6 API-server certs correctly (the fix
// wired into proxyCall does not cover @kubernetes/client-node's own request transport).
applyIpv6AwareIdentityCheck(kc);

const currentContext = kc.getCurrentContext();
const apisApi = kc.makeApiClient(k8s.ApisApi);
const customObjectsApi = kc.makeApiClient(k8s.CustomObjectsApi);
const coreV1Api = kc.makeApiClient(k8s.CoreV1Api);
const batchV1Api = kc.makeApiClient(k8s.BatchV1Api);
const batchV1beta1Api = kc.makeApiClient(k8s.BatchV1beta1Api);
const currentUser = kc.getCurrentUser();
const rbac = kc.makeApiClient(k8s.RbacAuthorizationV1Api);

export default fp(async (fastify: FastifyInstance) => {
  let namespace;
  try {
    namespace = await getCurrentNamespace();
  } catch (e) {
    fastify.log.error(e, 'Failed to retrieve current namespace');
  }

  let currentToken;
  try {
    currentToken = await getCurrentToken();
  } catch (e) {
    currentToken = '';
    fastify.log.error(e, 'Failed to retrieve current token');
  }

  let clusterID;
  let isOpenShift: boolean | undefined;
  try {
    const clusterVersion = await customObjectsApi.getClusterCustomObject(
      OPENSHIFT_CONFIG_API_GROUP,
      'v1',
      'clusterversions',
      'version',
    );
    isOpenShift = true;
    clusterID = (clusterVersion.body as { spec: { clusterID: string } }).spec.clusterID;
  } catch (e) {
    fastify.log.error(e, `Failed to retrieve cluster id: ${errorHandler(e)}.`);
  }
  if (DEV_MODE && !namespace) {
    fastify.log.error('Make sure you set the OC_PROJECT env var.');
  }

  const kube = {
    config: kc,
    currentContext,
    namespace,
    coreV1Api,
    batchV1beta1Api,
    batchV1Api,
    customObjectsApi,
    currentUser,
    currentToken,
    clusterID,
    clusterBranding: 'okd',
    rbac,
  };
  let brandingRetry: ReturnType<typeof setTimeout> | undefined;
  let brandingRetryDelay = CONSOLE_CONFIG_RETRY_DELAY_MS;
  let warnedAboutMissingConsoleConfig = false;
  let closing = false;
  const refreshClusterBranding = async (isRetry = false): Promise<void> => {
    try {
      const { body: consoleConfig } = await coreV1Api.readNamespacedConfigMap(
        'console-config',
        'openshift-console',
      );
      const brandingYaml = consoleConfig.data?.[CONSOLE_CONFIG_YAML_FIELD];
      if (brandingYaml) {
        const consoleConfigData = jsYaml.load(brandingYaml) as {
          customization?: { branding?: string };
        } | null;
        kube.clusterBranding = consoleConfigData?.customization?.branding || 'okd';
        fastify.log.info(`Cluster Branding: ${kube.clusterBranding}`);
      }
    } catch (e) {
      const message = `Failed to retrieve console cluster info: ${errorHandler(e)}`;
      const consoleConfigMissing = isHttpError(e) && e.statusCode === 404;
      if (consoleConfigMissing) {
        if (isOpenShift === undefined && !closing) {
          try {
            const { body } = await apisApi.getAPIVersions();
            isOpenShift = body.groups.some((group) => group.name === OPENSHIFT_CONFIG_API_GROUP);
          } catch (discoveryError) {
            fastify.log.debug(
              `Failed to discover cluster API groups: ${errorHandler(discoveryError)}`,
            );
          }
        }
        if (isOpenShift === false) {
          fastify.log.error(`${message}. Cluster is not OpenShift. Branding retries stopped.`);
          return;
        }
      }
      if (isRetry) {
        fastify.log.debug(message);
      } else {
        fastify.log.error(message);
      }
      if (!closing) {
        if (
          consoleConfigMissing &&
          isOpenShift === true &&
          brandingRetryDelay === CONSOLE_CONFIG_MAX_RETRY_DELAY_MS &&
          !warnedAboutMissingConsoleConfig
        ) {
          const retryMinutes = CONSOLE_CONFIG_MAX_RETRY_DELAY_MS / 60_000;
          fastify.log.warn(
            `Console ConfigMap openshift-console/console-config is still missing. Retrying every ${retryMinutes} minutes.`,
          );
          warnedAboutMissingConsoleConfig = true;
        }
        brandingRetry = setTimeout(() => {
          brandingRetry = undefined;
          void refreshClusterBranding(true);
        }, brandingRetryDelay);
        brandingRetryDelay = Math.min(brandingRetryDelay * 2, CONSOLE_CONFIG_MAX_RETRY_DELAY_MS);
      }
    }
  };
  fastify.addHook('onClose', async () => {
    closing = true;
    clearTimeout(brandingRetry);
  });
  await refreshClusterBranding();
  fastify.decorate('kube', kube);

  // Initialize the watching of resources
  if (isKubeFastifyInstance(fastify)) {
    initializeWatchedResources(fastify);

    cleanupKserveRoleBindings(fastify).catch((e) =>
      fastify.log.error(
        `Unable to fully convert kserve rolebindings to use secure role. ${
          e.response?.body?.message || e.message || e
        }`,
      ),
    );
  }
});

const getCurrentNamespace = async () =>
  new Promise((resolve, reject) => {
    if (currentContext === 'inClusterContext') {
      fs.readFile(
        '/var/run/secrets/kubernetes.io/serviceaccount/namespace',
        'utf8',
        (err, data) => {
          if (err) {
            reject(err);
          }
          resolve(data);
        },
      );
    } else if (DEV_MODE) {
      resolve(process.env.OC_PROJECT);
    } else {
      resolve(currentContext.split('/')[0]);
    }
  });

const getCurrentToken = async () =>
  new Promise((resolve, reject) => {
    if (currentContext === 'inClusterContext') {
      const location =
        currentUser?.authProvider?.config?.tokenFile ||
        '/var/run/secrets/kubernetes.io/serviceaccount/token';
      fs.readFile(location, 'utf8', (err, data) => {
        if (err) {
          reject(err);
        }
        resolve(data);
      });
    } else {
      resolve(currentUser?.token || '');
    }
  });
