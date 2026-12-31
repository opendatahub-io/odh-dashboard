import React from 'react';
import {
  BrowserStorageContextProvider,
  DeploymentMode,
  ModularArchContextProvider,
  type ModularArchConfig,
} from 'mod-arch-core';
import { URL_PREFIX } from '~/app/utilities/const';

const modularArchConfig: ModularArchConfig = {
  deploymentMode: DeploymentMode.Federated,
  URL_PREFIX,
  BFF_API_VERSION: 'v1',
};

const DataConnectHubProviders: React.FC<React.PropsWithChildren> = ({ children }) => (
  <ModularArchContextProvider config={modularArchConfig}>
    <BrowserStorageContextProvider>{children}</BrowserStorageContextProvider>
  </ModularArchContextProvider>
);

export default DataConnectHubProviders;
