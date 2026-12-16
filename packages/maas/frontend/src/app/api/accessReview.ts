import { APIOptions, handleRestFailures, isModArchResponse, restCREATE } from 'mod-arch-core';
import { BFF_API_VERSION, API_URL_PREFIX } from '~/app/utilities/const';

export type AccessReviewRequest = {
  group: string;
  resource: string;
  verb: string;
  namespace?: string;
  name?: string;
};

type AccessReviewResult = {
  allowed: boolean;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const isAccessReviewResult = (v: unknown): v is AccessReviewResult =>
  isRecord(v) && typeof v.allowed === 'boolean';

export const checkAccessViaBFF =
  (hostPath = '') =>
  (opts: APIOptions, request: AccessReviewRequest): Promise<AccessReviewResult> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${API_URL_PREFIX}/api/${BFF_API_VERSION}/access-review`,
        request,
        {},
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<unknown>(response) && isAccessReviewResult(response.data)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });
