import React from 'react';
import { applyK8sAPIOptions } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import useFetch, {
  NotReadyError,
  type FetchStateCallbackPromise,
  type FetchStateRefreshPromise,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource } from '@openshift/dynamic-plugin-sdk-utils';
import { maasModelRefModel } from '~/odh/modelServingExtensions/maasModelRefModel';

export const useMaaSAudiencePermission = (
  deployment: { name: string; namespace: string } | undefined,
  isCurrentlySubscribed: boolean,
): {
  allowed: boolean;
  loaded: boolean;
  error?: Error;
  retry: FetchStateRefreshPromise<boolean>;
} => {
  const { name, namespace } = deployment ?? {};
  const fetchPermission = React.useCallback<FetchStateCallbackPromise<boolean>>(
    async (options) => {
      if (!name || !namespace) {
        throw new NotReadyError('No deployment is being edited');
      }
      const checkModelRef = (verb: 'get' | 'create' | 'update' | 'delete') =>
        checkAccess(
          {
            group: maasModelRefModel.apiGroup,
            resource: maasModelRefModel.plural,
            subresource: '',
            name: verb === 'create' ? '' : name,
            namespace,
            verb,
          },
          { ...options, failureMode: 'reject' },
        );
      if (isCurrentlySubscribed) {
        return checkModelRef('delete');
      }
      if (!(await checkModelRef('get'))) {
        return false;
      }

      // Publication updates an existing reference or creates one if it is missing.
      const exists = await k8sGetResource(
        applyK8sAPIOptions(
          { model: maasModelRefModel, queryOptions: { ns: namespace, name } },
          options,
        ),
      ).then(
        () => true,
        (error: unknown) => {
          if (getGenericErrorCode(error) === 404) {
            return false;
          }
          throw error;
        },
      );
      return checkModelRef(exists ? 'update' : 'create');
    },
    [name, namespace, isCurrentlySubscribed],
  );
  const { data, loaded, error, refresh } = useFetch(fetchPermission, false, {
    initialPromisePurity: true,
  });

  return {
    allowed: !deployment || (loaded && !error && data),
    loaded: !deployment || loaded || !!error,
    error,
    retry: refresh,
  };
};
