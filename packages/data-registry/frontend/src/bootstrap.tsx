/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck - Overlay file copied into the starter repo where path aliases are configured.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import { ExtensibilityContextProvider } from '@odh-dashboard/plugin-core/extensibility';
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

// Standalone mode has no host-provided administrator identity.
const standaloneFeatureFlags = { ADMIN_USER: false };

root.render(
  <React.StrictMode>
    {/* Standalone mode has no hosted shell, so provide its plugin store. */}
    <ExtensibilityContextProvider initialFeatureFlags={standaloneFeatureFlags}>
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
    </ExtensibilityContextProvider>
  </React.StrictMode>,
);
