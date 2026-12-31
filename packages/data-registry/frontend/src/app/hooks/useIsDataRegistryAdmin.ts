import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';

const useIsDataRegistryAdmin = (): boolean => {
  const [isAdmin] = useFeatureFlag('ADMIN_USER');
  return isAdmin;
};

export default useIsDataRegistryAdmin;
