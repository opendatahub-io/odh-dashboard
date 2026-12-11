export const MODELS_PATH = '/ai-hub/models';
export const MODELS_ROUTE_PATTERN = `${MODELS_PATH}/*`;

export const DEPLOYMENTS_PATH = `${MODELS_PATH}/deployments`;
export const DEPLOYMENTS_ROUTE_PATTERN = `${DEPLOYMENTS_PATH}/:namespace?`;

export const DEPLOYMENT_WIZARD_PATH = `${DEPLOYMENTS_PATH}/deploy`;
export const DEPLOYMENT_WIZARD_ROUTE_PATTERN = `${DEPLOYMENT_WIZARD_PATH}/*`;
