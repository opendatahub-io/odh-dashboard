import React from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import CreateExternalModelPage from '~/app/pages/external-models/CreateExternalModelPage';
import ExternalModelsAreaProviders from './ExternalModelsAreaProviders';

const ExternalModelsCreateWrapper: React.FC = () => <ExternalModelsCreateWrapperContent />;

const ExternalModelsCreateWrapperContent: React.FC = () => {
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  return (
    <ExternalModelsAreaProviders>
      <CreateExternalModelPage isUnifiedProjectSelectorEnabled={isUnifiedProjectSelectorEnabled} />
    </ExternalModelsAreaProviders>
  );
};

export default ExternalModelsCreateWrapper;
