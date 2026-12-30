import { DEV_MODE } from './constants';
import { getServiceUpstream, ProxyConnectOptions } from './proxy';

/**
 * Federation entry identifier for core-bff: dashboard-operator persists it as
 * `coreBffFederationName`, and core-bff consumes the same value as `coreBffEntryName`.
 */
export const CORE_BFF_FEDERATION_NAME = 'coreBff';

/** 127.0.0.1 talks only to containers on this pod; dashboard probes hit the same address. */
const POD_LOOPBACK_HOST = '127.0.0.1';

type PodLocalServiceTarget = Parameters<typeof getServiceUpstream>[0];

export type PodLocalServiceAddress = {
  upstream: string;
  connect?: ProxyConnectOptions;
};

/**
 * Where to send traffic for a service colocated in this pod (for example core-bff).
 *
 * On a cluster, use loopback at the Service port so the request never leaves the pod.
 * That pattern requires the Service port to equal the container port—the arrangement core-bff uses:
 * the federation entry carries `coreBffPort` (8943, dashboard-operator
 * `internal/controller/dashboard_federation.go`), the `core-bff` Service port and targetPort are 8943
 * (`manifests/base/service.yaml`), and so are the core-bff containerPort and `--port`
 * (`manifests/base/deployment.yaml`).
 * For HTTPS, validation still runs against the CA bundle every TLS proxy gets from `registerProxy`
 * and against the Service DNS name `name.namespace.svc`, which the serving certificate covers and
 * which does not depend on the cluster domain.
 *
 * During local dev, defer to `getServiceUpstream` like the rest of the proxy stack.
 */
export const getPodLocalServiceAddress = (
  target: PodLocalServiceTarget,
): PodLocalServiceAddress => {
  if (DEV_MODE) {
    return { upstream: getServiceUpstream(target) };
  }
  const { name, namespace, port } = target.service;
  if (target.tls === false) {
    return { upstream: `http://${POD_LOOPBACK_HOST}:${port}` };
  }
  return {
    upstream: `https://${POD_LOOPBACK_HOST}:${port}`,
    connect: { servername: `${name}.${namespace}.svc` },
  };
};
