/**
 * Pure helpers for the portal-only DSC switch in utils/oc_commands/dsc.ts. They do not call
 * Cypress, so unit tests can check them on their own.
 */

type OcResult = { exitCode: number; stdout: string; stderr: string };

export type MaaSPortalDscSnapshot = {
  name: string;
  namespace?: string;
  standardManagementState?: string;
  maasPortal?: Record<string, unknown>;
};

export type MaaSPortalRestorePatch = {
  spec: {
    components: {
      dashboard: {
        standard: { managementState: string | null };
        maasPortal: Record<string, unknown> | null;
      };
    };
  };
};

/**
 * Name of the ConfigMap, in the applications namespace, that marks a cluster as a
 * dedicated portal-only E2E lane. Only the lane setup or a person creates it on purpose.
 */
export const MAAS_PORTAL_ONLY_LANE_MARKER = 'maas-portal-only-e2e-lane';

export const parseApplicationsNamespace = (applicationsNamespace: unknown): string => {
  if (
    typeof applicationsNamespace !== 'string' ||
    applicationsNamespace !== applicationsNamespace.trim() ||
    applicationsNamespace.length > 63 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(applicationsNamespace)
  ) {
    throw new Error(
      'APPLICATIONS_NAMESPACE must be a valid Kubernetes namespace without surrounding whitespace',
    );
  }
  return applicationsNamespace;
};

export const getLaneMarkerError = (
  result: OcResult,
  applicationsNamespace: string,
): string | null =>
  result.exitCode === 0
    ? null
    : `ENABLE_MAAS_PORTAL_ONLY_E2E is set, but ConfigMap ${MAAS_PORTAL_ONLY_LANE_MARKER} was not found in ${applicationsNamespace} (${(
        result.stderr || result.stdout
      ).trim()}). This spec switches the whole cluster to portal-only, so it runs only on a cluster marked as a dedicated portal-only lane; see "MaaS Portal portal-only E2E prerequisites" in packages/cypress/cypress/tests/e2e/README.md.`;

export const buildMaaSPortalRestorePatch = (
  snapshot: MaaSPortalDscSnapshot,
): MaaSPortalRestorePatch => {
  const standardState = snapshot.standardManagementState;
  return {
    spec: {
      components: {
        dashboard: {
          standard: { managementState: standardState ?? null },
          // A merge patch keeps fields it does not name, so clear a managementState the
          // captured maasPortal did not have instead of leaving the switch's Managed.
          maasPortal: snapshot.maasPortal
            ? { managementState: null, ...snapshot.maasPortal }
            : null,
        },
      },
    },
  };
};
