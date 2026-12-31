import type { Extension } from '@openshift/dynamic-plugin-sdk';
import type { ComponentCodeRef } from '@odh-dashboard/plugin-core';
import type { ReactNode } from 'react';
import { createExtensionGuard } from '@odh-dashboard/plugin-core/extension-points';

export type DataRegistryProjectOption = {
  name: string;
  displayName: string;
  description?: string;
};

export type DataRegistryProjectsBridgeData = {
  projects: DataRegistryProjectOption[];
  loaded: boolean;
  loadError: Error | null;
};

export type DataRegistryProjectsBridgeProviderProps = {
  children: (data: DataRegistryProjectsBridgeData) => ReactNode;
};

export type DataRegistryProjectsBridgeProviderExtension = Extension<
  'data-registry.projects/bridge-provider',
  {
    component: ComponentCodeRef<DataRegistryProjectsBridgeProviderProps>;
  }
>;

export const isDataRegistryProjectsBridgeProviderExtension =
  createExtensionGuard<DataRegistryProjectsBridgeProviderExtension>(
    'data-registry.projects/bridge-provider',
  );
