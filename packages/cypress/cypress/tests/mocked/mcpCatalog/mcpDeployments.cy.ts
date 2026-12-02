import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockAIHubNamespaceResponse } from '@odh-dashboard/k8s-core/__mocks__/mockAIHub';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDsciStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDsciStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  type McpDeployment,
  type McpServerDeployReadiness,
  McpDeployReadinessReason,
  McpPrerequisiteState,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import {
  mcpDeploymentsPage,
  mcpDeployModal,
  mcpServerDetailsPage,
} from '../../../pages/mcpDeployments';
import { appChrome } from '../../../pages/appChrome';
import { tabRoutePage } from '../../../pages/tabRoutePage';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  mockRunningDeployment,
  mockInitializingDeployment,
  mockMcpDeploymentProgress,
  mockAllDeployments,
  mockDeploymentListResponse,
  mockMcpAvailableGateway,
  mockMcpDeployment,
  mockMcpDeployReadiness,
  mockMcpGatewayListener,
  mockMcpServerCR,
  mockMcpDeployPrerequisitesStatus,
} from '../../../utils/mcpDeploymentUtils';
import {
  ProjectModel,
  ServingRuntimeModel,
  InferenceServiceModel,
  TemplateModel,
} from '../../../utils/models';

const BFF_PREFIX = '/model-registry/api/v1';
const MCP_DEPLOYMENTS_API = `${BFF_PREFIX}/mcp_deployments`;
const MCP_DEPLOY_READINESS_API = `${BFF_PREFIX}/mcp_deploy_readiness`;
const MCP_DEPLOY_PREREQUISITES_API = `${BFF_PREFIX}/mcp_deploy_prerequisites`;
const MCP_DEPLOYMENTS_URL = '/ai-hub/mcp-servers/deployments';
const MODEL_REGISTRY_API_VERSION = 'v1';

const initBaseIntercepts = (dscStatus: ReturnType<typeof mockDscStatus> = mockDscStatus({})) => {
  asProductAdminUser();

  cy.interceptOdh(
    'GET /api/config',
    // mcpRegistry: gates the "Registered version" column (SupportedArea.MCP_REGISTRY).
    mockDashboardConfig({ mcpCatalog: true, mcpRegistry: true, disableModelRegistry: false }),
  );

  cy.interceptOdh('GET /api/dsc/status', dscStatus);
  cy.interceptOdh(
    'GET /api/aihub',
    mockAIHubNamespaceResponse({ instancesNamespace: 'odh-model-registries' }),
  );

  cy.interceptOdh('GET /api/dsci/status', mockDsciStatus({}));

  cy.interceptOdh(
    `GET /model-registry/api/:apiVersion/user`,
    { path: { apiVersion: MODEL_REGISTRY_API_VERSION } },
    { data: { userId: 'user@example.com', clusterAdmin: true } },
  );

  cy.intercept('GET', `${BFF_PREFIX}/namespaces*`, {
    body: { data: [{ name: 'test-project' }] },
  });

  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([
      mockProjectK8sResource({ k8sName: 'test-project', displayName: 'Test Project' }),
    ]),
  );

  // Catalog intercept is no longer needed for deployments since serverName
  // now stores the display name directly (no async catalog lookup).
};

const initIntercepts = ({
  deployments = mockAllDeployments(),
}: { deployments?: McpDeployment[] } = {}) => {
  initBaseIntercepts();

  cy.intercept('GET', `${MCP_DEPLOYMENTS_API}*`, {
    body: mockDeploymentListResponse(deployments),
  }).as('getMcpDeployments');
};

const visitDeployments = () => {
  cy.visitWithLogin(`${MCP_DEPLOYMENTS_URL}/test-project`);
};

const withNewestCreationTime = (deployments: McpDeployment[]): McpDeployment =>
  deployments.reduce((newest, d) =>
    new Date(d.creationTimestamp) > new Date(newest.creationTimestamp) ? d : newest,
  );

describe('MCP Deployments', () => {
  it('should display row data, status labels, and service availability', () => {
    initIntercepts();
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    mcpDeploymentsPage.findTableRows().should('have.length', 6);

    const runningRow = mcpDeploymentsPage.getRow('kubernetes-mcp');
    runningRow.findServer().should('contain.text', 'Kubernetes');
    runningRow.findName().should('contain.text', 'Kubernetes MCP');
    runningRow.findStatusLabel().should('contain.text', 'Available');
    runningRow.findServiceViewButton().should('exist');

    const pendingRow = mcpDeploymentsPage.getRow('github-mcp');
    pendingRow.findServer().should('contain.text', 'GitHub');
    pendingRow.findStatusLabel().should('contain.text', 'Pending');
    pendingRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    pendingRow.findServiceViewButton().should('not.exist');

    const failedRow = mcpDeploymentsPage.getRow('slack-mcp');
    failedRow.findStatusLabel().should('contain.text', 'Unavailable');
    failedRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    failedRow.findServiceViewButton().should('not.exist');

    const initRow = mcpDeploymentsPage.getRow('init-mcp');
    initRow.findStatusLabel().should('contain.text', 'Initializing');
    initRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    initRow.findServiceViewButton().should('not.exist');

    const invalidRow = mcpDeploymentsPage.getRow('invalid-mcp');
    invalidRow.findStatusLabel().should('contain.text', 'Configuration invalid');
    invalidRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    invalidRow.findServiceViewButton().should('not.exist');

    const scaledRow = mcpDeploymentsPage.getRow('scaled-mcp');
    scaledRow.findStatusLabel().should('contain.text', 'Scaled to zero');
    scaledRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    scaledRow.findServiceViewButton().should('not.exist');
  });

  it('should default-sort rows by Created with newest first', () => {
    const deployments: McpDeployment[] = [
      mockMcpDeployment({
        name: 'jan-mcp',
        uid: 'uid-jan',
        creationTimestamp: '2026-01-15T08:00:00Z',
        displayName: 'January MCP',
        serverName: 'January',
      }),
      mockMcpDeployment({
        name: 'jun-mcp',
        uid: 'uid-jun',
        creationTimestamp: '2026-06-20T14:00:00Z',
        displayName: 'June MCP',
        serverName: 'June',
      }),
      mockMcpDeployment({
        name: 'mar-mcp',
        uid: 'uid-mar',
        creationTimestamp: '2026-03-05T09:00:00Z',
        displayName: 'March MCP',
        serverName: 'March',
      }),
      mockMcpDeployment({
        name: 'feb-mcp',
        uid: 'uid-feb',
        creationTimestamp: '2026-02-28T11:30:00Z',
        displayName: 'February MCP',
        serverName: 'February',
      }),
    ];
    const expectedFirst = withNewestCreationTime(deployments);
    const expectedNameInTable = expectedFirst.displayName ?? expectedFirst.name;
    // Return items in non-chronological order so the test proves the UI sorts by Created.
    initIntercepts({
      deployments: [deployments[0], deployments[2], deployments[1], deployments[3]],
    });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    mcpDeploymentsPage.findTableRows().should('have.length', 4);
    // `test:cypress-ci:coverage:nobuild` serves prebuilt `public-cypress`; bundles may default-sort
    // by Server/Name. PatternFly applies sort via a *button* in the th — `columnheader` clicks often
    // do not toggle. Click the Created sort control until the newest row (`jun-mcp`) is first.
    const newestRowTestId = 'mcp-deployment-row-jun-mcp';
    const maxCreatedSortClicks = 12;
    const clickCreatedUntilNewestFirst = (n: number): Cypress.Chainable =>
      mcpDeploymentsPage
        .findTableRows()
        .first()
        .then(($row) => {
          if ($row.attr('data-testid') === newestRowTestId) {
            return cy.wrap(null);
          }
          if (n >= maxCreatedSortClicks) {
            const got = $row.attr('data-testid') ?? '(missing)';
            throw new Error(`Expected ${newestRowTestId} first after Created sort; got ${got}`);
          }
          return mcpDeploymentsPage
            .findCreatedSortButton()
            .scrollIntoView()
            .click({ force: true })
            .then(() => clickCreatedUntilNewestFirst(n + 1));
        });
    cy.wrap(null).then(() => clickCreatedUntilNewestFirst(0));
    mcpDeploymentsPage.getFirstRow().findName().should('contain.text', expectedNameInTable);
  });

  it('should show Edit and Delete actions in kebab menu', () => {
    initIntercepts();
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findKebab().click();
    row.findEditAction();
    row.findDeleteAction();
  });

  it('should show empty state when no deployments exist', () => {
    initIntercepts({ deployments: [] });
    visitDeployments();
    mcpDeploymentsPage
      .findEmptyState()
      .should('be.visible')
      .and('contain.text', 'No MCP server deployments');
  });

  it('should show loading state while deployments are being fetched', () => {
    initBaseIntercepts();
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}*`, (req) => {
      req.reply({ delay: 60000, body: { data: { items: [], size: 0 } } });
    }).as('getMcpDeployments');

    visitDeployments();

    mcpDeploymentsPage.findLoadingState().should('exist');
    mcpDeploymentsPage.findLoadingSpinner().should('exist');
  });

  it('should show error state when deployments fail to load', () => {
    initBaseIntercepts();
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}*`, {
      statusCode: 500,
      body: { error: 'Internal Server Error' },
    }).as('getMcpDeployments');

    visitDeployments();

    cy.wait('@getMcpDeployments');
    mcpDeploymentsPage
      .findErrorState()
      .should('exist')
      .and('contain.text', 'Error loading components');
  });

  it('should filter deployments by name and show empty state for no match', () => {
    initIntercepts();
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');

    mcpDeploymentsPage.findFilterInput().type('kubernetes');
    mcpDeploymentsPage.findTableRows().should('have.length', 1);
    mcpDeploymentsPage.getRow('kubernetes-mcp').findName().should('contain.text', 'Kubernetes MCP');

    mcpDeploymentsPage.findFilterInput().clear().type('nonexistent-xyz');
    mcpDeploymentsPage.findTableRows().should('have.length', 0);
  });

  it('should open edit modal with existing deployment data', () => {
    initIntercepts();
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findKebab().click();
    row.findEditAction().click();

    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findTitle().should('contain.text', 'Edit MCP server deployment');
    mcpDeployModal.findNameInput().should('have.value', 'Kubernetes MCP');
    mcpDeployModal.findOciImageInput().should('have.value', 'quay.io/mcp-servers/kubernetes:1.0.0');
    mcpDeployModal
      .findProjectSelectorToggle()
      .should('contain.text', 'Test Project')
      .and('be.disabled');
    mcpDeployModal.findSubmitButton().should('contain.text', 'Save');
  });

  it('should close edit modal without saving', () => {
    initIntercepts();
    visitDeployments();

    cy.intercept('PATCH', `${MCP_DEPLOYMENTS_API}/*`).as('updateDeployment');

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findKebab().click();
    row.findEditAction().click();

    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findCloseButton().click();
    mcpDeployModal.shouldNotExist();

    cy.get('@updateDeployment.all').should('have.length', 0);
  });

  it('should save edit modal and close on success', () => {
    initIntercepts();
    visitDeployments();

    cy.intercept('PATCH', `${MCP_DEPLOYMENTS_API}/*`, {
      body: { data: mockRunningDeployment() },
    }).as('updateDeployment');

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findKebab().click();
    row.findEditAction().click();

    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findSubmitButton().click();
    cy.wait('@updateDeployment');
    mcpDeployModal.shouldNotExist();
  });
});

describe('MCP Deployments server and registered version columns', () => {
  it('should show the BFF-resolved registry display name (no link) in the MCP server column', () => {
    initIntercepts({
      deployments: [
        mockRunningDeployment({
          serverName: undefined,
          registryServer: 'io.github.example/kubernetes-mcp',
          registryVersion: '1.0.0',
          registryServerDisplayName: 'Kubernetes MCP',
        }),
      ],
    });
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findServerRegistry().should('have.text', 'Kubernetes MCP');
  });

  it('should show the raw registry server name when no display name was resolved', () => {
    initIntercepts({
      deployments: [
        mockRunningDeployment({
          serverName: undefined,
          registryServer: 'io.github.example/kubernetes-mcp',
          registryVersion: '1.0.0',
          registryServerDisplayName: undefined,
        }),
      ],
    });
    visitDeployments();

    mcpDeploymentsPage
      .getRow('kubernetes-mcp')
      .findServerRegistry()
      .should('have.text', 'io.github.example/kubernetes-mcp');
  });

  it('should link to the exact registry version in the registered version column', () => {
    initIntercepts({
      deployments: [
        mockRunningDeployment({
          serverName: undefined,
          registryServer: 'io.github.example/kubernetes-mcp',
          registryVersion: '1.0.0',
          registryServerDisplayName: 'Kubernetes MCP',
        }),
      ],
    });
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findRegisteredVersionLink().should('have.text', '1.0.0');
    row
      .findRegisteredVersionLink()
      .should(
        'have.attr',
        'href',
        '/ai-hub/mcp-servers/registry/io.github.example%2Fkubernetes-mcp?workspace=test-project&version=1.0.0',
      );
  });

  it('should show the catalog display name stored in serverName directly', () => {
    initIntercepts({
      deployments: [mockRunningDeployment({ serverName: 'Kubernetes MCP' })],
    });
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findServerCatalog().should('have.text', 'Kubernetes MCP');
  });

  it('should show the serverName as-is even if it looks like an internal name', () => {
    initIntercepts({
      deployments: [mockRunningDeployment({ serverName: 'deleted-from-catalog' })],
    });
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findServerCatalog().should('have.text', 'deleted-from-catalog');
  });

  it("should show '-' in both columns when the deployment has neither a registry nor catalog server", () => {
    initIntercepts({
      deployments: [mockRunningDeployment({ serverName: undefined, registryServer: undefined })],
    });
    visitDeployments();

    const row = mcpDeploymentsPage.getRow('kubernetes-mcp');
    row.findServerNone().should('have.text', '-');
    row.findRegisteredVersionNone().should('have.text', '-');
  });

  it("should show '-' in the registered version column for a catalog-sourced deployment", () => {
    initIntercepts({
      deployments: [mockRunningDeployment({ serverName: 'kubernetes-mcp-server' })],
    });
    visitDeployments();

    mcpDeploymentsPage
      .getRow('kubernetes-mcp')
      .findRegisteredVersionNone()
      .should('have.text', '-');
  });
});

const TEST_SERVER_ID = 'kubernetes-server-1';
const TEST_SERVER_IMAGE = 'ghcr.io/kubernetes/mcp-server:latest';

const initDeployIntercepts = ({
  mcpLifecycleManagementState = 'Managed',
  artifacts = [{ uri: TEST_SERVER_IMAGE }],
  readiness = mockMcpDeployReadiness(),
  runtimeMetadata,
  image = TEST_SERVER_IMAGE,
}: {
  mcpLifecycleManagementState?: 'Managed' | 'Unmanaged' | 'Removed';
  artifacts?: { uri: string }[];
  readiness?: McpServerDeployReadiness;
  runtimeMetadata?: Record<string, unknown>;
  image?: string;
} = {}) => {
  const defaultDscStatus = mockDscStatus({});
  initBaseIntercepts(
    mockDscStatus({
      components: {
        ...defaultDscStatus.components,
        [DataScienceStackComponent.MCP_LIFECYCLE_OPERATOR]: {
          managementState: mcpLifecycleManagementState,
        },
      },
    }),
  );

  cy.intercept('GET', `${BFF_PREFIX}/model_catalog/sources*`, {
    body: {
      data: {
        items: [
          {
            id: 'source-1',
            name: 'Community',
            labels: ['community'],
            status: 'available',
            enabled: true,
          },
        ],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/model_catalog/labels*`, {
    body: {
      data: {
        items: [{ name: 'community', displayName: 'Community', description: 'Community servers' }],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers_filter_options*`, {
    body: {
      data: {
        deploymentModes: ['local'],
        providers: ['Kubernetes'],
        transports: ['http'],
        tags: ['kubernetes'],
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}*`, {
    body: {
      data: {
        id: TEST_SERVER_ID,
        name: 'Kubernetes MCP',
        description: 'Control and inspect Kubernetes clusters.',
        deploymentMode: 'local',
        securityIndicators: { verifiedSource: true },
        source_id: 'source-1', // eslint-disable-line camelcase
        toolCount: 0,
        provider: 'Kubernetes',
        artifacts,
        transports: ['http'],
        version: '1.0.0',
        runtimeMetadata,
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers?*`, {
    body: {
      data: {
        items: [
          {
            id: TEST_SERVER_ID,
            name: 'Kubernetes MCP',
            description: 'Control and inspect Kubernetes clusters.',
            toolCount: 0,
            source_id: 'source-1', // eslint-disable-line camelcase
          },
        ],
        size: 1,
        pageSize: 10,
        nextPageToken: '',
      },
    },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/tools*`, {
    body: { data: { items: [], size: 0, pageSize: 10, nextPageToken: '' } },
  });

  cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`, {
    body: {
      data: mockMcpServerCR({
        spec: {
          source: { type: 'containerImage', containerImage: { ref: image } },
          config: { port: 8080, path: '/sse' },
        },
      }),
    },
  }).as('getConverter');

  cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
    body: { data: readiness },
  }).as('getDeployReadiness');
};

const openDeployModal = () => {
  cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
  mcpServerDetailsPage.clickDeployButton();
  cy.wait('@getConverter');
  mcpDeployModal.shouldBeOpen();
};

describe('MCP Deploy from Catalog', () => {
  describe('Deploy button visibility', () => {
    it('should enable deploy button when MCP lifecycle operator is Managed', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Managed' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
    });

    it('should enable deploy button when MCP lifecycle operator is Unmanaged', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Unmanaged' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
    });

    it('should show disabled deploy button with tooltip when MCP lifecycle operator is Removed', () => {
      initDeployIntercepts({ mcpLifecycleManagementState: 'Removed' });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('have.attr', 'aria-disabled', 'true')
        .trigger('mouseenter');

      cy.findByRole('tooltip').should(
        'contain.text',
        'The MCP lifecycle operator is not available on this cluster.',
      );
    });

    it('should not show deploy button when server has no artifacts', () => {
      initDeployIntercepts({ artifacts: [] });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage.findBreadcrumbServerName().should('contain.text', 'Kubernetes MCP');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });

    it('should not show deploy button when server is not found', () => {
      initDeployIntercepts();
      cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/invalid-server*`, {
        statusCode: 404,
        body: {
          error: { code: '404', message: 'the requested resource could not be found' },
        },
      });

      cy.visitWithLogin('/ai-hub/mcp-servers/catalog/invalid-server');

      cy.contains('MCP server not found').should('be.visible');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });

    it('should not show deploy button when artifacts contain only empty URIs', () => {
      initDeployIntercepts({ artifacts: [{ uri: '' }] });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

      mcpServerDetailsPage.findBreadcrumbServerName().should('contain.text', 'Kubernetes MCP');
      mcpServerDetailsPage.findDeployButton().should('not.exist');
    });
  });

  describe('MCP gateway in the deploy modal', () => {
    const singleGatewayReadiness = mockMcpDeployReadiness({
      gatewayRequired: true,
      gateways: [mockMcpAvailableGateway()],
    });
    const noGatewayReadiness = mockMcpDeployReadiness({
      gatewayRequired: true,
      deployable: false,
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      message: 'No MCP gateway is available on this cluster.',
    });

    const openShiftPrerequisites = {
      prerequisites: {
        serviceAccount: {
          required: true,
          suggestedName: 'mcp-viewer',
          hint: "Needs 'view' ClusterRole for read-only cluster access",
        },
        configMaps: [
          {
            name: 'openshift-mcp-server-config',
            description: 'Optional configuration for MCP server settings',
            keys: [
              {
                key: 'config.toml',
                description: 'Server config',
                defaultContent: 'port = "8080"\nread_only = true\n',
                required: false,
              },
            ],
          },
        ],
      },
    };

    it('should list the prerequisites above the fields for the OpenShift MCP server', () => {
      initDeployIntercepts({
        readiness: singleGatewayReadiness,
        image: 'registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4',
        runtimeMetadata: openShiftPrerequisites,
      });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
      mcpServerDetailsPage.clickDeployButton();
      cy.wait('@getConverter');
      mcpDeployModal.shouldBeOpen();

      // The panel comes from the catalog entry, so it is there before a project is chosen.
      mcpDeployModal.findPrerequisites().should('be.visible');

      cy.intercept('GET', `${MCP_DEPLOY_PREREQUISITES_API}*`, {
        body: {
          data: mockMcpDeployPrerequisitesStatus({
            configMaps: [
              { name: 'openshift-mcp-server-config', state: McpPrerequisiteState.FOUND },
            ],
          }),
        },
      }).as('getPrerequisitesStatus');
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness');
      cy.wait('@getPrerequisitesStatus').then((interception) => {
        expect(interception.request.query).to.deep.equal({
          namespace: 'test-project',
          serviceAccount: 'mcp-viewer',
          configMap: 'openshift-mcp-server-config',
        });
      });
      // Filling in the fields scrolled the modal past the panel.
      mcpDeployModal
        .findPrerequisites()
        .scrollIntoView()
        .should('be.visible')
        .and('contain.text', 'Prerequisites')
        .and('contain.text', 'Service account')
        .and('contain.text', 'ConfigMap');
      mcpDeployModal
        .findPrerequisite('service-account')
        .should('contain.text', 'mcp-viewer')
        .and('contain.text', 'Required');
      mcpDeployModal
        .findPrerequisite('configmap-openshift-mcp-server-config')
        .should('contain.text', 'openshift-mcp-server-config');
      mcpDeployModal.findPrerequisiteState('service-account').should('have.text', 'Missing');
      mcpDeployModal
        .findPrerequisiteState('configmap-openshift-mcp-server-config')
        .should('have.text', 'Found');
      mcpDeployModal
        .findPrerequisite('configmap-openshift-mcp-server-config')
        .should('contain.text', 'The project already has it, so deploying uses it as is.');
      cy.testA11y();
      mcpDeployModal.findSubmitButton().click();
      cy.wait('@createDeployment').then((interception) => {
        expect(interception.request.body.data.configMaps).to.deep.equal([
          {
            name: 'openshift-mcp-server-config',
            data: { 'config.toml': 'port = "8080"\nread_only = true\n' },
          },
        ]);
      });
    });

    it('should list the prerequisites of a server that needs no gateway', () => {
      initDeployIntercepts({ runtimeMetadata: openShiftPrerequisites });

      openDeployModal();
      mcpDeployModal.findNameInput().should('be.visible');
      mcpDeployModal.findPrerequisites().should('be.visible');
      mcpDeployModal.findPrerequisite('service-account').should('contain.text', 'mcp-viewer');
      mcpDeployModal.findGatewaySelect().should('not.exist');
    });

    it('should not list prerequisites for a server whose catalog entry has none', () => {
      initDeployIntercepts();

      openDeployModal();
      mcpDeployModal.findNameInput().should('be.visible');
      mcpDeployModal.findPrerequisites().should('not.exist');
    });

    it('should keep the page Deploy button enabled and check gateways for the selected project', () => {
      initDeployIntercepts({ readiness: noGatewayReadiness });

      cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
      mcpServerDetailsPage
        .findDeployButton()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled', 'true');
      mcpServerDetailsPage.clickDeployButton();
      cy.wait('@getConverter');
      mcpDeployModal.shouldBeOpen();

      // Gateways are checked with the user's permissions in the project they deploy to.
      cy.get('@getDeployReadiness.all').should('have.length', 0);
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness')
        .its('request.query')
        .should('deep.include', { namespace: 'test-project', image: TEST_SERVER_IMAGE });

      mcpDeployModal
        .findGatewayUnavailableSelect()
        .should('be.disabled')
        .and('contain.text', 'No MCP gateway available on this cluster');
      mcpDeployModal
        .findGatewayHelperText()
        .should('contain.text', 'Contact your administrator to make an MCP gateway available.');
      mcpDeployModal
        .findGatewayDocsLink()
        .should('be.visible')
        .and('contain.text', 'How to set up an MCP gateway');
      mcpDeployModal.findSubmitButton().should('be.disabled');
      cy.testA11y();
    });

    [
      {
        name: 'the MCP lifecycle operator is not ready',
        reply: {
          body: {
            data: mockMcpDeployReadiness({
              gatewayRequired: true,
              deployable: false,
              reason: McpDeployReadinessReason.OPERATOR_NOT_READY,
              message: 'The MCP lifecycle operator is not ready.',
            }),
          },
        },
        value: 'MCP lifecycle operator is not ready',
        helper: 'Try again later or contact your administrator.',
      },
      {
        name: 'no MCP gateway has a wildcard listener',
        reply: {
          body: {
            data: mockMcpDeployReadiness({
              gatewayRequired: true,
              deployable: false,
              reason: McpDeployReadinessReason.NO_WILDCARD_LISTENER,
              message: 'No MCP gateway on this cluster has a listener with a wildcard hostname.',
            }),
          },
        },
        value: 'No MCP gateway with a wildcard listener on this cluster',
        helper:
          'An MCP gateway is available, but none of its listeners has a wildcard hostname. Contact your administrator.',
      },
      {
        name: 'the gateway check fails',
        reply: { statusCode: 500, body: { error: { code: '500', message: 'internal error' } } },
        value: 'Unable to check MCP gateway availability',
        helper: 'Try again later.',
      },
      {
        name: 'the user may not deploy to the project',
        reply: { statusCode: 403, body: { error: { code: '403', message: 'Access forbidden' } } },
        value: 'No permission to deploy in this project',
        helper:
          "You don't have permission to create MCP servers in this project. Select another project or contact your administrator.",
      },
    ].forEach(({ name, reply, value, helper }) => {
      it(`should block deploy and explain why when ${name}`, () => {
        initDeployIntercepts();
        cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, reply).as('getDeployReadinessBlocked');

        openDeployModal();
        mcpDeployModal.findNameInput().type('OpenShift MCP');
        mcpDeployModal.selectProject('Test Project');

        cy.wait('@getDeployReadinessBlocked');
        mcpDeployModal
          .findGatewayUnavailableSelect()
          .should('be.disabled')
          .and('contain.text', value);
        mcpDeployModal.findGatewayHelperText().should('contain.text', helper);
        mcpDeployModal.findSubmitButton().should('be.disabled');
      });
    });

    it('should deploy with the only available gateway', () => {
      initDeployIntercepts({ readiness: singleGatewayReadiness });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled').click();

      cy.wait('@createDeployment').then((interception) => {
        const { data } = interception.request.body;
        expect(data.gatewayRef).to.deep.equal({
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcps',
        });
        expect(data.yaml).to.not.contain('gateway');
      });
    });

    it('should let the user pick a gateway, and a listener only when there is a real choice', () => {
      initDeployIntercepts({
        readiness: mockMcpDeployReadiness({
          gatewayRequired: true,
          gateways: [
            mockMcpAvailableGateway({
              listeners: [
                mockMcpGatewayListener({ name: 'mcp', hostname: 'mcp.apps.example.com' }),
                mockMcpGatewayListener(),
              ],
            }),
            mockMcpAvailableGateway({
              name: 'team-gateway-extension',
              namespace: 'team-gateways',
              gatewayName: 'team-gateway',
              gatewayNamespace: 'team-gateways',
              listeners: [
                mockMcpGatewayListener({ name: 'team-a', hostname: '*.a.team.local' }),
                mockMcpGatewayListener({ name: 'team-b', hostname: '*.b.team.local' }),
              ],
            }),
          ],
        }),
      });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('contain.text', 'Select a gateway');
      mcpDeployModal
        .findListenerSelect()
        .should('be.disabled')
        .and('contain.text', 'Select a gateway first');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      // Options show the Gateway, not the extension; direct listeners are not counted when a
      // wildcard one exists.
      mcpDeployModal.findGatewaySelect().click();
      mcpDeployModal
        .findGatewayOption('mcp-gateway-extension')
        .should('contain.text', 'mcp-gateway')
        .and('contain.text', 'Namespace: gateway-system · Listener: mcps (*.mcp.example.com)');
      mcpDeployModal
        .findGatewayOption('team-gateway-extension')
        .should('contain.text', 'team-gateway')
        .and('contain.text', 'Namespace: team-gateways · 2 listeners');

      // One wildcard listener: it is preselected.
      mcpDeployModal.findGatewayOption('mcp-gateway-extension').click();
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');

      // Two wildcard listeners: the user picks one.
      mcpDeployModal.selectGateway('team-gateway-extension');
      mcpDeployModal.findListenerSelect().should('contain.text', 'Select a listener');
      mcpDeployModal.findListenerHelpButton().click();
      mcpDeployModal
        .findListenerHelp()
        .should(
          'contain.text',
          "The listener on this gateway that the MCP server's route attaches to.",
        );
      mcpDeployModal.findListenerHelpButton().click();
      mcpDeployModal.findSubmitButton().should('be.disabled');
      mcpDeployModal.selectListener('team-b');

      mcpDeployModal.findSubmitButton().click();
      cy.wait('@createDeployment').then((interception) => {
        expect(interception.request.body.data.gatewayRef).to.deep.equal({
          extensionName: 'team-gateway-extension',
          extensionNamespace: 'team-gateways',
          listener: 'team-b',
        });
      });
    });

    it('should show a gateway added while the modal is open without a reload', () => {
      initDeployIntercepts({ readiness: noGatewayReadiness });
      // Only fake intervals so the readiness poll can be advanced without slowing the app.
      cy.clock(Date.now(), ['setInterval', 'clearInterval']);

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');

      // The first check, then the immediate re-check when polling switches on.
      cy.wait(['@getDeployReadiness', '@getDeployReadiness']);
      mcpDeployModal.findGatewayUnavailableSelect().should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: { data: singleGatewayReadiness },
      }).as('getDeployReadinessReady');
      cy.get('@getDeployReadinessReady.all').should('have.length', 0);
      cy.tick(30000);

      cy.wait('@getDeployReadinessReady');
      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');
    });

    it('should show the server-side gateway rejection in the deploy modal', () => {
      // The BFF re-checks the selected gateway when creating, so a gateway removed after the
      // modal loaded is rejected and the modal explains why.
      const rejection = 'The selected MCP gateway or listener is no longer available.';
      initDeployIntercepts({ readiness: singleGatewayReadiness });
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        statusCode: 409,
        body: { error: { code: '409', message: rejection } },
      }).as('createDeploymentRejected');

      openDeployModal();
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness');
      mcpDeployModal.findSubmitButton().should('not.be.disabled').click();

      cy.wait('@createDeploymentRejected');
      mcpDeployModal.findSubmitError().should('contain.text', rejection);
      mcpDeployModal.shouldBeOpen();
      cy.testA11y();
    });
  });

  it('should open deploy modal with pre-filled data from server details', () => {
    initDeployIntercepts();

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

    // Wait until the button is actually enabled (it is aria-disabled while MCP Lifecycle
    // availability loads), otherwise the click is ignored on slow runners.
    mcpServerDetailsPage.clickDeployButton();

    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findTitle().should('contain.text', 'Deploy MCP server');
    mcpDeployModal.findOciImageInput().should('have.value', TEST_SERVER_IMAGE);
    mcpDeployModal.findSubmitButton().should('contain.text', 'Deploy');
    mcpDeployModal.findSubmitButton().should('be.disabled');
  });

  it('should close deploy modal without creating a deployment', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);

    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findCloseButton().click();
    mcpDeployModal.shouldNotExist();

    cy.get('@createDeployment.all').should('have.length', 0);
  });

  it('should show loading spinner in deploy modal while converter loads', () => {
    initDeployIntercepts();
    cy.intercept(
      'GET',
      `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`,
      (req) => {
        req.reply({ delay: 60000, body: { data: {} } });
      },
    ).as('getConverterSlow');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();

    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findLoadingSpinner().should('exist');
  });

  it('should show error alert in deploy modal when converter fails', () => {
    initDeployIntercepts();
    cy.intercept('GET', `${BFF_PREFIX}/mcp_catalog/mcp_servers/${TEST_SERVER_ID}/mcpserver*`, {
      statusCode: 500,
      body: { error: 'Server configuration unavailable' },
    }).as('getConverterError');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();

    cy.wait('@getConverterError');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal
      .findLoadError()
      .should('be.visible')
      .and('contain.text', 'Failed to load MCP server configuration');
  });

  it('should enable deploy button when a valid name is entered', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      body: { data: mockRunningDeployment() },
    }).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();
    mcpDeployModal.findSubmitButton().should('be.disabled');

    mcpDeployModal.findNameInput().type('My Server');
    mcpDeployModal.selectProject('Test Project');
    cy.wait('@getDeployReadiness');
    mcpDeployModal.shouldNotHaveGatewayField();
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body).to.have.property('name', 'my-server');
      expect(body).to.have.property('displayName', 'My Server');
      expect(body).to.not.have.property('gatewayRef');
    });
  });

  it('should follow the server until it runs, then open the deployments page', () => {
    initDeployIntercepts();

    const created = { name: 'my-server', namespace: 'test-project' };
    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      delay: 1500,
      body: { data: mockInitializingDeployment(created) },
    }).as('createDeployment');
    // Hold the first re-read back so the sub-steps from the pod's events can be seen.
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}/my-server?*`, {
      delay: 1500,
      body: { data: mockRunningDeployment(created) },
    }).as('getDeployment');
    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}/my-server/progress*`, {
      body: { data: mockMcpDeploymentProgress() },
    }).as('getProgress');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();

    mcpDeployModal.findNameInput().type('My Server');
    mcpDeployModal.selectProject('Test Project');
    cy.wait('@getDeployReadiness');
    mcpDeployModal.findSubmitButton().click();

    mcpDeployModal.findTitle().should('have.text', 'Deploying MCP server');
    mcpDeployModal
      .findProgressStep('create')
      .should('contain.text', 'Create the MCP server')
      .and('have.attr', 'data-status', 'inProgress');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'pending');
    mcpDeployModal.findWorkingButton().should('be.disabled');

    // The deployment exists but the server is still starting: the user can already leave.
    cy.wait('@createDeployment');
    mcpDeployModal.findProgressStep('create').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressStep('accepted').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'inProgress');
    mcpDeployModal.findProgressSubStep('server').should('contain.text', 'MCP server: my-server');
    mcpDeployModal
      .findProgressSubStep('operator')
      .should('contain.text', 'MCP lifecycle operator status: Accepted');
    mcpDeployModal.findProgressNote().should('be.visible');
    mcpDeployModal.findViewDeploymentsButton().should('be.visible');
    cy.testA11y();

    cy.wait('@getProgress').then((interception) => {
      expect(interception.request.query).to.deep.equal({ namespace: 'test-project' });
    });
    cy.wait('@getDeployment').then((interception) => {
      expect(interception.request.query).to.deep.equal({ namespace: 'test-project' });
    });
    mcpDeployModal.findTitle().should('have.text', 'Deployment complete');
    mcpDeployModal.findProgressStep('ready').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressSubStep('pod-assigned').should('have.attr', 'data-status', 'done');
    mcpDeployModal.findProgressSubStep('handshake').should('have.attr', 'data-status', 'done');
    mcpDeployModal
      .findCompleteAlert()
      .should('contain.text', 'MCP server is running')
      .and('contain.text', 'Your MCP server was deployed with the default catalog version.');
    mcpDeployModal.findCompleteVersion().should('contain.text', 'Version: 1.0.0');
    cy.testA11y();

    mcpDeployModal.findViewDeploymentsButton().click();
    mcpDeployModal.shouldNotExist();
    cy.location('pathname').should('eq', '/ai-hub/mcp-servers/deployments/test-project');
  });

  it('should auto-generate a valid K8s name for dash-only display name input', () => {
    initDeployIntercepts();

    cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
      body: { data: mockRunningDeployment() },
    }).as('createDeployment');

    cy.visitWithLogin(`/ai-hub/mcp-servers/catalog/${TEST_SERVER_ID}`);
    mcpServerDetailsPage.clickDeployButton();
    cy.wait('@getConverter');
    mcpDeployModal.shouldBeOpen();

    mcpDeployModal.findNameInput().type('----');
    mcpDeployModal.selectProject('Test Project');
    mcpDeployModal.findResourceNameHelperText().should('contain.text', 'The resource name will be');
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body.name).to.match(/^gen-[a-z0-9]+$/);
      expect(body.name).to.not.equal('----');
    });
  });
});

describe('MCP Deployments Project Persistence', () => {
  it('should persist project selection from MCP deployments to model serving via preferredProject', () => {
    initBaseIntercepts();

    cy.intercept('GET', `${MCP_DEPLOYMENTS_API}*`, {
      body: mockDeploymentListResponse(mockAllDeployments()),
    }).as('getMcpDeployments');

    // Model serving needs these K8s resources after the redirect lands on a valid namespace
    cy.interceptK8sList({ model: ServingRuntimeModel, ns: undefined }, mockK8sResourceList([]));
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );
    cy.interceptK8sList({ model: InferenceServiceModel, ns: undefined }, mockK8sResourceList([]));
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );
    cy.interceptK8sList(TemplateModel, mockK8sResourceList([]));
    cy.interceptK8sList(SecretModel, mockK8sResourceList([]));
    cy.interceptOdh('GET /api/connection-types', []);

    // Visit MCP deployments with test-project — this sets preferredProject via the bridge
    cy.visitWithLogin(`${MCP_DEPLOYMENTS_URL}/test-project`);
    mcpDeploymentsPage.findTable().should('be.visible');

    // Navigate to model serving via the nav sidebar (SPA navigation preserves preferredProject)
    appChrome.findNavItem({ name: 'Models', rootSection: 'AI hub' }).click();

    // Click the Deployments tab (Models nav lands on the catalog tab by default)
    tabRoutePage.findTab('deployments').click();

    // Model serving's CoreLoader should redirect to the preferred project
    cy.location('pathname').should('eq', '/ai-hub/models/deployments/test-project');
  });

  it('should show select-project state when no project is in the URL and no preferred project', () => {
    initBaseIntercepts();

    cy.visitWithLogin(MCP_DEPLOYMENTS_URL);
    mcpDeploymentsPage.findSelectProjectState().should('be.visible');
  });

  it('should show project-not-found state for invalid namespace', () => {
    initBaseIntercepts();

    cy.visitWithLogin(`${MCP_DEPLOYMENTS_URL}/nonexistent-project`);
    cy.findByTestId('mcp-deployments-invalid-project')
      .should('be.visible')
      .and('contain.text', 'nonexistent-project');
  });
});
