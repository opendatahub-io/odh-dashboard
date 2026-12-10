/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck - Overlay file copied into the starter repo where path aliases are configured.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter as Router } from 'react-router-dom';
import {
  BrowserStorageContextProvider,
  NotificationContextProvider,
  ModularArchContextProvider,
  ModularArchConfig,
} from 'mod-arch-core';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import type { HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import {
  BFF_API_VERSION,
  DEPLOYMENT_MODE,
  MANDATORY_NAMESPACE,
  URL_PREFIX,
} from '~/app/utilities/const';
import { accessReview } from '~/app/api/guardrails';
import App from '~/app/App';

// Standalone mode has no host dashboard to provide host-api services — the
// module runs against its own BFF only. Federated mode (the deployed
// configuration) never executes this bootstrap: the host renders the
// module's remotes inside its own HostApiProvider, where useAccessReview
// receives the host's real checkAccess. Following the host dashboard's own
// pattern (its permission checks are real SSAR calls through its backend),
// the standalone provider reviews through the module BFF's access-review
// endpoint with the requester's identity — never an unconditional allow.
// Cypress intercepts the endpoint (allowed: true by default), the same way
// the host's tests intercept selfsubjectaccessreviews.
const standaloneHostApi: HostApiCoreServices = {
  dashboardNamespace: '',
  checkAccess: (attributes: Required<AccessReviewResourceAttributes>) =>
    accessReview('', {
      verb: attributes.verb,
      group: attributes.group,
      resource: attributes.resource,
      namespace: attributes.namespace,
      name: attributes.name,
    })({}).catch(() => false),
  fetchDashboardConfig: () =>
    Promise.reject(new Error('dashboard config is unavailable in standalone mode')),
  fetchClusterSettings: () =>
    Promise.reject(new Error('cluster settings are unavailable in standalone mode')),
  updateClusterSettings: () =>
    Promise.reject(new Error('cluster settings are unavailable in standalone mode')),
};

const root = ReactDOM.createRoot(document.getElementById('root')!);

const modularArchConfig: ModularArchConfig = {
  deploymentMode: DEPLOYMENT_MODE,
  URL_PREFIX,
  BFF_API_VERSION,
  mandatoryNamespace: MANDATORY_NAMESPACE,
};

root.render(
  <React.StrictMode>
    <Router>
      <ModularArchContextProvider config={modularArchConfig}>
        <HostApiCoreContext.Provider value={standaloneHostApi}>
          <BrowserStorageContextProvider>
            <NotificationContextProvider>
              <App />
            </NotificationContextProvider>
          </BrowserStorageContextProvider>
        </HostApiCoreContext.Provider>
      </ModularArchContextProvider>
    </Router>
  </React.StrictMode>,
);
