import React from 'react';
import { NotificationContextProvider } from 'mod-arch-core';
import AppRoutes from '~/app/AppRoutes';
import ToastNotifications from '~/app/components/ToastNotifications';
import DataConnectHubProviders from './DataConnectHubProviders';

const ModArchWrapper: React.FC = () => (
  <DataConnectHubProviders>
    <NotificationContextProvider>
      <AppRoutes />
      <ToastNotifications />
    </NotificationContextProvider>
  </DataConnectHubProviders>
);

export default ModArchWrapper;
