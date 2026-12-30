/**
 * Pure helpers that decide whether testMaaSPortal.cy.ts can sign in through the realm the
 * pipeline set on the default AITenant. They do not call Cypress or oc, so unit tests can
 * check them on their own.
 */

import { isMaaSPortalUrl } from './maasPortalUrl';

/** Client Secret in the tenant namespace. It exists only where the realm was set up. */
export const MAAS_PORTAL_REALM_MARKER = 'maas-portal-e2e-oidc';

const realmPath = '/realms/openshift-ai-maas-portal';

export type MaaSPortalKeycloak = {
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  adminUser: { username: string; password: string };
  portalUser: { username: string; password: string };
};

type UserVariables = { USERNAME?: string; PASSWORD?: string };

/** MAAS_PORTAL_KEYCLOAK in the test variables. */
export type MaaSPortalKeycloakVariables = {
  ISSUER_URL?: string;
  CLIENT_ID?: string;
  CLIENT_SECRET?: string;
  ADMIN_USER?: UserVariables;
  PORTAL_USER?: UserVariables;
};

export type PortalTenant = {
  metadata: { generation?: number };
  spec?: { oidc?: { issuerUrl?: string } };
  status?: {
    tenantNamespace?: string;
    gatewayRef?: { name?: string; namespace?: string };
    conditions?: { type: string; status: string; observedGeneration?: number }[];
    consumerPortal?: { authMode?: string; url?: string };
  };
};

export type ExistingKeycloakDecision =
  | { skipReason: string }
  | { portalUrl: string; keycloak: MaaSPortalKeycloak };

const readKeycloakVariables = (
  variables: MaaSPortalKeycloakVariables | undefined,
  problems: string[],
): MaaSPortalKeycloak => {
  const required = (value: string | undefined, name: string): string => {
    if (!value?.trim()) {
      problems.push(`the test variable MAAS_PORTAL_KEYCLOAK.${name} is missing`);
      return '';
    }
    return value;
  };
  return {
    issuerUrl: required(variables?.ISSUER_URL, 'ISSUER_URL'),
    clientId: required(variables?.CLIENT_ID, 'CLIENT_ID'),
    clientSecret: required(variables?.CLIENT_SECRET, 'CLIENT_SECRET'),
    adminUser: {
      username: required(variables?.ADMIN_USER?.USERNAME, 'ADMIN_USER.USERNAME'),
      password: required(variables?.ADMIN_USER?.PASSWORD, 'ADMIN_USER.PASSWORD'),
    },
    portalUser: {
      username: required(variables?.PORTAL_USER?.USERNAME, 'PORTAL_USER.USERNAME'),
      password: required(variables?.PORTAL_USER?.PASSWORD, 'PORTAL_USER.PASSWORD'),
    },
  };
};

/**
 * The cleanup sends a bearer token to the origin of this URL, so it must be exactly
 * `https://<host in the ingress domain>/maas-portal/...`, without user, port, query or hash.
 */
const isPortalUrlInDomain = (portalUrl: string, ingressDomain: string): boolean => {
  try {
    const { hostname, pathname } = new URL(portalUrl);
    return (
      portalUrl === `https://${hostname}${pathname}` &&
      hostname.endsWith(`.${ingressDomain}`) &&
      isMaaSPortalUrl(portalUrl)
    );
  } catch {
    return false;
  }
};

/**
 * Skip where the realm was never set up, and throw where it was set up but does not work.
 * Messages name the wrong field, never its value: the issuer holds the Keycloak hostname.
 * The ingress domain is read only after the skip decision, so that read cannot fail a skipped cluster.
 */
export const decideExistingKeycloak = (
  tenant: PortalTenant | null,
  clientSecretExists: boolean,
  variables: MaaSPortalKeycloakVariables | undefined,
  readIngressDomain: () => string,
): ExistingKeycloakDecision => {
  if (!tenant) {
    return { skipReason: 'The cluster has no default MaaS AITenant.' };
  }
  // The client Secret is in this namespace, so without it nothing was looked up.
  if (!tenant.status?.tenantNamespace) {
    throw new Error(
      'The default MaaS AITenant has no status.tenantNamespace, so the MaaS Portal setup cannot be checked.',
    );
  }

  const issuerUrl = tenant.spec?.oidc?.issuerUrl ?? '';
  const usesOurRealm = issuerUrl.endsWith(realmPath);
  if (!clientSecretExists && !usesOurRealm) {
    return {
      skipReason: `The MaaS Portal is not set up for our Keycloak realm: Secret ${MAAS_PORTAL_REALM_MARKER} does not exist and the AITenant does not use the realm.`,
    };
  }

  const problems: string[] = [];
  const keycloak = readKeycloakVariables(variables, problems);
  if (!clientSecretExists) {
    problems.push(`Secret ${MAAS_PORTAL_REALM_MARKER} does not exist in the tenant namespace`);
  }
  if (!usesOurRealm) {
    problems.push('spec.oidc.issuerUrl of the AITenant is not our realm');
  } else if (keycloak.issuerUrl && keycloak.issuerUrl !== issuerUrl) {
    problems.push('spec.oidc.issuerUrl of the AITenant differs from the test variables');
  }
  for (const type of ['OIDCReady', 'ConsumerPortalProxyReady']) {
    const condition = tenant.status.conditions?.find((item) => item.type === type);
    if (
      condition?.status !== 'True' ||
      condition.observedGeneration !== tenant.metadata.generation
    ) {
      problems.push(`condition ${type} of the AITenant is not True for its current generation`);
    }
  }
  if (tenant.status.consumerPortal?.authMode !== 'OIDC') {
    problems.push('status.consumerPortal.authMode of the AITenant is not OIDC');
  }
  const portalUrl = tenant.status.consumerPortal?.url ?? '';
  const ingressDomain = readIngressDomain();
  if (!ingressDomain) {
    problems.push('spec.domain of the cluster Ingress config is empty');
  } else if (!isPortalUrlInDomain(portalUrl, ingressDomain)) {
    problems.push(
      'status.consumerPortal.url of the AITenant is not an HTTPS MaaS Portal URL in the cluster ingress domain',
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `The MaaS Portal is set up for our Keycloak realm, but it is broken: ${problems.join('; ')}.`,
    );
  }
  return { portalUrl, keycloak };
};
