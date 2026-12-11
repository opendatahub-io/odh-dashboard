import React from 'react';
import { useMatch } from 'react-router-dom';
import ModelsServingDiscoveryBanner from './ModelsServingDiscoveryBanner';
import { MODELS_ROUTE_PATTERN } from '../routes';

const RhaiiPageBanner: React.FC = () => {
  const modelsRoute = useMatch(MODELS_ROUTE_PATTERN);
  return modelsRoute ? <ModelsServingDiscoveryBanner /> : null;
};

export default RhaiiPageBanner;
