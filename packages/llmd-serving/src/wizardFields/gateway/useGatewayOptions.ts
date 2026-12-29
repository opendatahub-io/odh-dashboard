import * as React from 'react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import type { K8sAPIOptions } from '@odh-dashboard/k8s-core';
import useFetch, {
  NotReadyError,
  type FetchStateObject,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { getGatewayOptions, type GatewayOption } from '../../api/gatewayDiscovery';

const EMPTY_GATEWAYS: GatewayOption[] = [];

export const useGetGatewayOptions = (namespace?: string): FetchStateObject<GatewayOption[]> => {
  const [maasMultiTenancyEnabled] = useFeatureFlag('maasMultiTenancy');
  const load = React.useCallback(
    (opts: K8sAPIOptions) => {
      if (!namespace) {
        return Promise.reject(new NotReadyError('Namespace is required'));
      }
      return getGatewayOptions(namespace, opts, maasMultiTenancyEnabled === true);
    },
    [namespace, maasMultiTenancyEnabled],
  );
  return useFetch(load, EMPTY_GATEWAYS, { initialPromisePurity: true });
};
