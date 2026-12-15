import { describe, expect as assert, it } from '@jest/globals';
import {
  MAAS_PORTAL_ONLY_LANE_MARKER,
  buildMaaSPortalRestorePatch,
  getLaneMarkerError,
  parseApplicationsNamespace,
  type MaaSPortalDscSnapshot,
} from '../maasPortalOnlyDsc';

const namespaceError =
  'APPLICATIONS_NAMESPACE must be a valid Kubernetes namespace without surrounding whitespace';

describe('parseApplicationsNamespace', () => {
  it.each(['redhat-ods-applications', 'opendatahub', 'a', '0ns', 'a'.repeat(63)])(
    'accepts %p',
    (value) => {
      assert(parseApplicationsNamespace(value)).toBe(value);
    },
  );

  it.each([
    undefined,
    null,
    42,
    ['redhat-ods-applications'],
    '',
    ' redhat-ods-applications',
    'redhat-ods-applications ',
    'Redhat-ods-applications',
    'redhat_ods_applications',
    '-ns',
    'ns-',
    'a'.repeat(64),
    'ns;rm -rf',
  ])('rejects %p', (value) => {
    assert(() => parseApplicationsNamespace(value)).toThrow(namespaceError);
  });
});

describe('getLaneMarkerError', () => {
  it('returns null when the marker ConfigMap exists', () => {
    assert(
      getLaneMarkerError(
        { exitCode: 0, stdout: `configmap/${MAAS_PORTAL_ONLY_LANE_MARKER}\n`, stderr: '' },
        'redhat-ods-applications',
      ),
    ).toBeNull();
  });

  it('refuses with the marker, namespace, oc message and README pointer when it is missing', () => {
    const error = getLaneMarkerError(
      {
        exitCode: 1,
        stdout: '',
        stderr: `Error from server (NotFound): configmaps "${MAAS_PORTAL_ONLY_LANE_MARKER}" not found\n`,
      },
      'redhat-ods-applications',
    );
    assert(error).toBe(
      `ENABLE_MAAS_PORTAL_ONLY_E2E is set, but ConfigMap maas-portal-only-e2e-lane was not found in redhat-ods-applications (Error from server (NotFound): configmaps "maas-portal-only-e2e-lane" not found). This spec switches the whole cluster to portal-only, so it runs only on a cluster marked as a dedicated portal-only lane; see "MaaS Portal portal-only E2E prerequisites" in packages/cypress/cypress/tests/e2e/README.md.`,
    );
  });

  it('refuses on any other oc failure and falls back to stdout', () => {
    const error = getLaneMarkerError(
      { exitCode: 1, stdout: 'Unable to connect to the server: i/o timeout', stderr: '' },
      'opendatahub',
    );
    assert(error).toContain('was not found in opendatahub (Unable to connect to the server');
  });
});

describe('buildMaaSPortalRestorePatch', () => {
  const dashboardOf = (snapshot: MaaSPortalDscSnapshot) =>
    buildMaaSPortalRestorePatch(snapshot).spec.components.dashboard;

  it('restores a set standard state and removes a maasPortal the snapshot did not have', () => {
    assert(
      buildMaaSPortalRestorePatch({ name: 'default-dsc', standardManagementState: 'Managed' }),
    ).toEqual({
      spec: {
        components: {
          dashboard: { standard: { managementState: 'Managed' }, maasPortal: null },
        },
      },
    });
  });

  it('clears the standard state when the snapshot had none', () => {
    assert(dashboardOf({ name: 'default-dsc' }).standard).toEqual({ managementState: null });
  });

  it('clears the managementState of a maasPortal captured without one', () => {
    assert(
      dashboardOf({ name: 'default-dsc', standardManagementState: 'Managed', maasPortal: {} })
        .maasPortal,
    ).toEqual({ managementState: null });
  });

  it.each(['Managed', 'Removed'])('puts back a captured maasPortal state of %s', (state) => {
    assert(
      dashboardOf({
        name: 'default-dsc',
        standardManagementState: 'Managed',
        maasPortal: { managementState: state },
      }).maasPortal,
    ).toEqual({ managementState: state });
  });

  it('keeps the other captured maasPortal fields', () => {
    const maasPortal = { managementState: 'Managed', replicas: 2, config: { theme: 'dark' } };
    assert(
      dashboardOf({ name: 'default-dsc', standardManagementState: 'Removed', maasPortal })
        .maasPortal,
    ).toEqual(maasPortal);
  });

  it('keeps the other captured maasPortal fields when managementState was absent', () => {
    assert(dashboardOf({ name: 'default-dsc', maasPortal: { replicas: 2 } }).maasPortal).toEqual({
      managementState: null,
      replicas: 2,
    });
  });

  it('does not change the snapshot', () => {
    const snapshot: MaaSPortalDscSnapshot = {
      name: 'default-dsc',
      namespace: 'opendatahub',
      standardManagementState: 'Managed',
      maasPortal: { replicas: 2 },
    };
    const before = JSON.parse(JSON.stringify(snapshot));
    buildMaaSPortalRestorePatch(snapshot);
    assert(snapshot).toEqual(before);
  });
});
