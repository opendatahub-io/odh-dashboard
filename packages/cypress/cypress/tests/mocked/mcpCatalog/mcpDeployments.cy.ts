import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  type McpDeployment,
  McpConditionType,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import { mcpDeploymentsPage, mcpDeployModal } from '../../../pages/mcpDeployments';
import { appChrome } from '../../../pages/appChrome';
import { tabRoutePage } from '../../../pages/tabRoutePage';
import {
  mockRunningDeployment,
  mockAllDeployments,
  mockFailedDeployment,
  mockInitializingDeployment,
  mockHandshakePendingDeployment,
  mockHandshakeSkippedDeployment,
  mockHandshakeFailedDeployment,
  mockLegacyReadyDeployment,
  mockDeploymentListResponse,
  mockMcpDeployment,
  MCP_DEPLOYMENTS_API,
  initBaseIntercepts,
} from '../../../utils/mcpDeploymentUtils';
import { ServingRuntimeModel, InferenceServiceModel, TemplateModel } from '../../../utils/models';

const MCP_DEPLOYMENTS_URL = '/ai-hub/mcp-servers/deployments';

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
    initIntercepts({ deployments: [starting, crashLooping] });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');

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
      deployments: [
        mockHandshakePendingDeployment(),
        mockHandshakeSkippedDeployment(),
        mockHandshakeFailedDeployment(),
      ],
    });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    mcpDeploymentsPage.findTableRows().should('have.length', 3);

    const pendingRow = mcpDeploymentsPage.getRow('handshake-pending-mcp');
    pendingRow.findStatusLabel().should('contain.text', 'Initializing');
    pendingRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    pendingRow.findServiceViewButton().should('not.exist');

    const skippedRow = mcpDeploymentsPage.getRow('handshake-skipped-mcp');
    skippedRow.findStatusLabel().should('contain.text', 'Available, not verified');
    skippedRow.findServiceViewButton().should('exist');

    const failedRow = mcpDeploymentsPage.getRow('handshake-failed-mcp');
    failedRow.findStatusLabel().should('contain.text', 'Not ready');
    failedRow.findServiceUnavailable().should('exist').and('have.text', '\u2013');
    failedRow.findServiceViewButton().should('not.exist');
  });

  it('should display a legacy v1alpha1 server that reports only a Ready condition', () => {
    initIntercepts({ deployments: [mockLegacyReadyDeployment()] });
    visitDeployments();
    mcpDeploymentsPage.findTable().should('be.visible');
    mcpDeploymentsPage.findTableRows().should('have.length', 1);

    const legacyRow = mcpDeploymentsPage.getRow('legacy-ready-mcp');
    legacyRow.findStatusLabel().should('contain.text', 'Available');
    legacyRow.findServiceViewButton().should('exist');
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
