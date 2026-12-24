import {
  K8sResourceCommon,
  K8sResourceListResult,
  K8sStatus,
  KubeFastifyInstance,
  OauthFastifyRequest,
} from '../types';
import { DEV_MODE } from './constants';
import { proxyCall, ProxyError, ProxyErrorType } from './httpUtils';

export type PassThroughData = {
  method: string;
  requestData?: string;
  url: string;
  /** Option to substitute your own content type for the API call -- defaults to JSON */
  overrideContentType?: string;
  /** Option to set the Accept header for the outgoing API call */
  overrideAccept?: string;
};

export type K8sFailureStatus = K8sStatus & {
  details?: { causes: { reason: string; message: string }[] };
};

export const isK8sStatus = (data: unknown): data is K8sStatus =>
  typeof data === 'object' && data !== null && (data as K8sStatus).kind === 'Status';

export const describeFailure = (response: unknown): string => {
  if (typeof response === 'string') {
    return response;
  }
  if (typeof response === 'object' && response !== null && 'message' in response) {
    return String((response as { message: unknown }).message);
  }
  return 'Kube request failed';
};

/**
 * Wraps a failure produced by the dashboard backend itself (not by Kubernetes) in the K8s Status
 * shape, so that clients of the pass-through never receive a non-Status error body. The message is
 * generic; the underlying error is only logged server-side so cluster internals never reach the
 * client.
 */
export const toK8sFailureStatus = (
  code: number,
  message: string,
  cause?: string,
): K8sFailureStatus => {
  return {
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    code,
    reason: 'DashboardProxyError',
    message,
    ...(cause ? { details: { causes: [{ reason: cause, message }] } } : {}),
  };
};

const passThroughCatch = (fastify: KubeFastifyInstance) => (error: Error) => {
  let errorMessage = 'Unknown error';
  if (error instanceof ProxyError) {
    errorMessage = error.message || errorMessage;
    switch (error.proxyErrorType) {
      case ProxyErrorType.CALL_FAILURE:
        fastify.log.error(`Kube parsing response error: ${errorMessage}`);
        throw { code: 500, response: error };
      case ProxyErrorType.HTTP_FAILURE:
        fastify.log.error(`Kube request error: ${errorMessage}`);
        throw { code: 500, response: error };
      default:
      // unhandled type, fall-through
    }
  } else if (!(error instanceof Error)) {
    errorMessage = JSON.stringify(error);
  }

  fastify.log.error(`Unhandled error during Kube call: ${errorMessage}`);
  throw error;
};

const classifyTextProxyFailure = (rawData: string): string => {
  // Error bodies can contain credentials or injected log lines. Log only fixed categories.
  const prefix = rawData.slice(0, 512);
  if (
    /upstream (?:connect error|connection (?:refused|reset))|disconnect\/reset before headers/i.test(
      prefix,
    )
  ) {
    return 'upstream connection failure';
  }
  if (/upstream.*tim(?:eout|ed out)|gateway timeout/i.test(prefix)) {
    return 'upstream timeout';
  }
  if (/no healthy upstream|upstream service unavailable/i.test(prefix)) {
    return 'upstream unavailable';
  }
  return prefix.trim() ? 'unrecognized response body' : 'no diagnostic text in response prefix';
};

export const passThroughText = (
  fastify: KubeFastifyInstance,
  request: OauthFastifyRequest,
  data: PassThroughData,
): Promise<string> => {
  // Only transport failures belong to the catch handler, not upstream Status responses.
  return proxyCall(fastify, request, data)
    .catch(passThroughCatch(fastify))
    .then(([rawData, { code }]) => {
      if (code === undefined || code < 400) {
        return rawData;
      }

      let response: unknown;
      try {
        response = JSON.parse(rawData);
      } catch {
        // The upstream error body may be empty or non-JSON.
      }
      if (isK8sStatus(response)) {
        throw { code, response };
      }
      fastify.log.error(
        {
          statusCode: code,
          bodyBytes: Buffer.byteLength(rawData),
          diagnostic: classifyTextProxyFailure(rawData),
        },
        'Kube text proxy received a non-Status error response',
      );
      throw { code, response: toK8sFailureStatus(code, 'Kubernetes request failed') };
    });
};

export const passThroughResource = <
  T extends K8sResourceCommon | K8sResourceListResult<K8sResourceCommon>,
>(
  fastify: KubeFastifyInstance,
  request: OauthFastifyRequest,
  data: PassThroughData,
): Promise<T | K8sStatus> => {
  return proxyCall(fastify, request, data)
    .then(([rawData]) => {
      let parsedData: T | K8sStatus;

      try {
        parsedData = JSON.parse(rawData);
      } catch (e) {
        if (rawData.trim() === '404 page not found') {
          // API on k8s doesn't exist, generate a status.
          parsedData = {
            kind: 'Status',
            apiVersion: 'v1',
            status: 'Failure',
            message: rawData,
            reason: 'NotFound',
            code: 404,
          };
        } else {
          // Likely not JSON, print the error and return the content to the client
          fastify.log.error(e, `Parsing response error: ${data}`);
          throw { code: 500, response: data };
        }
      }

      if (isK8sStatus(parsedData)) {
        if (parsedData.status !== 'Success') {
          fastify.log.warn(
            `Unsuccessful status Object, ${
              DEV_MODE ? JSON.stringify(parsedData, null, 2) : JSON.stringify(parsedData)
            }`,
          );
          throw { code: parsedData.code, response: parsedData };
        }
      }

      fastify.log.info('Successful request, returning data to caller.');
      return parsedData;
    })
    .catch(passThroughCatch(fastify));
};
