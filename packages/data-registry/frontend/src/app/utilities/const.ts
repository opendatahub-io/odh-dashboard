import { DeploymentMode, asEnumMember } from 'mod-arch-core';

const STYLE_THEME = process.env.STYLE_THEME || 'patternfly-theme';
const DEPLOYMENT_MODE =
  asEnumMember(process.env.DEPLOYMENT_MODE, DeploymentMode) || DeploymentMode.Federated;
const DEV_MODE = process.env.APP_ENV === 'development';
const POLL_INTERVAL = process.env.POLL_INTERVAL ? parseInt(process.env.POLL_INTERVAL) : 30000;
const DEFAULT_USERNAME = process.env.DEFAULT_USERNAME || 'user@example.com';
const IMAGE_DIR = process.env.IMAGE_DIR || 'images';
const LOGO_LIGHT = process.env.LOGO || 'logo-light-theme.svg';
const MANDATORY_NAMESPACE = process.env.MANDATORY_NAMESPACE || undefined;
const URL_PREFIX = '/data-registry';
const BFF_API_VERSION = 'v1';
const COMPANY_URI = process.env.COMPANY_URI || 'oci://odh.io';
const DATA_REGISTRY_DESCRIPTION =
  'View and manage this project’s data assets. Data assets are metadata records that help users discover and understand external data. They store information like location, format, and schema, but not the data itself.';

export {
  STYLE_THEME,
  POLL_INTERVAL,
  DEV_MODE,
  DEFAULT_USERNAME,
  IMAGE_DIR,
  LOGO_LIGHT,
  URL_PREFIX,
  DEPLOYMENT_MODE,
  BFF_API_VERSION,
  MANDATORY_NAMESPACE,
  COMPANY_URI,
  DATA_REGISTRY_DESCRIPTION,
};

export const FindAdministratorOptions = [
  'The person who gave you your username, or who helped you to log in for the first time',
  'Someone in your IT department or help desk',
  'A project manager or developer',
];
