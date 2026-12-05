import React from 'react';
import AllExternalModelsPage from '~/app/pages/external-models/AllExternalModelsPage';
import ExternalModelsAreaProviders from './ExternalModelsAreaProviders';

type ExternalModelsWrapperProps = {
  isUnifiedProjectSelectorEnabled?: boolean;
};

const ExternalModelsWrapper: React.FC<ExternalModelsWrapperProps> = ({
  isUnifiedProjectSelectorEnabled = false,
}) => (
  <ExternalModelsAreaProviders>
    <AllExternalModelsPage isUnifiedProjectSelectorEnabled={isUnifiedProjectSelectorEnabled} />
  </ExternalModelsAreaProviders>
);

export default ExternalModelsWrapper;
