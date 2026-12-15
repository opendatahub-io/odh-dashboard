import { FastifyReply, FastifyRequest } from 'fastify';
import { getModuleFederationConfigs, type ModuleFederationConfig } from '@odh-dashboard/app-config';
import { registerProxy } from '../utils/proxy';
import { CORE_BFF_FEDERATION_NAME, getPodLocalServiceAddress } from '../utils/podLocalService';
import {
  rewriteNoStoreCacheHeaders,
  rewriteStaticProxyCacheHeaders,
  staticProxyCacheOnResponse,
} from '../utils/securityHeaders';
import { KubeFastifyInstance } from '../types';
import { DEV_MODE } from '../utils/constants';
import { errorHandler } from '../utils';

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
            ? getPodLocalServiceAddress({ tls: proxy.tls, service, local: proxy.localService })
            : {}),
        });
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
