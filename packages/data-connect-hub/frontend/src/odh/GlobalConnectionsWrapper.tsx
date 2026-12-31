import React from 'react';
import GlobalConnectionsPage from '~/app/pages/GlobalConnectionsPage';
import DataConnectHubProviders from './DataConnectHubProviders';

const GlobalConnectionsWrapper: React.FC = () => (
  <DataConnectHubProviders>
    <GlobalConnectionsPage />
  </DataConnectHubProviders>
);

export default GlobalConnectionsWrapper;
