import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';

export const useDataRegistry = (): boolean =>
  useIsAreaAvailable(SupportedArea.PLUGIN_DATA_REGISTRY).status;
