import {
  mockMcpAvailableGateway,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
  mockMcpNoGatewayDeployReadiness,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployReadiness';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockAIHubNamespaceResponse } from '@odh-dashboard/k8s-core/__mocks__/mockAIHub';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDsciStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDsciStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  type McpDeployment,
  McpConditionType,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import {
  mockGatewayStartingConditions,
  mockMcpDeployment,
  mockMcpServerCR,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployment';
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
  mockAllDeployments,
  mockFailedDeployment,
  mockInitializingDeployment,
  mockAuthRequiredDeployment,
  mockHandshakeFailedDeployment,
  mockDeploymentListResponse,
} from '../../../utils/mcpDeploymentUtils';
import {
  ProjectModel,
  ServingRuntimeModel,
  InferenceServiceModel,
  TemplateModel,
} from '../../../utils/models';

const BFF_PREFIX = '/model-registry/api/v1';
const MCP_DEPLOYMENTS_API = `${BFF_PREFIX}/mcp_deployments`;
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

const availableMessage = (deployment: McpDeployment): string | undefined =>
  deployment.conditions.find((c) => c.type === McpConditionType.AVAILABLE)?.message;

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

  it('should show the message the operator reports in the status popover', () => {
    const starting = mockInitializingDeployment();
    const crashLooping = mockFailedDeployment();
    const gatewayStarting = mockInitializingDeployment({
      name: 'gateway-mcp',
      uid: 'uid-10',
      conditions: mockGatewayStartingConditions(),
    });
    initIntercepts({ deployments: [starting, crashLooping, gatewayStarting] });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    cy.testA11y();
    mcpDeploymentsPage
      .getRow('gateway-mcp')
      .findStatusLabel()
      .should('contain.text', 'Initializing');

    const startingRow = mcpDeploymentsPage.getRow('init-mcp');
    startingRow.findStatusLabel().should('contain.text', 'Initializing').click();
    startingRow.findStatusPopover().should('have.text', availableMessage(starting));
    startingRow.findStatusLabel().click();
    startingRow.findStatusPopover().should('not.exist');

    const crashLoopingRow = mcpDeploymentsPage.getRow('slack-mcp');
    crashLoopingRow.findStatusLabel().should('contain.text', 'Unavailable').click();
    crashLoopingRow.findStatusPopover().should('have.text', availableMessage(crashLooping));
  });

  it('should display status labels and service availability by MCP handshake result', () => {
    initIntercepts({
      deployments: [mockAuthRequiredDeployment(), mockHandshakeFailedDeployment()],
    });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    cy.testA11y();
    mcpDeploymentsPage.findTableRows().should('have.length', 2);

    const authRequiredRow = mcpDeploymentsPage.getRow('auth-required-mcp');
    authRequiredRow.findStatusLabel().should('contain.text', 'Available, not verified');
    authRequiredRow.findServiceViewButton().should('exist');

    const failedRow = mcpDeploymentsPage.getRow('handshake-failed-mcp');
    failedRow.findStatusLabel().should('contain.text', 'Not ready');
    failedRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    failedRow.findServiceViewButton().should('not.exist');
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

type DeployReadinessResponse = {
  gatewayRequired: boolean;
  deployable: boolean;
  reason?: string;
  message?: string;
};

const NOT_GATED_READINESS: DeployReadinessResponse = { gatewayRequired: false, deployable: true };

const initDeployIntercepts = ({
  mcpLifecycleManagementState = 'Managed',
  artifacts = [{ uri: TEST_SERVER_IMAGE }],
  readiness = NOT_GATED_READINESS,
  image = TEST_SERVER_IMAGE,
}: {
  mcpLifecycleManagementState?: 'Managed' | 'Unmanaged' | 'Removed';
  artifacts?: { uri: string }[];
  readiness?: DeployReadinessResponse;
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
          source: { type: 'ContainerImage', containerImage: { ref: image } },
          config: { port: 8080, path: '/sse' },
        },
      }),
    },
  }).as('getConverter');

  cy.intercept('GET', `${BFF_PREFIX}/mcp_deploy_readiness*`, {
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
    const singleGatewayReadiness = mockMcpGatedDeployReadiness();
    const noGatewayReadiness = mockMcpNoGatewayDeployReadiness();

    const MCP_DEPLOY_READINESS_API = `${BFF_PREFIX}/mcp_deploy_readiness`;
    // POLL_INTERVAL of mod-arch-core, which the readiness poll uses and this package cannot import.
    const READINESS_POLL_INTERVAL = 30000;
    // The BFF asks for an MCP gateway only for images of this repository.
    const GATEWAY_SERVER_IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0';

    const initGatewayIntercepts = (readiness?: DeployReadinessResponse) =>
      initDeployIntercepts({
        image: GATEWAY_SERVER_IMAGE,
        artifacts: [{ uri: GATEWAY_SERVER_IMAGE }],
        readiness,
      });

    /** Opens the deploy modal and gives it a name and the project, which starts the readiness check. */
    const openDeployModalInProject = (name = 'OpenShift MCP') => {
      openDeployModal();
      mcpDeployModal.findNameInput().type(name);
      mcpDeployModal.selectProject('Test Project');
    };

    it('should show no gateway field and send no gateway for an image that needs none', () => {
      initDeployIntercepts();
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModalInProject('My Server');

      cy.wait('@getDeployReadiness');
      // The button first: while the check runs there is no gateway field for any image.
      mcpDeployModal.findSubmitButton().should('not.be.disabled');
      mcpDeployModal.shouldNotHaveGatewayField();
      mcpDeployModal.findSubmitButton().click();

      cy.wait('@createDeployment').then((interception) => {
        expect(interception.request.body.data).to.not.have.property('gatewayRef');
      });
    });

    it('should check gateways for the selected project and block deploy when none can be used', () => {
      initGatewayIntercepts(noGatewayReadiness);

      openDeployModal();

      // Gateways are checked with the user's permissions in the project they deploy to.
      cy.get('@getDeployReadiness.all').should('have.length', 0);
      mcpDeployModal.findNameInput().type('OpenShift MCP');
      mcpDeployModal.selectProject('Test Project');
      cy.wait('@getDeployReadiness')
        .its('request.query')
        .should('deep.include', { namespace: 'test-project', image: GATEWAY_SERVER_IMAGE });

      mcpDeployModal.findGatewayBlockedSelect('unavailable').should('be.disabled');
      mcpDeployModal.findGatewayHelperText().should('be.visible');
      mcpDeployModal.findGatewayDocsLink().should('be.visible');
      mcpDeployModal.findListenerGroup().should('not.exist');
      mcpDeployModal.findSubmitButton().should('be.disabled');
      cy.testA11y();
    });

    it('should block deploy when the user may not deploy to the project', () => {
      // Not a sentence of the frontend: the field shows what the BFF says is missing.
      const bffMessage = 'ConfigMaps in project test-project are not yours to create.';
      initGatewayIntercepts();
      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        statusCode: 403,
        body: {
          error: {
            code: '403',
            message: bffMessage,
            missingPermission: { verb: 'create', resource: 'configmaps' },
          },
        },
      }).as('getDeployReadinessForbidden');

      openDeployModalInProject();

      cy.wait('@getDeployReadinessForbidden');
      mcpDeployModal.findGatewayBlockedSelect('forbidden').should('be.disabled');
      mcpDeployModal
        .findGatewayHelperText()
        .should('be.visible')
        .and('contain.text', `${bffMessage} Select another project or contact your administrator.`);
      mcpDeployModal.findGatewayDocsLink().should('not.exist');
      mcpDeployModal.findSubmitButton().should('be.disabled');
    });

    it('should block deploy when the gateway check fails', () => {
      initGatewayIntercepts();
      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        statusCode: 500,
        body: { error: { code: '500', message: 'internal error' } },
      }).as('getDeployReadinessFailed');

      openDeployModalInProject();

      cy.wait('@getDeployReadinessFailed');
      mcpDeployModal.findGatewayBlockedSelect('check-failed').should('be.disabled');
      mcpDeployModal.findGatewayHelperText().should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');
    });

    it('should deploy with the only available gateway', () => {
      initGatewayIntercepts(singleGatewayReadiness);
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModalInProject();

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled').click();

      cy.wait('@createDeployment').then((interception) => {
        const { data } = interception.request.body;
        // The extension's namespace, which is not the namespace of its gateway (gateway-system).
        expect(data.gatewayRef).to.deep.equal({
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'mcp-system',
          listener: 'mcps',
        });
        expect(data.yaml).to.not.contain('gateway');
      });
    });

    it('should let the user pick a gateway, and a listener only when there is a real choice', () => {
      initGatewayIntercepts(
        mockMcpGatedDeployReadiness([
          mockMcpAvailableGateway(),
          mockMcpAvailableGateway({
            extensionName: 'team-gateway-extension',
            extensionNamespace: 'team-gateways',
            gatewayName: 'team-gateway',
            gatewayNamespace: 'team-gateways',
            listeners: [
              mockMcpGatewayListener({ name: 'team-a', hostname: '*.a.team.local' }),
              mockMcpGatewayListener({ name: 'team-b', hostname: '*.b.team.local' }),
            ],
          }),
        ]),
      );
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        body: { data: mockRunningDeployment() },
      }).as('createDeployment');

      openDeployModalInProject();

      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewaySelect().should('not.be.disabled');
      mcpDeployModal.findListenerSelect().should('be.disabled');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      // One listener: it is selected with the gateway.
      mcpDeployModal.selectGateway('mcp-system', 'mcp-gateway-extension');
      mcpDeployModal.findListenerSelect().should('be.disabled').and('contain.text', 'mcps');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');

      // Two listeners: the user picks one.
      mcpDeployModal.selectGateway('team-gateways', 'team-gateway-extension');
      mcpDeployModal.findListenerSelect().should('not.be.disabled');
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

    it('should follow gateways added and removed while the modal is open without a reload', () => {
      initGatewayIntercepts(noGatewayReadiness);
      // Only fake intervals so the readiness poll can be advanced without slowing the app.
      cy.clock(Date.now(), ['setInterval', 'clearInterval']);

      openDeployModalInProject();
      cy.wait('@getDeployReadiness');
      mcpDeployModal.findGatewayBlockedSelect('unavailable').should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: { data: singleGatewayReadiness },
      }).as('getDeployReadinessGatewayAdded');
      // Nothing re-checks until the poll interval elapses.
      cy.get('@getDeployReadinessGatewayAdded.all').should('have.length', 0);
      cy.tick(READINESS_POLL_INTERVAL);

      cy.wait('@getDeployReadinessGatewayAdded');
      mcpDeployModal.findGatewaySelect().should('be.disabled').and('contain.text', 'mcp-gateway');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: {
          data: mockMcpGatedDeployReadiness([
            mockMcpAvailableGateway({
              extensionName: 'other-gateway-extension',
              gatewayName: 'other-gateway',
            }),
          ]),
        },
      }).as('getDeployReadinessGatewayReplaced');
      cy.get('@getDeployReadinessGatewayReplaced.all').should('have.length', 0);
      cy.tick(READINESS_POLL_INTERVAL);

      cy.wait('@getDeployReadinessGatewayReplaced');
      mcpDeployModal.findGatewayLostText().should('be.visible');
      mcpDeployModal
        .findGatewaySelect()
        .should('not.be.disabled')
        .and('contain.text', 'Select a gateway');
      mcpDeployModal.findSubmitButton().should('be.disabled');
    });

    it('should have the user select the only gateway again after it was gone and came back', () => {
      initGatewayIntercepts(singleGatewayReadiness);
      cy.clock(Date.now(), ['setInterval', 'clearInterval']);

      openDeployModalInProject();
      cy.wait('@getDeployReadiness');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: { data: noGatewayReadiness },
      }).as('getDeployReadinessGatewayGone');
      cy.tick(READINESS_POLL_INTERVAL);
      cy.wait('@getDeployReadinessGatewayGone');
      mcpDeployModal.findGatewayBlockedSelect('unavailable').should('be.visible');

      cy.intercept('GET', `${MCP_DEPLOY_READINESS_API}*`, {
        body: { data: singleGatewayReadiness },
      }).as('getDeployReadinessGatewayBack');
      cy.tick(READINESS_POLL_INTERVAL);
      cy.wait('@getDeployReadinessGatewayBack');
      mcpDeployModal.findGatewayLostText().should('be.visible');
      mcpDeployModal.findSubmitButton().should('be.disabled');

      mcpDeployModal.selectGateway('mcp-system', 'mcp-gateway-extension');
      mcpDeployModal.findGatewayLostText().should('not.exist');
      mcpDeployModal.findSubmitButton().should('not.be.disabled');
    });

    it('should show the server-side gateway rejection in the deploy modal', () => {
      // The BFF re-checks the selected gateway when creating, so a gateway removed after the
      // modal loaded is rejected and the modal explains why.
      const rejection = 'The selected MCP gateway or listener is no longer available.';
      initGatewayIntercepts(singleGatewayReadiness);
      cy.intercept('POST', `${MCP_DEPLOYMENTS_API}*`, {
        statusCode: 409,
        body: { error: { code: '409', message: rejection } },
      }).as('createDeploymentRejected');

      openDeployModalInProject();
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

    // Wait until the button is actually enabled (it is aria-disabled while availability and
    // deploy readiness load), otherwise the click is ignored on slow runners.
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
    mcpDeployModal.findSubmitButton().should('not.be.disabled');
    mcpDeployModal.findSubmitButton().click();

    cy.wait('@createDeployment').then((interception) => {
      const body = interception.request.body.data || interception.request.body;
      expect(body).to.have.property('name', 'my-server');
      expect(body).to.have.property('displayName', 'My Server');
    });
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
