type DashboardResource = {
  status?: { maasPortalUrl?: string };
};

const dashboardResource = 'dashboards.components.platform.opendatahub.io';

const readDashboard = (): Cypress.Chainable<DashboardResource> =>
  cy.exec(`oc get ${dashboardResource} -o json`).then(({ stdout }) => {
    const list = JSON.parse(stdout) as { items?: DashboardResource[] };
    if (list.items?.length !== 1) {
      throw new Error(`Expected one Dashboard resource; found ${list.items?.length ?? 0}`);
    }
    return list.items[0];
  });

/**
 * Read the URL of the already-enabled MaaS Portal without changing cluster state.
 * Callers check isMaaSPortalManaged() first; this does not read the DataScienceCluster again.
 */
export const getEnabledOpenShiftMaaSPortalUrl = (): Cypress.Chainable<string> =>
  readDashboard().then((dashboard) => {
    const portalUrl = dashboard.status?.maasPortalUrl;
    if (!portalUrl) {
      throw new Error(
        'MaaS Portal is Managed in the DataScienceCluster, but the Dashboard resource has no status.maasPortalUrl.',
      );
    }
    return cy.wrap(portalUrl);
  });
