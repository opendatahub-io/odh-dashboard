import * as React from 'react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import { mergeRequestInit, type K8sAPIOptions } from '@odh-dashboard/k8s-core';
import type { ProjectSectionType } from '@odh-dashboard/model-serving/shared/wizard-fields';
import type { WizardField } from '@odh-dashboard/model-serving/shared/types/form-data';
import useFetch, { NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';

export const MAAS_GATEWAYS_FIELD_ID = 'maas/gateways';

export type MaaSGateway = {
  name: string;
  namespace: string;
  maas: boolean;
};

export type MaaSGatewayFieldData = MaaSGateway[];
export type MaaSGatewayFieldType = WizardField<
  MaaSGatewayFieldData,
  MaaSGatewayFieldData,
  MaaSGatewayDependencies
>;

type MaaSGatewayDependencies = {
  project?: ProjectSectionType;
};

const EMPTY_GATEWAYS: MaaSGateway[] = [];

export const isMaaSGateway = (value: unknown): value is MaaSGateway =>
  !!value &&
  typeof value === 'object' &&
  'name' in value &&
  typeof value.name === 'string' &&
  'namespace' in value &&
  typeof value.namespace === 'string' &&
  'maas' in value &&
  typeof value.maas === 'boolean';

const useMaaSGatewayOptions = (
  dependencies?: MaaSGatewayDependencies,
): { data: MaaSGateway[]; loaded: boolean; loadError?: Error } => {
  const [enabled] = useFeatureFlag('maasMultiTenancy');
  const namespace = dependencies?.project?.projectName;
  const load = React.useCallback(
    async (opts: K8sAPIOptions): Promise<MaaSGateway[]> => {
      if (enabled !== true) {
        return EMPTY_GATEWAYS;
      }
      if (!namespace) {
        throw new NotReadyError('Namespace is required for MaaS gateway discovery');
      }

      const response = await fetch(
        `/maas/api/v1/gateways?${new URLSearchParams({ namespace }).toString()}`,
        mergeRequestInit(opts, { method: 'GET' }),
      );
      if (!response.ok) {
        throw new Error('MaaS gateway discovery failed.');
      }

      const body: unknown = await response.json();
      if (
        !body ||
        typeof body !== 'object' ||
        !('gateways' in body) ||
        !Array.isArray(body.gateways) ||
        !body.gateways.every(isMaaSGateway)
      ) {
        throw new Error('Invalid response from MaaS gateway discovery API.');
      }
      return body.gateways;
    },
    [enabled, namespace],
  );

  const { data, loaded, error } = useFetch(load, EMPTY_GATEWAYS, {
    initialPromisePurity: true,
  });
  return { data, loaded: loaded || !!error, loadError: error };
};

export const MaaSGatewayField: React.FC = () => null;

export const MaaSGatewayFieldWizardField: MaaSGatewayFieldType = {
  id: MAAS_GATEWAYS_FIELD_ID,
  type: 'addition' as const,
  isActive: () => true,
  reducerFunctions: {
    setFieldData: (value: MaaSGatewayFieldData): MaaSGatewayFieldData => value,
    getInitialFieldData: (
      existingValue?: MaaSGatewayFieldData,
      externalData?: MaaSGatewayFieldData,
    ): MaaSGatewayFieldData => existingValue ?? externalData ?? EMPTY_GATEWAYS,
    resolveDependencies: (formData: { project?: ProjectSectionType }): MaaSGatewayDependencies => ({
      project: formData.project,
    }),
  },
  externalDataHook: useMaaSGatewayOptions,
  component: MaaSGatewayField,
};
