import React from 'react';
import {
  ModularArchConfig,
  DeploymentMode,
  ModularArchContextProvider,
  NotificationContextProvider,
  BrowserStorageContextProvider,
} from 'mod-arch-core';
import { URL_PREFIX } from '~/app/utilities/const';
import AppRoutes from '~/app/AppRoutes';
import GuardrailsProjectLoader from './GuardrailsProjectLoader';

const modularArchConfig: ModularArchConfig = {
  deploymentMode: DeploymentMode.Federated,
  URL_PREFIX,
  BFF_API_VERSION: 'v1',
};

// The host mounts this component at the ai-safety root (/ai-safety/*) and
// AppRoutes matches the remainder — the same route table the standalone
// App uses, so page routes are identical in both modes.
const AiSafetyGuardrailsWrapper: React.FC = () => (
  <ModularArchContextProvider config={modularArchConfig}>
    <BrowserStorageContextProvider>
      <NotificationContextProvider>
        <GuardrailsProjectLoader>
          <AppRoutes />
        </GuardrailsProjectLoader>
      </NotificationContextProvider>
    </BrowserStorageContextProvider>
  </ModularArchContextProvider>
);

export default AiSafetyGuardrailsWrapper;
