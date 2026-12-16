import { createDistribution } from '@odh-dashboard/base-distribution';
import extensions, { featureFlags } from './distribution-extensions';
import K8sSdkProvider from './context/K8sSdkProvider';
import RhaiiAppProvider from './context/RhaiiAppProvider';

createDistribution({
  extensions,
  featureFlags,
  AppWrapper: RhaiiAppProvider,
  PluginStoreWrapper: K8sSdkProvider,
});
