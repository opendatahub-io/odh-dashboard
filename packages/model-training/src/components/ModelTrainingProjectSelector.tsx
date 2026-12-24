import * as React from 'react';

type ModelTrainingProjectSelectorProps = {
  getRedirectPath: (namespace: string) => string;
};

// The unified project selector replaced the local navigator, so this renders nothing.
const ModelTrainingProjectSelector: React.FC<ModelTrainingProjectSelectorProps> = () => null;

export default ModelTrainingProjectSelector;
