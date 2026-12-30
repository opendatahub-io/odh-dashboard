import { getContrastRatio, tooltipClasses } from '@mui/material';
import type { DashboardResource } from '@perses-dev/core';
import type { K8sCondition } from '@odh-dashboard/k8s-core';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockStatus } from '@odh-dashboard/internal/__mocks__';
import { mockDsciStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDsciStatus';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { ProjectModel, SelfSubjectAccessReviewModel } from '@odh-dashboard/internal/api/models';
import { observabilityDashboardPage } from '../../pages/observabilityDashboard';

// Minimal test fixtures following the naming pattern from packages/observability/setup
// Dashboard names: dashboard-{N}-{name} for regular, dashboard-{N}-{name}-admin for admin-only
const createMockPersesDashboard = (
  name: string,
  displayName: string,
  variables: DashboardResource['spec']['variables'] = [],
): DashboardResource => {
  const dashboard: DashboardResource = {
    kind: 'Dashboard',
    metadata: { name, project: 'opendatahub' },
    spec: {
      display: { name: displayName },
      duration: '1h',
      variables,
      panels: {},
      layouts: [],
    },
  };
  return dashboard;
};

/** TextVariable namespace stub — same shape Models (and other ns-scoped) CRs ship; transform fills StaticList. */
const namespaceVariableStub: DashboardResource['spec']['variables'] = [
  {
    kind: 'TextVariable',
    spec: {
      name: 'namespace',
      display: { name: 'Project', description: 'Filter by project' },
      value: '',
    },
  },
];

const mockClusterDashboard = createMockPersesDashboard('dashboard-0-cluster-admin', 'Cluster');
const mockModelDashboard = createMockPersesDashboard(
  'dashboard-1-model',
  'Models',
  namespaceVariableStub,
);
const mockModelAdminDashboard = createMockPersesDashboard(
  'dashboard-1-model-admin',
  'Models',
  namespaceVariableStub,
);
const mockTenancyDashboard = createMockPersesDashboard(
  'dashboard-2-tenancy',
  'Tenancy',
  namespaceVariableStub,
);

const HEALTHY_DSCI_CONDITIONS: K8sCondition[] = [
  {
    lastTransitionTime: '2023-10-20T11:45:04Z',
    type: 'MonitoringReady',
    status: 'True',
    reason: 'Ready',
    message: 'Monitoring stack is available',
  },
  {
    lastTransitionTime: '2023-10-20T11:45:04Z',
    type: 'PersesAvailable',
    status: 'True',
    reason: 'Ready',
    message: 'Perses is available',
  },
];

type InitInterceptsOptions = {
  dashboards?: DashboardResource[];
  hasClusterMetricsAccess?: boolean;
  dsciConditions?: K8sCondition[];
};

const initIntercepts = ({
  dashboards = [],
  hasClusterMetricsAccess = false,
  dsciConditions = HEALTHY_DSCI_CONDITIONS,
}: InitInterceptsOptions = {}) => {
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ observabilityDashboard: true }));

  cy.interceptOdh('GET /api/status', mockStatus({ isAllowed: true, isAdmin: false }));

  cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
    const attrs = req.body?.spec?.resourceAttributes;
    if (attrs?.group !== 'monitoring.coreos.com') {
      req.reply(
        mockSelfSubjectAccessReview({
          ...attrs,
          allowed: true,
        }),
      );
      return;
    }
    expect(attrs).to.deep.include({
      group: 'monitoring.coreos.com',
      resource: 'prometheuses',
      subresource: 'api',
      verb: 'get',
      name: 'k8s',
      namespace: 'openshift-monitoring',
    });
    req.reply(
      mockSelfSubjectAccessReview({
        group: 'monitoring.coreos.com',
        resource: 'prometheuses',
        subresource: 'api',
        verb: 'get',
        name: 'k8s',
        namespace: 'openshift-monitoring',
        allowed: hasClusterMetricsAccess,
      }),
    );
  });

  cy.interceptOdh('GET /api/dsci/status', mockDsciStatus({ conditions: dsciConditions }));

  // Models/Tenancy use a namespace variable stub — without projects, DashboardView hides them.
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([mockProjectK8sResource({ k8sName: 'test-project' })]),
  );

  // Mock the global Perses dashboards API endpoint
  cy.intercept('GET', '/perses/api/api/v1/dashboards', {
    statusCode: 200,
    body: dashboards,
  }).as('getPersesDashboards');
};

describe('Observability Dashboard', () => {
  it('should show empty state when no dashboards exist', () => {
    initIntercepts({ dashboards: [], hasClusterMetricsAccess: true });

    observabilityDashboardPage.visit();

    cy.wait('@getPersesDashboards');

    observabilityDashboardPage.shouldHaveEmptyState();
  });

  it('should hide nav and route when DSCI reports monitoring is not ready', () => {
    initIntercepts({
      dashboards: [],
      hasClusterMetricsAccess: true,
      dsciConditions: [
        {
          lastTransitionTime: '2023-10-20T11:45:04Z',
          type: 'MonitoringReady',
          status: 'False',
          reason: 'MissingOperator',
          message: 'Cluster Observability Operator must be installed.',
        },
      ],
    });

    cy.visitWithLogin('/observe-and-monitor/dashboard');
    observabilityDashboardPage.shouldHaveNotFoundPage();
  });

  it('should hide nav and route when MonitoringReady is True but PersesAvailable is False', () => {
    initIntercepts({
      dashboards: [],
      hasClusterMetricsAccess: true,
      dsciConditions: [
        {
          lastTransitionTime: '2023-10-20T11:45:04Z',
          type: 'MonitoringReady',
          status: 'True',
          reason: 'Ready',
          message: 'Monitoring stack is available',
        },
        {
          lastTransitionTime: '2023-10-20T11:45:04Z',
          type: 'PersesAvailable',
          status: 'False',
          reason: 'PersesCRDNotFoundReason',
          message: 'Perses CRD not found in cluster.',
        },
      ],
    });

    cy.visitWithLogin('/observe-and-monitor/dashboard');
    observabilityDashboardPage.shouldHaveNotFoundPage();
  });

  it('should show a load error when the Perses dashboards API is unreachable', () => {
    initIntercepts({ hasClusterMetricsAccess: true });

    cy.intercept('GET', '/perses/api/api/v1/dashboards', {
      statusCode: 503,
      body: 'Service Unavailable',
    }).as('getPersesDashboards');

    observabilityDashboardPage.visit();

    cy.wait('@getPersesDashboards');

    observabilityDashboardPage.shouldHavePersesLoadError();
  });

  it('should show all dashboard tabs when user has cluster metrics access', () => {
    initIntercepts({
      dashboards: [mockClusterDashboard, mockModelDashboard, mockTenancyDashboard],
      hasClusterMetricsAccess: true,
    });

    observabilityDashboardPage.visit();

    observabilityDashboardPage.shouldHaveTab('Cluster');
    observabilityDashboardPage.shouldHaveTab('Models');
    observabilityDashboardPage.shouldHaveTab('Tenancy');
    observabilityDashboardPage.shouldHaveTabCount(3);
  });

  it('should keep the tooltip for a truncated panel title readable in dark mode', () => {
    const title = 'Total token usage across all model endpoints over the selected time range';
    const dashboard = createMockPersesDashboard('dashboard-0-cluster-admin', 'Cluster');
    dashboard.spec.panels = {
      usage: {
        kind: 'Panel',
        spec: {
          display: { name: title },
          plugin: { kind: 'StatChart', spec: {} },
        },
      },
    };
    dashboard.spec.layouts = [
      {
        kind: 'Grid',
        spec: {
          items: [{ x: 0, y: 0, width: 6, height: 4, content: { $ref: '#/spec/panels/usage' } }],
        },
      },
    ];

    initIntercepts({ dashboards: [dashboard], hasClusterMetricsAccess: true });
    cy.intercept('GET', '/perses/api/api/v1/plugins', [
      { metadata: { name: 'StatChart' }, spec: { plugins: [] } },
    ]);
    cy.on('window:before:load', ({ localStorage }) => {
      localStorage.setItem('odh.dashboard.ui.colorScheme', JSON.stringify('dark'));
      localStorage.setItem('odh.dashboard.ui.contrastMode', JSON.stringify('default'));
    });

    observabilityDashboardPage.visit();

    cy.wait('@getPersesDashboards');
    cy.document().its('documentElement').should('have.class', 'pf-v6-theme-dark');
    observabilityDashboardPage
      .findPanelTitle(title)
      .should(($title) => {
        expect($title[0].scrollWidth).to.be.greaterThan($title[0].clientWidth);
      })
      .trigger('mouseover');
    observabilityDashboardPage
      .findTooltip()
      .should('be.visible')
      .and('have.text', title)
      .find(`.${tooltipClasses.tooltip}`)
      .should(($tooltip) => {
        const ratio = getContrastRatio($tooltip.css('color'), $tooltip.css('background-color'));
        expect(ratio, 'WCAG AA contrast for normal text').to.be.at.least(4.5);
      });
  });

  it('should show model and tenancy dashboard tabs when user does not have cluster metrics access', () => {
    initIntercepts({
      dashboards: [mockClusterDashboard, mockModelDashboard, mockTenancyDashboard],
      hasClusterMetricsAccess: false,
    });

    observabilityDashboardPage.visit();

    observabilityDashboardPage.shouldHaveTab('Models');
    observabilityDashboardPage.shouldHaveTab('Tenancy');
    observabilityDashboardPage.shouldHaveTabCount(2);
  });

  it('should prefer model-admin over model when user has cluster metrics access', () => {
    initIntercepts({
      dashboards: [mockModelDashboard, mockModelAdminDashboard, mockTenancyDashboard],
      hasClusterMetricsAccess: true,
    });

    observabilityDashboardPage.visit();

    // Dedup to one Models tab; selecting it writes the admin CR name into the URL.
    observabilityDashboardPage.shouldHaveTab('Models');
    observabilityDashboardPage.shouldHaveTab('Tenancy');
    observabilityDashboardPage.shouldHaveTabCount(2);
    observabilityDashboardPage.findTab('Models').click();
    cy.location('search').should('include', 'dashboard=dashboard-1-model-admin');
  });

  it('should use non-admin model when user lacks cluster metrics access even if admin CR exists', () => {
    initIntercepts({
      dashboards: [mockModelDashboard, mockModelAdminDashboard, mockTenancyDashboard],
      hasClusterMetricsAccess: false,
    });

    observabilityDashboardPage.visit();

    observabilityDashboardPage.shouldHaveTab('Models');
    observabilityDashboardPage.shouldHaveTabCount(2);
    observabilityDashboardPage.findTab('Models').click();
    cy.location('search').should('include', 'dashboard=dashboard-1-model');
    cy.location('search').should('not.include', 'dashboard=dashboard-1-model-admin');
  });
});
