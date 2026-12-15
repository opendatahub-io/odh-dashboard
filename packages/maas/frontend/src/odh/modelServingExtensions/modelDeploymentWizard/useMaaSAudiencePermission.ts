import React from 'react';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { useHostApiCore } from '@odh-dashboard/plugin-core';
import useFetch, { NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource } from '@openshift/dynamic-plugin-sdk-utils';
import { maasModelRefModel } from '~/odh/modelServingExtensions/maasModelRefModel';

export const useMaaSAudiencePermission = (
  deployment: { name: string; namespace: string } | undefined,
  isCurrentlySubscribed: boolean,
): { allowed: boolean; loaded: boolean } => {
  const { checkAccess } = useHostApiCore();
  const { name, namespace } = deployment ?? {};
  const fetchPermission = React.useCallback(async (): Promise<boolean> => {
    if (!name || !namespace) {
      throw new NotReadyError('No deployment is being edited');
    }
    const checkModelRef = (verb: 'get' | 'create' | 'update' | 'delete') =>
      checkAccess({
        group: maasModelRefModel.apiGroup,
        resource: maasModelRefModel.plural,
        subresource: '',
        name: verb === 'create' ? '' : name,
        namespace,
        verb,
      });
    if (isCurrentlySubscribed) {
      return checkModelRef('delete');
    }
    if (!(await checkModelRef('get'))) {
      return false;
    }

    // Publication updates an existing reference or creates one if it is missing.
    const exists = await k8sGetResource({
      model: maasModelRefModel,
      queryOptions: { ns: namespace, name },
    }).then(
      () => true,
      (error: unknown) => {
        if (getGenericErrorCode(error) === 404) {
          return false;
        }
        throw error;
      },
    );
    return checkModelRef(exists ? 'update' : 'create');
  }, [checkAccess, name, namespace, isCurrentlySubscribed]);
  const { data, loaded, error } = useFetch(fetchPermission, false, { initialPromisePurity: true });

  return {
    allowed: !deployment || (loaded && !error && data),
    loaded: !deployment || loaded || !!error,
  };
};
