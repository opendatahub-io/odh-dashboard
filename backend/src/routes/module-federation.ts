import { FastifyReply, FastifyRequest } from 'fastify';
import { getModuleFederationConfigs, type ModuleFederationConfig } from '@odh-dashboard/app-config';
import { registerProxy } from '../utils/proxy';
import { CORE_BFF_FEDERATION_NAME, getPodLocalServiceAddress } from '../utils/podLocalService';
import { BRANDING_ASSET_TIMEOUT_MS, BRANDING_PATH, CORE_BFF_API_PATH } from '../utils/pageBranding';
import {
  rewriteNoStoreCacheHeaders,
  rewriteStaticProxyCacheHeaders,
  staticProxyCacheOnResponse,
} from '../utils/securityHeaders';
import { KubeFastifyInstance } from '../types';
import { DEV_MODE } from '../utils/constants';
import { errorHandler } from '../utils';

/**
 * reply-from reports a refused connection as an internal server error whose `cause` is the socket
 * error. A failed certificate check raises the same code with another cause, so the cause decides.
 */
const isConnectionRefused = (error: Error): boolean => {
  if (
    !('code' in error) ||
    error.code !== 'FST_REPLY_FROM_INTERNAL_SERVER_ERROR' ||
    !('cause' in error)
  ) {
    return false;
  }
  const { cause } = error;
  // Not `instanceof Error`: the socket error can come from another realm (as under Jest).
  return (
    typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ECONNREFUSED'
  );
};

export default async (fastify: KubeFastifyInstance): Promise<void> => {
  let mfConfig: ModuleFederationConfig[] = [];
  try {
    mfConfig = getModuleFederationConfigs(DEV_MODE);
  } catch (e) {
    fastify.log.error(e, errorHandler(e));
  }
  if (mfConfig && mfConfig.length > 0) {
    fastify.log.info(
      `Module federation configured for: ${mfConfig.map((mf) => mf.name).join(', ')}`,
    );
    mfConfig.forEach(({ name, backend, proxyService }) => {
      if (backend) {
        registerProxy(fastify, {
          prefix: `/_mf/${name}`,
          rewritePrefix: ``,
          authorize: backend.authorize,
          tls: backend.tls,
          service: {
            ...backend.service,
            namespace: backend.service.namespace ?? process.env.OC_PROJECT,
          },
          local: backend.localService,
          headers: backend.headers,
          rewriteHeaders: rewriteStaticProxyCacheHeaders,
          onResponse: staticProxyCacheOnResponse,
          onError: (reply, { error }) => {
            if ('code' in error && error.code === 'FST_REPLY_FROM_INTERNAL_SERVER_ERROR') {
              fastify.log.error(`Module federation service '${name}' is unavailable`);
              // Respond with 503 Service Unavailable instead of 500
              reply.code(503).send({
                error: 'Service Unavailable',
                message: `Module federation service '${name}' is currently unavailable`,
                statusCode: 503,
              });
              return;
            }
            reply.send(error);
          },
        });
      }

      proxyService?.forEach((proxy) => {
        const service = {
          ...proxy.service,
          namespace: proxy.service.namespace ?? process.env.OC_PROJECT,
        };
        registerProxy(fastify, {
          prefix: proxy.path,
          rewritePrefix: proxy.pathRewrite,
          authorize: proxy.authorize,
          tls: proxy.tls,
          service,
          local: proxy.localService,
          headers: proxy.headers,
          rewriteHeaders: rewriteNoStoreCacheHeaders,
          // Multiple replicas let the Service steer a write and the follow-up read to separate
          // pods; this pod's core-bff handles both legs of that flow.
          ...(name === CORE_BFF_FEDERATION_NAME
            ? {
                ...getPodLocalServiceAddress({
                  tls: proxy.tls,
                  service,
                  local: proxy.localService,
                }),
                // While this pod's core-bff restarts, its port refuses connections: answer 503 as
                // the module federation backends above do, not a generic 500.
                onError: (reply: FastifyReply, { error }: { error: Error }) => {
                  if (isConnectionRefused(error)) {
                    fastify.log.error(`Module federation service '${name}' is unavailable`);
                    reply.code(503).send({
                      error: 'Service Unavailable',
                      message: `Module federation service '${name}' is currently unavailable`,
                      statusCode: 503,
                    });
                    return;
                  }
                  reply.send(error);
                },
              }
            : {}),
        });

        // The brand files the page links to, from the core-bff in this pod, with their own headers.
        // Only with a core-bff API proxy: that proxy is what turns branding on in Node.
        if (name === CORE_BFF_FEDERATION_NAME && proxy.path === CORE_BFF_API_PATH) {
          registerProxy(fastify, {
            prefix: BRANDING_PATH,
            rewritePrefix: BRANDING_PATH,
            tls: proxy.tls,
            service,
            local: proxy.localService,
            ...getPodLocalServiceAddress({ tls: proxy.tls, service, local: proxy.localService }),
            httpMethods: ['GET', 'HEAD'],
            timeout: BRANDING_ASSET_TIMEOUT_MS,
            // This route has no token check. An internal server error carries the socket or TLS
            // error text, which can name the Service host: log it, and answer a fixed body. The
            // other proxy errors, a timeout for one, have fixed texts and their own status.
            onError: (reply: FastifyReply, { error }: { error: Error }) => {
              if ('code' in error && error.code === 'FST_REPLY_FROM_INTERNAL_SERVER_ERROR') {
                fastify.log.error(
                  error,
                  `Brand files from module federation service '${name}' are unavailable`,
                );
                reply.code(503).send({
                  error: 'Service Unavailable',
                  message: `Module federation service '${name}' is currently unavailable`,
                  statusCode: 503,
                });
                return;
              }
              reply.send(error);
            },
          });
        }
      });
    });
  } else {
    fastify.log.info(`Module federation is not configured`);
  }

  // Fallback to 404 for all module federation requests.
  fastify.get('/_mf/*', async (_: FastifyRequest, reply: FastifyReply) => {
    reply.code(404).send();
    return reply;
  });
};
