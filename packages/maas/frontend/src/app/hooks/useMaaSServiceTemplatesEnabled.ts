import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import { MAAS_SERVICE_TEMPLATES } from '~/odh/odhExtensions/odhExtensions';

const useMaaSServiceTemplatesEnabled = (): boolean => {
  const [serviceTemplatesEnabled] = useFeatureFlag(MAAS_SERVICE_TEMPLATES);
  return serviceTemplatesEnabled;
};

export default useMaaSServiceTemplatesEnabled;
