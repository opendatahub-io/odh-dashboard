/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck - Overlay file copied into the starter repo where path aliases are configured.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import { BrowserRouter as Router } from 'react-router-dom';
import {
  BrowserStorageContextProvider,
  NotificationContextProvider,
  ModularArchContextProvider,
  ModularArchConfig,
} from 'mod-arch-core';
import {
  BFF_API_VERSION,
  DEPLOYMENT_MODE,
  MANDATORY_NAMESPACE,
  URL_PREFIX,
} from '~/app/utilities/const';
import App from '~/app/App';

const root = ReactDOM.createRoot(document.getElementById('root')!);

const modularArchConfig: ModularArchConfig = {
  deploymentMode: DEPLOYMENT_MODE,
  URL_PREFIX,
  BFF_API_VERSION,
  mandatoryNamespace: MANDATORY_NAMESPACE,
};

const notAvailable = (name: string) => () =>
  Promise.reject(new Error(`Standalone HostApiCore: ${name} is not available`));

const standaloneHostApiCore = {
  dashboardNamespace: '',
  checkAccess: async () => true,
  fetchDashboardConfig: notAvailable('fetchDashboardConfig'),
  fetchClusterSettings: notAvailable('fetchClusterSettings'),
  updateClusterSettings: notAvailable('updateClusterSettings'),
};

root.render(
  <React.StrictMode>
    <HostApiCoreContext.Provider value={standaloneHostApiCore}>
      <NoopAnalyticsTrackingProvider>
        <Router>
          <ModularArchContextProvider config={modularArchConfig}>
            <BrowserStorageContextProvider>
              <NotificationContextProvider>
                <App />
              </NotificationContextProvider>
            </BrowserStorageContextProvider>
          </ModularArchContextProvider>
        </Router>
      </NoopAnalyticsTrackingProvider>
    </HostApiCoreContext.Provider>
  </React.StrictMode>,
);
