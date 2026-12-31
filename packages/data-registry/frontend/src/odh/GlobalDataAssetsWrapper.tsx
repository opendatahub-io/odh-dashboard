import React from 'react';
import { Route, Routes } from 'react-router-dom';
import {
  ModularArchConfig,
  DeploymentMode,
  ModularArchContextProvider,
  NotificationContextProvider,
  BrowserStorageContextProvider,
} from 'mod-arch-core';
import { URL_PREFIX } from '~/app/utilities/const';
import GlobalAssetDetailPage from '~/app/pages/GlobalAssetDetailPage';
import GlobalDataAssetsPage from '~/app/pages/GlobalDataAssetsPage';

const modularArchConfig: ModularArchConfig = {
  deploymentMode: DeploymentMode.Federated,
  URL_PREFIX,
  BFF_API_VERSION: 'v1',
};

const GlobalDataAssetsWrapper: React.FC = () => (
  <ModularArchContextProvider config={modularArchConfig}>
    <BrowserStorageContextProvider>
      <NotificationContextProvider>
        <Routes>
          <Route path="assets/:assetType/:collection/:name" element={<GlobalAssetDetailPage />} />
          <Route path="*" element={<GlobalDataAssetsPage />} />
        </Routes>
      </NotificationContextProvider>
    </BrowserStorageContextProvider>
  </ModularArchContextProvider>
);

export default GlobalDataAssetsWrapper;
